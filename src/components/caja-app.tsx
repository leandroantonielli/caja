import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CreditCard, Landmark, Plus, RefreshCw, Settings, Wallet } from "lucide-react";
import {
  ACCOUNTS,
  CARD_NAMES,
  cardSpendForMonth,
  dayLabel,
  isCardMedio,
  money,
  monthKey,
  monthLabel,
  movementsFromCsv,
  relativeUpdate,
  type Account,
  type Movement,
} from "@/lib/cashflow/model";
import { CajaCharts } from "@/components/caja-charts";
import {
  formUrlFromLink,
  loadWorkbook,
  pushSaldos,
  SAVE_SCRIPT,
  scriptUrlOk,
  SHEET_LABELS,
  spreadsheetIdFromLink,
  type MonthSnap,
} from "@/lib/cashflow/sheet-public";
import { useCashStore } from "@/lib/cashflow/store";
import { DEFAULT_YIELDS, capFor, formatTna, monthlyYield } from "@/lib/cashflow/yields";

type Tab = "saldos" | "gastos" | "mes";

function amountOf(balances: Record<string, { amount: number | null }>, id: string): number | null {
  const value = balances[id]?.amount;
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function SettleNumber({ value }: { value: number | null }) {
  const [shown, setShown] = useState(value);
  const fromRef = useRef(value);

  useEffect(() => {
    if (value == null) {
      setShown(null);
      fromRef.current = null;
      return;
    }
    const from = fromRef.current;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (from == null || reduce || from === value) {
      setShown(value);
      fromRef.current = value;
      return;
    }
    const start = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / 320);
      const eased = 1 - (1 - t) ** 3;
      setShown(from + (value - from) * eased);
      if (t < 1) frame = requestAnimationFrame(tick);
      else fromRef.current = value;
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value]);

  return <>{shown == null ? "—" : money(Math.round(shown))}</>;
}

export function CajaApp() {
  const balances = useCashStore((state) => state.balances);
  const movements = useCashStore((state) => state.movements);
  const lastPullAt = useCashStore((state) => state.lastPullAt);
  const sheetLink = useCashStore((state) => state.sheetLink);
  const formLink = useCashStore((state) => state.formLink);
  const scriptUrl = useCashStore((state) => state.scriptUrl);
  const snapshots = useCashStore((state) => state.snapshots);
  const balanceMonth = useCashStore((state) => state.balanceMonth);
  const setBalance = useCashStore((state) => state.setBalance);
  const setMovements = useCashStore((state) => state.setMovements);
  const setSheetLink = useCashStore((state) => state.setSheetLink);
  const setFormLink = useCashStore((state) => state.setFormLink);
  const setScriptUrl = useCashStore((state) => state.setScriptUrl);
  const yieldTna = useCashStore((state) => state.yieldTna);
  const setYieldTna = useCashStore((state) => state.setYieldTna);
  const applySheet = useCashStore((state) => state.applySheet);
  const selectBalanceMonth = useCashStore((state) => state.selectBalanceMonth);
  const replaceSnapshot = useCashStore((state) => state.replaceSnapshot);

  const [tab, setTab] = useState<Tab>("saldos");
  const [editing, setEditing] = useState<Account | null>(null);
  const [draft, setDraft] = useState("");
  const [tnaDraft, setTnaDraft] = useState("");
  const [busy, setBusy] = useState<"pull" | "push" | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [month, setMonth] = useState<string>("");
  const [configOpen, setConfigOpen] = useState(false);
  const [closing, setClosing] = useState(false);

  const cash = ACCOUNTS.filter((account) => account.kind === "cash");
  const dollars = ACCOUNTS.filter((account) => account.kind === "usd");

  const cashFilled = cash.filter((account) => amountOf(balances, account.id) != null);
  const cashSum = cashFilled.reduce((sum, account) => sum + (amountOf(balances, account.id) ?? 0), 0);
  const usd = amountOf(balances, "usd");
  const snap = snapshots.find((item) => item.key === balanceMonth) ?? snapshots[0] ?? null;
  const sheetBalance = snap?.balance ?? null;
  const plataEnCuentas = cashFilled.length > 0 ? cashSum : (snap?.plataActual ?? null);
  const cardGroups = useMemo(
    () => cardSpendForMonth(movements, snap?.key ?? ""),
    [movements, snap?.key],
  );
  const cardTotal = cardGroups.reduce((sum, group) => sum + group.amount, 0);
  const formHref = formUrlFromLink(formLink);
  const yieldRows: Record<string, { tna: number; monthly: number; estimated: boolean; capped: boolean }> = {};
  let yieldMonth = 0;
  for (const account of cash) {
    const info = DEFAULT_YIELDS[account.id];
    const amount = amountOf(balances, account.id);
    if (!info || amount == null || amount <= 0) continue;
    const tna = yieldTna[account.id] ?? info.tna;
    const cap = capFor(account.id, tna, info);
    const earned = monthlyYield(amount, tna, cap);
    yieldRows[account.id] = {
      tna,
      monthly: earned.monthly,
      estimated: info.estimated,
      capped: cap != null && amount > cap,
    };
    yieldMonth += earned.monthly;
  }

  const months = useMemo(() => {
    const keys = [...new Set(movements.map((movement) => monthKey(movement.at)))].sort().reverse();
    return keys;
  }, [movements]);
  const chartAccounts = cash
    .map((account) => ({ id: account.id, name: account.name, amount: amountOf(balances, account.id) ?? 0 }))
    .filter((account) => account.amount > 0);
  const chartMonth = balanceMonth || months[0] || "";
  const chartGastos = useMemo(() => {
    const totals = new Map<string, number>();
    for (const movement of movements) {
      if (!chartMonth || monthKey(movement.at) !== chartMonth || movement.valor >= 0) continue;
      totals.set(movement.tipo, (totals.get(movement.tipo) ?? 0) + -movement.valor);
    }
    return [...totals.entries()]
      .map(([name, amount]) => ({ name, amount }))
      .sort((a, b) => b.amount - a.amount);
  }, [movements, chartMonth]);

  useEffect(() => {
    if (!month && months[0]) setMonth(months[0]);
  }, [month, months]);

  useEffect(() => {
    if (!editing) return;
    const current = amountOf(balances, editing.id);
    setDraft(current == null ? "" : String(current));
    const info = DEFAULT_YIELDS[editing.id];
    const tna = yieldTna[editing.id] ?? info?.tna;
    setTnaDraft(tna == null ? "" : String(tna));
  }, [editing, balances, yieldTna]);

  async function onPull() {
    setBusy("pull");
    setNotice(null);
    try {
      const id = spreadsheetIdFromLink(sheetLink);
      if (!id) {
        setConfigOpen(true);
        setNotice("Pegá el link del Google Sheet en Configuración. Queda solo en este teléfono.");
        return;
      }
      setNotice("Leyendo Respuestas y las planillas de cada mes…");
      const { movements: parsed, snaps } = await loadWorkbook(id);
      if (parsed.length === 0 && snaps.length === 0) {
        setNotice("Abrí el archivo, pero no encontré gastos ni saldos.");
        return;
      }
      applySheet(parsed, snaps, new Date().toISOString());
      const latest = snaps[0];
      const readable = snaps.filter((item) => item.balance != null).length;
      setNotice(
        latest
          ? `Traje ${parsed.length} movimientos. El balance (B9) se leyó en ${readable} de ${snaps.length} meses.`
          : `Traje ${parsed.length} movimientos.`,
      );
      setTab("saldos");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "No pude traer los movimientos.");
    } finally {
      setBusy(null);
    }
  }

  async function onPush() {
    const snap = snapshots.find((item) => item.key === balanceMonth) ?? snapshots[0];
    if (!snap) {
      setNotice("Primero traé el Sheet, así sé en qué pestaña guardar.");
      return;
    }
    const endpoint = scriptUrlOk(scriptUrl);
    if (!endpoint) {
      setConfigOpen(true);
      setNotice("Para escribir el Sheet hace falta pegar la URL del script, en Configuración.");
      return;
    }
    const rows = Object.entries(SHEET_LABELS)
      .map(([id, name]) => ({ name, amount: amountOf(balances, id) }))
      .filter((row): row is { name: string; amount: number } => typeof row.amount === "number");
    if (rows.length === 0) {
      setNotice("No hay saldos cargados para guardar.");
      return;
    }
    setBusy("push");
    setNotice(null);
    try {
      const result = await pushSaldos(endpoint, snap.tab, rows);
      if (result.written == null) {
        setNotice("El script publicado no dice cuántas celdas escribió. En Apps Script pegá el script nuevo y actualizá la implementación: lápiz, versión nueva. Guardar el código no alcanza.");
        return;
      }
      if (!result.ok || result.written === 0) {
        const missing = result.missing.length ? ` No encontré ${result.missing.join(", ")}.` : "";
        setNotice((result.error || "No escribí ninguna celda.") + missing);
        return;
      }
      const skipped = new Set(result.skipped.map((name) => name.trim().toLowerCase()));
      const missing = new Set(result.missing.map((name) => name.trim().toLowerCase()));
      const amounts = { ...snap.amounts };
      for (const [accountId, name] of Object.entries(SHEET_LABELS)) {
        const row = rows.find((item) => item.name === name);
        if (!row) continue;
        const key = name.trim().toLowerCase();
        if (skipped.has(key) || missing.has(key)) continue;
        amounts[accountId] = row.amount;
      }
      const plataActual = Object.values(amounts).reduce((sum, amount) => sum + amount, 0);
      const diferencia = snap.balance == null ? snap.diferencia : plataActual - snap.balance;
      replaceSnapshot({ ...snap, amounts, plataActual, diferencia });
      const where = result.file ? ` en ${result.file}` : "";
      const detail = result.cells.length ? ` ${result.cells.slice(0, 4).join(", ")}.` : "";
      setNotice(`Escribí ${result.written} saldos en la pestaña ${snap.tab}${where}.${detail} No releo el Sheet: lo que ves es lo que quedó anotado.`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "No pude guardar en el Sheet.");
    } finally {
      setBusy(null);
    }
  }

  function closeEditor() {
    if (!editing || closing) return;
    setClosing(true);
    window.setTimeout(() => {
      setEditing(null);
      setClosing(false);
    }, 220);
  }

  function saveDraft() {
    if (!editing) return;
    const trimmed = draft.trim().replace(/\s/g, "").replace(",", ".");
    if (!trimmed) {
      setBalance(editing.id, null);
    } else {
      const value = Number(trimmed);
      if (!Number.isFinite(value) || value < 0) {
        setNotice("El saldo tiene que ser un número cero o positivo.");
        return;
      }
      setBalance(editing.id, value);
    }
    const info = DEFAULT_YIELDS[editing.id];
    if (info) {
      const raw = tnaDraft.trim().replace(/\s/g, "").replace(",", ".");
      if (!raw) setYieldTna(editing.id, null);
      else {
        const tna = Number(raw);
        if (!Number.isFinite(tna) || tna < 0 || tna > 200) {
          setNotice("La tasa tiene que ser un número entre 0 y 200.");
          return;
        }
        setYieldTna(editing.id, tna);
      }
    }
    setNotice("Saldo guardado en este teléfono.");
    closeEditor();
  }

  return (
    <main className="safe-page mx-auto min-h-screen w-full max-w-lg px-4 pt-6">
      <header className="mb-5 flex items-end justify-between gap-3">
        <div>
          <p className="text-sm font-medium text-faint">Cash flow</p>
          <h1 className="font-display text-4xl font-medium tracking-tight text-fg">Caja</h1>
        </div>
        <button
          type="button"
          aria-label="Configuración"
          className="press inline-flex size-11 items-center justify-center rounded-md border border-line text-fg"
          onClick={() => setConfigOpen(true)}
        >
          <Settings className="size-4" aria-hidden="true" />
        </button>
      </header>

      {tab === "saldos" ? (
        <Saldos
          cash={cash}
          dollars={dollars}
          balances={balances}
          cashFilled={cashFilled.length}
          cashTotal={cash.length}
          usd={usd}
          sheetBalance={sheetBalance}
          plataEnCuentas={plataEnCuentas}
          cardGroups={cardGroups}
          cardTotal={cardTotal}
          onEdit={setEditing}
          snaps={snapshots}
          balanceMonth={balanceMonth}
          onBalanceMonth={selectBalanceMonth}
          chartAccounts={chartAccounts}
          chartGastos={chartGastos}
          chartMonth={chartMonth}
          busy={busy}
          notice={notice}
          lastPullAt={lastPullAt}
          onPull={onPull}
          onPush={onPush}
          yieldRows={yieldRows}
          yieldMonth={yieldMonth}
        />
      ) : null}

      {tab === "gastos" ? (
        <Gastos
          movements={movements}
          month={month || months[0] || ""}
          months={months}
          onMonth={setMonth}
          onImport={(csv) => {
            const parsed = movementsFromCsv(csv);
            if (parsed.length === 0) {
              setNotice("Ese texto no tiene filas de Respuestas.");
              return;
            }
            setMovements(parsed, new Date().toISOString());
            setNotice(`Importé ${parsed.length} movimientos.`);
          }}
        />
      ) : null}

      {tab === "mes" ? (
        <Mes movements={movements} month={month || months[0] || ""} months={months} onMonth={setMonth} />
      ) : null}

      {tab !== "saldos" && notice ? <p className="mt-4 text-sm text-muted">{notice}</p> : null}

      {formHref ? (
        <a
          href={formHref}
          target="_blank"
          rel="noreferrer"
          className="press fixed right-4 z-10 inline-flex h-12 items-center gap-2 rounded-full bg-accent px-4 text-sm font-medium text-accent-fg shadow-lg"
          style={{ bottom: "calc(4.75rem + env(safe-area-inset-bottom))" }}
        >
          <Plus className="size-4" aria-hidden="true" />
          Cargar gasto
        </a>
      ) : (
        <button
          type="button"
          className="press fixed right-4 z-10 inline-flex h-12 items-center gap-2 rounded-full bg-accent px-4 text-sm font-medium text-accent-fg shadow-lg"
          style={{ bottom: "calc(4.75rem + env(safe-area-inset-bottom))" }}
          onClick={() => setConfigOpen(true)}
        >
          <Plus className="size-4" aria-hidden="true" />
          Cargar gasto
        </button>
      )}

      <nav className="nav-safe fixed inset-x-0 bottom-0 z-10 border-t border-line bg-bg" aria-label="Secciones">
        <div className="mx-auto grid max-w-lg grid-cols-3">
          <NavButton current={tab === "saldos"} onClick={() => setTab("saldos")} icon={<Wallet className="size-4" />} label="Saldos" />
          <NavButton current={tab === "gastos"} onClick={() => setTab("gastos")} icon={<Landmark className="size-4" />} label="Gastos" />
          <NavButton current={tab === "mes"} onClick={() => setTab("mes")} icon={<CreditCard className="size-4" />} label="Mes" />
        </div>
      </nav>

      {editing ? (
        <div
          className={`fixed inset-0 z-20 flex items-end bg-bg/80 ${closing ? "scrim-out" : ""}`}
          role="presentation"
          onClick={closeEditor}
        >
          <div
            role="dialog"
            aria-labelledby="saldo-title"
            className={`${closing ? "panel-out" : "panel-in"} w-full rounded-t-xl border border-line bg-surface px-4 pt-4 pb-8`}
            onClick={(event) => event.stopPropagation()}
          >
            <p className="text-sm text-muted">{editing.kind === "card" ? "Deuda en la tarjeta" : "Saldo real"}</p>
            <h2 id="saldo-title" className="font-display text-3xl text-fg">
              {editing.name}
            </h2>
            <p className="mt-1 text-sm text-muted">
              {editing.kind === "card"
                ? "Resta de lo que podés gastar. La plata sigue en las cuentas, rindiendo, hasta que pagues el resumen."
                : "Comparalo con lo que ves ahora en la app del banco."}
            </p>
            <p className="mt-4 font-display text-4xl leading-none tracking-tight text-fg tabular-nums">
              {amountOf(balances, editing.id) == null ? "Sin anotar" : money(amountOf(balances, editing.id) ?? 0, editing.kind === "usd" ? "USD" : "ARS")}
            </p>
            <p className="mt-1 text-xs text-faint">
              Lo que tenías anotado · {relativeUpdate(balances[editing.id]?.updatedAt ?? null).toLowerCase()}
            </p>
            {DEFAULT_YIELDS[editing.id] ? (
              <div className="mt-4">
                <label className="block text-sm font-medium text-fg" htmlFor="tna-input">
                  Tasa nominal anual
                </label>
                <div className="mt-2 flex flex-wrap gap-2">
                  {DEFAULT_YIELDS[editing.id].presets.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      className={`press h-10 rounded-md px-3 text-sm tabular-nums ${tnaDraft === String(preset) ? "bg-accent text-accent-fg" : "border border-line text-muted"}`}
                      onClick={() => setTnaDraft(String(preset))}
                    >
                      {formatTna(preset)}
                    </button>
                  ))}
                </div>
                <input
                  id="tna-input"
                  inputMode="decimal"
                  value={tnaDraft}
                  onChange={(event) => setTnaDraft(event.target.value)}
                  className="mt-2 h-12 w-full rounded-md border border-line bg-bg px-3 text-lg tabular-nums text-fg outline-none focus:ring-2 focus:ring-accent"
                />
                <p className="mt-2 text-xs text-faint">{DEFAULT_YIELDS[editing.id].note}</p>
              </div>
            ) : null}
            <label className="mt-4 block text-sm font-medium text-fg" htmlFor="saldo-input">
              Monto nuevo
            </label>
            <input
              id="saldo-input"
              inputMode="decimal"
              autoFocus
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              placeholder="0"
              className="mt-2 h-12 w-full rounded-md border border-line bg-bg px-3 text-lg tabular-nums text-fg outline-none focus:ring-2 focus:ring-accent"
            />
            <div className="mt-4 grid grid-cols-2 gap-2">
              <button
                type="button"
                className="press h-12 rounded-md border border-line text-sm font-medium text-fg"
                onClick={() => {
                  setBalance(editing.id, null);
                  closeEditor();
                }}
              >
                Borrar
              </button>
              <button
                type="button"
                className="press h-12 rounded-md bg-accent text-sm font-medium text-accent-fg"
                onClick={saveDraft}
              >
                Guardar
              </button>
            </div>
          </div>
        </div>
      ) : null}
      {configOpen ? (
        <div className="fixed inset-0 z-30 flex items-end bg-black/60 sm:items-center sm:justify-center">
          <div className="max-h-[88vh] w-full overflow-y-auto rounded-t-2xl bg-bg px-4 pt-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:max-w-lg sm:rounded-2xl">
            <div className="mb-2 flex items-center justify-between gap-3">
              <h2 className="font-display text-2xl text-fg">Configuración</h2>
              <button type="button" className="press h-10 px-2 text-sm text-muted" onClick={() => setConfigOpen(false)}>
                Cerrar
              </button>
            </div>
            <SheetLink
              sheetLink={sheetLink}
              formLink={formLink}
              scriptUrl={scriptUrl}
              notice={notice}
              lastPullAt={lastPullAt}
              onSheetLink={setSheetLink}
              onFormLink={setFormLink}
              onScriptUrl={setScriptUrl}
            />
          </div>
        </div>
      ) : null}
    </main>
  );
}

function SheetLink({
  sheetLink,
  formLink,
  scriptUrl,
  notice,
  lastPullAt,
  onSheetLink,
  onFormLink,
  onScriptUrl,
}: {
  sheetLink: string;
  formLink: string;
  scriptUrl: string;
  notice: string | null;
  lastPullAt: string | null;
  onSheetLink: (value: string) => void;
  onFormLink: (value: string) => void;
  onScriptUrl: (value: string) => void;
}) {
  return (
    <div className="mt-4 rounded-xl border border-line bg-surface px-4 py-4">
      <label className="block text-sm font-medium text-fg" htmlFor="sheet-link">
        Link del Sheet
      </label>
      <input
        id="sheet-link"
        value={sheetLink}
        onChange={(event) => onSheetLink(event.target.value)}
        inputMode="url"
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        placeholder="https://docs.google.com/spreadsheets/d/…"
        className="mt-2 h-12 w-full rounded-md border border-line bg-bg px-3 text-sm text-fg outline-none focus:ring-2 focus:ring-accent"
      />
      <p className="mt-3 text-xs text-faint">
        Traer y Al Sheet están en la pantalla de saldos. Al Sheet escribe los saldos de este teléfono en la pestaña del mes que estás viendo.
      </p>
      <details className="mt-3" open>
        <summary className="cursor-pointer text-sm font-medium text-fg">URL para poder guardar</summary>
        <ol className="mt-2 list-decimal space-y-1 pl-4 text-xs text-faint">
          <li>En el Sheet: Extensiones, Apps Script. Borrá lo que haya y pegá este script.</li>
          <li>Implementar, Administrar implementaciones, el lápiz, Versión: Nueva versión, Implementar. Guardar el código no actualiza la URL.</li>
          <li>Ejecutar como vos. Quién tiene acceso: Cualquier persona. Copiá la URL que termina en /exec.</li>
        </ol>
        <textarea
          readOnly
          value={SAVE_SCRIPT}
          rows={6}
          className="mt-2 w-full rounded-md border border-line bg-bg p-2 text-xs text-muted"
          aria-label="Script para pegar en Google"
        />
        <input
          value={scriptUrl}
          onChange={(event) => onScriptUrl(event.target.value)}
          inputMode="url"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          placeholder="https://script.google.com/macros/s/…/exec"
          className="mt-2 h-12 w-full rounded-md border border-line bg-bg px-3 text-sm text-fg outline-none focus:ring-2 focus:ring-accent"
        />
      </details>
      <label className="mt-4 block text-sm font-medium text-fg" htmlFor="form-link">
        Link del Form, si querés cargar gastos
      </label>
      <input
        id="form-link"
        value={formLink}
        onChange={(event) => onFormLink(event.target.value)}
        inputMode="url"
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        placeholder="https://docs.google.com/forms/…"
        className="mt-2 h-12 w-full rounded-md border border-line bg-bg px-3 text-sm text-fg outline-none focus:ring-2 focus:ring-accent"
      />
      {notice ? <p className="mt-3 text-sm text-muted">{notice}</p> : null}
      <p className="mt-2 text-xs text-faint">
        {lastPullAt ? `Movimientos ${relativeUpdate(lastPullAt).toLowerCase()}` : "Todavía no trajiste movimientos"}
      </p>
    </div>
  );
}

function NavButton({
  current,
  onClick,
  icon,
  label,
}: {
  current: boolean;
  onClick: () => void;
  icon: ReactNode;
  label: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={current ? "page" : undefined}
      className={`press flex h-14 flex-col items-center justify-center gap-1 text-xs font-medium ${current ? "text-fg" : "text-faint"}`}
    >
      {icon}
      {label}
    </button>
  );
}

function Saldos({
  cash,
  dollars,
  balances,
  cashFilled,
  cashTotal,
  usd,
  sheetBalance,
  plataEnCuentas,
  cardGroups,
  cardTotal,
  snaps,
  balanceMonth,
  onBalanceMonth,
  chartAccounts,
  chartGastos,
  chartMonth,
  busy,
  notice,
  lastPullAt,
  onPull,
  onPush,
  onEdit,
  yieldRows,
  yieldMonth,
}: {
  cash: Account[];
  dollars: Account[];
  balances: Record<string, { amount: number | null; updatedAt: string | null }>;
  cashFilled: number;
  cashTotal: number;
  usd: number | null;
  sheetBalance: number | null;
  plataEnCuentas: number | null;
  cardGroups: { name: string; amount: number; items: Movement[] }[];
  cardTotal: number;
  snaps: MonthSnap[];
  balanceMonth: string | null;
  onBalanceMonth: (key: string) => void;
  chartAccounts: { id: string; name: string; amount: number }[];
  chartGastos: { name: string; amount: number }[];
  chartMonth: string;
  busy: "pull" | "push" | null;
  notice: string | null;
  lastPullAt: string | null;
  onPull: () => void;
  onPush: () => void;
  onEdit: (account: Account) => void;
  yieldRows: Record<string, { tna: number; monthly: number; estimated: boolean; capped: boolean }>;
  yieldMonth: number;
}) {
  const heroRef = useRef<HTMLDivElement>(null);
  const [stuck, setStuck] = useState(false);
  const apartado = sheetBalance != null && plataEnCuentas != null ? plataEnCuentas - sheetBalance : null;

  useEffect(() => {
    const node = heroRef.current;
    if (!node) return;
    const observer = new IntersectionObserver(([entry]) => setStuck(!entry.isIntersecting), { threshold: 0 });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  return (
    <section>
      <div
        className={`fixed inset-x-0 top-0 z-20 border-b border-line bg-bg/95 backdrop-blur transition-transform duration-200 ${stuck ? "translate-y-0" : "pointer-events-none -translate-y-full"}`}
      >
        <div className="mx-auto flex max-w-lg items-baseline justify-between gap-3 px-4 py-3">
          <div>
            <p className="text-[11px] text-faint">Disponible</p>
            <p className="font-display text-2xl leading-none tabular-nums text-fg">
              <SettleNumber value={sheetBalance} />
            </p>
          </div>
          <p className="text-right text-xs text-muted">
            Apartado
            <span className="mt-0.5 block text-sm tabular-nums text-fg">{apartado == null ? "—" : money(apartado)}</span>
          </p>
        </div>
      </div>
      {snaps.length > 0 ? (
        <div className="mb-3 flex gap-2 overflow-x-auto">
          {snaps.map((snap) => (
            <button
              key={snap.key}
              type="button"
              onClick={() => onBalanceMonth(snap.key)}
              className={`press h-10 shrink-0 rounded-md px-3 text-sm ${snap.key === balanceMonth ? "bg-accent text-accent-fg" : "border border-line text-muted"}`}
            >
              {monthLabel(snap.key)}
            </button>
          ))}
        </div>
      ) : null}
      <div ref={heroRef} className="rounded-xl bg-surface px-4 py-5">
        <p className="text-sm text-muted">Disponible para gastar</p>
        <p className="mt-1 font-display text-5xl leading-none tracking-tight text-fg tabular-nums">
          <SettleNumber value={sheetBalance} />
        </p>
        <p className="mt-3 flex items-baseline justify-between gap-3 text-sm">
          <span className="text-muted">Apartado para la tarjeta</span>
          <span className="font-medium tabular-nums text-fg">{apartado == null ? "—" : money(apartado)}</span>
        </p>
        <div className="mt-4 grid grid-cols-2 gap-2">
          <Stat label="Plata en cuentas" value={plataEnCuentas == null ? "—" : money(plataEnCuentas)} />
          <Stat label="Tarjeta, este mes" value={cardGroups.length === 0 ? "—" : money(cardTotal)} />
        </div>
        {cashFilled > 0 && cashFilled < cashTotal ? (
          <p className="mt-2 text-xs text-faint">Faltan {cashTotal - cashFilled} cuentas.</p>
        ) : null}
        {usd != null ? <p className="mt-2 text-sm tabular-nums text-muted">Dólares {money(usd, "USD")}</p> : null}
        {sheetBalance == null ? <p className="mt-3 text-xs text-faint">Es el balance del mes. Tocá Traer para leerlo.</p> : null}
      </div>
      <div className="mt-3 flex justify-end gap-2">
        <button
          type="button"
          className="press inline-flex h-10 items-center gap-1.5 rounded-md border border-line px-3 text-sm text-fg disabled:opacity-50"
          onClick={onPull}
          disabled={busy != null}
        >
          <RefreshCw className="size-3.5" aria-hidden="true" />
          {busy === "pull" ? "Trayendo…" : "Traer"}
        </button>
        <button
          type="button"
          className="press inline-flex h-10 items-center rounded-md px-3 text-sm text-muted disabled:opacity-50"
          onClick={onPush}
          disabled={busy != null}
        >
          {busy === "push" ? "Guardando…" : "Al Sheet"}
        </button>
      </div>
      {notice ? <p className="mt-2 text-sm text-muted">{notice}</p> : null}

      <AccountGroup title="Cuentas" accounts={cash} balances={balances} currency="ARS" onEdit={onEdit} yields={yieldRows} />
      <AccountGroup title="Dólares" accounts={dollars} balances={balances} currency="USD" onEdit={onEdit} />
      <CardSpend groups={cardGroups} month={balanceMonth} />
      <p className="mt-6 text-xs text-faint">
        {lastPullAt ? `Última lectura ${relativeUpdate(lastPullAt).toLowerCase()}` : "Todavía no trajiste el Sheet"}
        {yieldMonth > 0 ? (
          <>
            {" · rinde unos "}
            <span className="tabular-nums text-muted">{money(yieldMonth)}</span>
            {" por mes"}
          </>
        ) : null}
      </p>
      <details className="mt-3">
        <summary className="press flex h-11 cursor-pointer items-center text-sm text-muted">Ver mapa</summary>
        <CajaCharts accounts={chartAccounts} gastos={chartGastos} monthName={chartMonth ? monthLabel(chartMonth) : "del mes"} />
      </details>
    </section>
  );
}

function CardSpend({
  groups,
  month,
}: {
  groups: { name: string; amount: number }[];
  month: string | null;
}) {
  const rows = [
    ...CARD_NAMES.map((name) => ({ name, amount: groups.find((group) => group.name === name)?.amount ?? 0 })),
    ...groups.filter((group) => !CARD_NAMES.includes(group.name)).map((group) => ({ name: group.name, amount: group.amount })),
  ];
  const total = rows.reduce((sum, row) => sum + row.amount, 0);
  return (
    <section className="mt-6">
      <div className="mb-2 flex items-baseline justify-between gap-3">
        <h2 className="text-sm font-medium text-muted">Gastos con tarjeta</h2>
        <p className="text-sm tabular-nums text-bad">{money(total)}</p>
      </div>
      <ul className="overflow-hidden rounded-xl border border-line">
        {rows.map((row) => (
          <li key={row.name} className="flex items-center justify-between gap-3 border-b border-line bg-surface px-4 py-3 last:border-b-0">
            <span className="text-base text-fg">{row.name}</span>
            <span className={`text-base tabular-nums ${row.amount > 0 ? "text-bad" : "text-faint"}`}>{money(row.amount)}</span>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-faint">
        {month ? `Suma de ${monthLabel(month)}.` : "Traé el Sheet para ver el mes."} Es lo que se acumula para el resumen del mes que viene.
      </p>
    </section>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md bg-bg px-3 py-3">
      <p className="text-xs text-faint">{label}</p>
      <p className="mt-1 text-base font-medium tabular-nums text-fg">{value}</p>
    </div>
  );
}

function AccountGroup({
  title,
  accounts,
  balances,
  currency,
  onEdit,
  debt,
  yields,
}: {
  title: string;
  accounts: Account[];
  balances: Record<string, { amount: number | null; updatedAt: string | null }>;
  currency: "ARS" | "USD";
  onEdit: (account: Account) => void;
  debt?: boolean;
  yields?: Record<string, { tna: number; monthly: number; estimated: boolean; capped: boolean }>;
}) {
  return (
    <section className="mt-6">
      <h2 className="mb-2 text-sm font-medium text-muted">{title}</h2>
      <ul className="overflow-hidden rounded-xl border border-line">
        {accounts.map((account) => {
          const amount = balances[account.id]?.amount;
          const known = typeof amount === "number";
          const earned = yields?.[account.id];
          return (
            <li key={account.id} className="border-b border-line last:border-b-0">
              <button
                type="button"
                onClick={() => onEdit(account)}
                className="press flex min-h-[4.75rem] w-full items-center justify-between gap-3 bg-surface px-4 py-3.5 text-left"
              >
                <span>
                  <span className="block text-base text-fg">{account.name}</span>
                  {earned ? (
                    <span className="block text-xs text-muted">
                      {formatTna(earned.tna)}
                      {earned.estimated ? " est." : ""} · ~{money(earned.monthly)}/mes
                      {earned.capped ? " · tope" : ""}
                    </span>
                  ) : null}
                </span>
                <span className={`text-xl font-medium tabular-nums ${debt && known ? "text-bad" : "text-fg"}`}>
                  {known ? money(amount, currency) : "Cargar"}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Gastos({
  movements,
  month,
  months,
  onMonth,
  onImport,
}: {
  movements: Movement[];
  month: string;
  months: string[];
  onMonth: (month: string) => void;
  onImport: (csv: string) => void;
}) {
  const [filter, setFilter] = useState<"todas" | "cuentas" | "tarjeta">("todas");
  const [paste, setPaste] = useState("");
  const visible = movements
    .filter((movement) => !month || monthKey(movement.at) === month)
    .filter((movement) => {
      if (filter === "tarjeta") return isCardMedio(movement.medio);
      if (filter === "cuentas") return !isCardMedio(movement.medio);
      return true;
    })
    .sort((a, b) => (a.at < b.at ? 1 : -1));

  const groups = new Map<string, Movement[]>();
  for (const movement of visible) {
    const key = dayLabel(movement.at);
    const list = groups.get(key) ?? [];
    list.push(movement);
    groups.set(key, list);
  }

  return (
    <section>
      <div className="mb-3 flex gap-2 overflow-x-auto">
        {months.map((key) => (
          <button
            key={key}
            type="button"
            onClick={() => onMonth(key)}
            className={`press h-10 shrink-0 rounded-md px-3 text-sm ${key === month ? "bg-accent text-accent-fg" : "border border-line text-muted"}`}
          >
            {monthLabel(key)}
          </button>
        ))}
      </div>
      <div className="mb-4 grid grid-cols-3 gap-2">
        {(
          [
            ["todas", "Todas"],
            ["cuentas", "Cuentas"],
            ["tarjeta", "Tarjeta"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setFilter(id)}
            className={`press h-10 rounded-md text-sm ${filter === id ? "bg-surface-2 text-fg" : "text-muted"}`}
          >
            {label}
          </button>
        ))}
      </div>
      {visible.length === 0 ? (
        <p className="rounded-xl border border-line bg-surface px-4 py-6 text-sm text-muted">
          Todavía no hay gastos de este mes. Pegá el link del Sheet en Saldos, o el CSV acá.
        </p>
      ) : (
        <div className="space-y-5">
          {[...groups.entries()].map(([day, items]) => (
            <section key={day}>
              <h2 className="mb-2 text-sm text-muted">{day}</h2>
              <ul className="overflow-hidden rounded-xl border border-line">
                {items.map((movement) => {
                  const card = isCardMedio(movement.medio);
                  return (
                    <li key={movement.id} className="border-b border-line bg-surface px-4 py-3 last:border-b-0">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <p className="text-base text-fg">{movement.detalle || movement.tipo}</p>
                          <p className="text-xs text-faint">
                            {movement.tipo} · {movement.medio || "sin medio"}
                            {card ? " · deuda del mes que viene" : ""}
                          </p>
                        </div>
                        <p className={`shrink-0 text-base tabular-nums ${movement.valor < 0 ? "text-bad" : "text-good"}`}>
                          {money(movement.valor)}
                        </p>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      )}
      <details className="mt-5 rounded-xl border border-line bg-surface px-4 py-3">
        <summary className="cursor-pointer text-sm font-medium text-fg">Pegar CSV de Respuestas</summary>
        <p className="mt-2 text-sm text-muted">Si el link no abre, exportá la pestaña Respuestas y pegala acá. No se sube a ningún lado.</p>
        <textarea
          value={paste}
          onChange={(event) => setPaste(event.target.value)}
          rows={5}
          className="mt-3 w-full rounded-md border border-line bg-bg p-3 text-sm text-fg outline-none focus:ring-2 focus:ring-accent"
          placeholder="Marca temporal,Tipo de gasto,Detalle del gasto,Valor,Con qué pagaste"
        />
        <button
          type="button"
          className="press mt-2 h-11 rounded-md bg-accent px-4 text-sm font-medium text-accent-fg"
          onClick={() => onImport(paste)}
        >
          Importar
        </button>
      </details>
    </section>
  );
}

function Mes({
  movements,
  month,
  months,
  onMonth,
}: {
  movements: Movement[];
  month: string;
  months: string[];
  onMonth: (month: string) => void;
}) {
  const rows = movements.filter((movement) => month && monthKey(movement.at) === month && movement.valor < 0);
  const byTipo = new Map<string, { cash: number; card: number }>();
  for (const movement of rows) {
    const current = byTipo.get(movement.tipo) ?? { cash: 0, card: 0 };
    const amount = -movement.valor;
    if (isCardMedio(movement.medio)) current.card += amount;
    else current.cash += amount;
    byTipo.set(movement.tipo, current);
  }
  const ranked = [...byTipo.entries()].sort((a, b) => b[1].cash + b[1].card - (a[1].cash + a[1].card));
  const max = ranked.reduce((peak, [, value]) => Math.max(peak, value.cash + value.card), 0);
  const cashTotal = ranked.reduce((sum, [, value]) => sum + value.cash, 0);
  const cardTotal = ranked.reduce((sum, [, value]) => sum + value.card, 0);

  return (
    <section>
      <div className="mb-3 flex gap-2 overflow-x-auto">
        {months.map((key) => (
          <button
            key={key}
            type="button"
            onClick={() => onMonth(key)}
            className={`press h-10 shrink-0 rounded-md px-3 text-sm ${key === month ? "bg-accent text-accent-fg" : "border border-line text-muted"}`}
          >
            {monthLabel(key)}
          </button>
        ))}
      </div>
      {ranked.length === 0 ? (
        <p className="rounded-xl border border-line bg-surface px-4 py-6 text-sm text-muted">
          Sin gastos de este mes. Traé el Sheet para ver el corte.
        </p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2">
            <Stat label="Salió de las cuentas" value={money(cashTotal)} />
            <Stat label="Quedó en tarjeta" value={money(cardTotal)} />
          </div>
          <ul className="mt-4 space-y-3">
            {ranked.map(([tipo, value]) => {
              const total = value.cash + value.card;
              const width = max > 0 ? Math.max(4, Math.round((total / max) * 100)) : 0;
              return (
                <li key={tipo}>
                  <div className="mb-1 flex items-baseline justify-between gap-3">
                    <span className="text-sm text-fg">{tipo}</span>
                    <span className="text-sm tabular-nums text-muted">{money(total)}</span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-sm bg-surface-2">
                    <div className="h-full bg-accent" style={{ width: `${width}%` }} />
                  </div>
                  <p className="mt-1 text-xs text-faint">
                    Cuentas {money(value.cash)} · Tarjeta {money(value.card)}
                  </p>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}
