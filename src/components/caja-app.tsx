import { useEffect, useMemo, useState, type ReactNode } from "react";
import { CreditCard, Landmark, RefreshCw, Wallet } from "lucide-react";
import {
  ACCOUNTS,
  cardDebtEstimate,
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
  loadBalance,
  loadWorkbook,
  pushSaldos,
  SAVE_SCRIPT,
  scriptUrlOk,
  SHEET_LABELS,
  spreadsheetIdFromLink,
  type MonthSnap,
} from "@/lib/cashflow/sheet-public";
import { useCashStore } from "@/lib/cashflow/store";

type Tab = "saldos" | "gastos" | "mes";

function amountOf(balances: Record<string, { amount: number | null }>, id: string): number | null {
  const value = balances[id]?.amount;
  return typeof value === "number" && Number.isFinite(value) ? value : null;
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
  const applySheet = useCashStore((state) => state.applySheet);
  const selectBalanceMonth = useCashStore((state) => state.selectBalanceMonth);
  const replaceSnapshot = useCashStore((state) => state.replaceSnapshot);

  const [tab, setTab] = useState<Tab>("saldos");
  const [editing, setEditing] = useState<Account | null>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState<"pull" | "push" | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [month, setMonth] = useState<string>("");
  const [showScript, setShowScript] = useState(false);

  const cash = ACCOUNTS.filter((account) => account.kind === "cash");
  const cards = ACCOUNTS.filter((account) => account.kind === "card");
  const dollars = ACCOUNTS.filter((account) => account.kind === "usd");

  const cashFilled = cash.filter((account) => amountOf(balances, account.id) != null);
  const cashSum = cashFilled.reduce((sum, account) => sum + (amountOf(balances, account.id) ?? 0), 0);
  const usd = amountOf(balances, "usd");
  const manualCards = cards.filter((account) => amountOf(balances, account.id) != null);
  const estimate = cardDebtEstimate(movements);
  const usingEstimate = manualCards.length === 0;
  const committed = usingEstimate
    ? movements.length > 0
      ? estimate
      : null
    : manualCards.reduce((sum, account) => sum + (amountOf(balances, account.id) ?? 0), 0);
  const available =
    cashFilled.length === 0 ? null : committed == null ? cashSum : cashSum - committed;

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
  }, [editing, balances]);

  async function onPull() {
    setBusy("pull");
    setNotice(null);
    try {
      const id = spreadsheetIdFromLink(sheetLink);
      if (!id) {
        setNotice("Pegá el link del Google Sheet. Queda solo en este navegador.");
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
      setNotice(
        `Traje ${parsed.length} movimientos${latest ? ` y saldos de ${snaps.length} meses. Ahora ves ${monthLabel(latest.key)}.` : "."}`,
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
      setShowScript(true);
      setNotice("Para escribir el Sheet hace falta pegar la URL del script, una sola vez.");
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
      const id = spreadsheetIdFromLink(sheetLink);
      const result = await pushSaldos(endpoint, snap.tab, rows);
      if (!result.ok) {
        setNotice(result.error || "El script no pudo escribir.");
        return;
      }
      if (id) {
        const fresh = await loadBalance(id, snap.tab, snap.key);
        if (fresh) replaceSnapshot(fresh);
      }
      const skipped = result.skipped.length ? ` Dejé la fórmula de ${result.skipped.join(", ")}.` : "";
      setNotice(`Guardé los saldos en ${snap.tab}.${skipped} Plata actual se recalcula en el Sheet.`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "No pude guardar en el Sheet.");
    } finally {
      setBusy(null);
    }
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
    setEditing(null);
    setNotice("Saldo guardado en este teléfono.");
  }

  return (
    <main className="safe-page mx-auto min-h-screen w-full max-w-lg px-4 pt-6">
      <header className="mb-5 flex items-end justify-between gap-3">
        <div>
          <p className="text-sm font-medium text-faint">Cash flow</p>
          <h1 className="font-display text-4xl font-medium tracking-tight text-fg">Caja</h1>
        </div>
        {formUrlFromLink(formLink) ? (
          <a
            href={formUrlFromLink(formLink) ?? undefined}
            target="_blank"
            rel="noreferrer"
            className="press inline-flex h-11 items-center rounded-md border border-line px-3 text-sm font-medium text-fg"
          >
            Cargar gasto
          </a>
        ) : (
          <span className="text-xs text-faint">El form se pega abajo</span>
        )}
      </header>

      {tab === "saldos" ? (
        <Saldos
          cash={cash}
          cards={cards}
          dollars={dollars}
          balances={balances}
          cashFilled={cashFilled.length}
          cashTotal={cash.length}
          cashSum={cashSum}
          usd={usd}
          committed={committed}
          available={available}
          usingEstimate={usingEstimate}
          onEdit={setEditing}
          snaps={snapshots}
          balanceMonth={balanceMonth}
          onBalanceMonth={selectBalanceMonth}
          chartAccounts={chartAccounts}
          chartGastos={chartGastos}
          chartMonth={chartMonth}
          actions={
            <SheetLink
              sheetLink={sheetLink}
              formLink={formLink}
              scriptUrl={scriptUrl}
              showScript={showScript}
              busy={busy}
              notice={notice}
              lastPullAt={lastPullAt}
              onSheetLink={setSheetLink}
              onFormLink={setFormLink}
              onScriptUrl={setScriptUrl}
              onShowScript={setShowScript}
              onPull={onPull}
              onPush={onPush}
            />
          }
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

      <nav className="nav-safe fixed inset-x-0 bottom-0 border-t border-line bg-bg" aria-label="Secciones">
        <div className="mx-auto grid max-w-lg grid-cols-3">
          <NavButton current={tab === "saldos"} onClick={() => setTab("saldos")} icon={<Wallet className="size-4" />} label="Saldos" />
          <NavButton current={tab === "gastos"} onClick={() => setTab("gastos")} icon={<Landmark className="size-4" />} label="Gastos" />
          <NavButton current={tab === "mes"} onClick={() => setTab("mes")} icon={<CreditCard className="size-4" />} label="Mes" />
        </div>
      </nav>

      {editing ? (
        <div className="fixed inset-0 z-20 flex items-end bg-bg/80" role="presentation" onClick={() => setEditing(null)}>
          <div
            role="dialog"
            aria-labelledby="saldo-title"
            className="panel-in w-full rounded-t-xl border border-line bg-surface px-4 pt-4 pb-8"
            onClick={(event) => event.stopPropagation()}
          >
            <p className="text-sm text-muted">{editing.kind === "card" ? "Deuda en la tarjeta" : "Saldo real"}</p>
            <h2 id="saldo-title" className="font-display text-3xl text-fg">
              {editing.name}
            </h2>
            <p className="mt-1 text-sm text-muted">
              {editing.kind === "card"
                ? "Resta de lo que podés gastar. La plata sigue en las cuentas, rindiendo, hasta que pagues el resumen."
                : "Lo que ves ahora en la app. Una compra con tarjeta no baja este número."}
            </p>
            <label className="mt-4 block text-sm font-medium text-fg" htmlFor="saldo-input">
              Monto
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
                  setEditing(null);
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
    </main>
  );
}

function SheetLink({
  sheetLink,
  formLink,
  scriptUrl,
  showScript,
  busy,
  notice,
  lastPullAt,
  onSheetLink,
  onFormLink,
  onScriptUrl,
  onShowScript,
  onPull,
  onPush,
}: {
  sheetLink: string;
  formLink: string;
  scriptUrl: string;
  showScript: boolean;
  busy: "pull" | "push" | null;
  notice: string | null;
  lastPullAt: string | null;
  onSheetLink: (value: string) => void;
  onFormLink: (value: string) => void;
  onScriptUrl: (value: string) => void;
  onShowScript: (open: boolean) => void;
  onPull: () => void;
  onPush: () => void;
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
      <div className="mt-2 grid grid-cols-2 gap-2">
        <button
          type="button"
          className="press inline-flex h-12 items-center justify-center gap-2 rounded-md border border-line text-sm font-medium text-fg disabled:opacity-50"
          onClick={onPull}
          disabled={busy != null}
        >
          <RefreshCw className="size-4" aria-hidden="true" />
          {busy === "pull" ? "Trayendo…" : "Traer"}
        </button>
        <button
          type="button"
          className="press inline-flex h-12 items-center justify-center rounded-md bg-accent text-sm font-medium text-accent-fg disabled:opacity-50"
          onClick={onPush}
          disabled={busy != null}
        >
          {busy === "push" ? "Guardando…" : "Guardar saldos"}
        </button>
      </div>
      <p className="mt-3 text-xs text-faint">
        Traer lee gastos y saldos. Guardar escribe en la pestaña del mes que estás viendo. Plata actual y Diferencia no se tocan: se recalculan.
      </p>
      <details className="mt-3" open={showScript} onToggle={(event) => onShowScript(event.currentTarget.open)}>
        <summary className="cursor-pointer text-sm font-medium text-fg">URL para poder guardar</summary>
        <ol className="mt-2 list-decimal space-y-1 pl-4 text-xs text-faint">
          <li>En el Sheet: Extensiones, Apps Script. Borrá lo que haya y pegá el script.</li>
          <li>Implementar, Nueva implementación, Aplicación web. Ejecutar como vos. Quién tiene acceso: Cualquier persona.</li>
          <li>Copiá la URL que termina en /exec y pegala acá. Queda solo en este teléfono.</li>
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
  cards,
  dollars,
  balances,
  cashFilled,
  cashTotal,
  cashSum,
  usd,
  committed,
  available,
  usingEstimate,
  snaps,
  balanceMonth,
  onBalanceMonth,
  chartAccounts,
  chartGastos,
  chartMonth,
  onEdit,
  actions,
}: {
  cash: Account[];
  cards: Account[];
  dollars: Account[];
  balances: Record<string, { amount: number | null; updatedAt: string | null }>;
  cashFilled: number;
  cashTotal: number;
  cashSum: number;
  usd: number | null;
  committed: number | null;
  available: number | null;
  usingEstimate: boolean;
  snaps: MonthSnap[];
  balanceMonth: string | null;
  onBalanceMonth: (key: string) => void;
  chartAccounts: { id: string; name: string; amount: number }[];
  chartGastos: { name: string; amount: number }[];
  chartMonth: string;
  onEdit: (account: Account) => void;
  actions: ReactNode;
}) {
  return (
    <section>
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
      <div className="rounded-xl bg-surface px-4 py-5">
        <p className="text-sm text-muted">Disponible para gastar</p>
        <p className="mt-1 font-display text-5xl leading-none tracking-tight text-fg tabular-nums">
          {available == null ? "—" : money(available)}
        </p>
        <p className="mt-2 text-sm text-muted">
          {cashFilled === 0
            ? "Anotá lo que hay en cada app."
            : committed == null
              ? "Todavía no resté tarjetas. Traé el Sheet o cargá cada resumen."
              : "La plata real no se mueve. Cada compra con tarjeta ya está restada acá."}
        </p>
        <div className="mt-4 grid grid-cols-2 gap-2">
          <Stat label="Plata real" value={cashFilled > 0 ? money(cashSum) : "—"} />
          <Stat
            label={usingEstimate ? "Tarjetas, estimado" : "En tarjetas"}
            value={committed == null ? "—" : money(committed)}
          />
        </div>
        {cashFilled > 0 && cashFilled < cashTotal ? (
          <p className="mt-2 text-xs text-faint">Faltan {cashTotal - cashFilled} cuentas.</p>
        ) : null}
        {usd != null ? <p className="mt-2 text-sm tabular-nums text-muted">Dólares {money(usd, "USD")}</p> : null}
        {usingEstimate && committed != null ? (
          <p className="mt-3 text-xs text-faint">
            El estimado son los cargos con tarjeta menos los pagos de resumen. Si cargás el saldo de una tarjeta, ese número pisa el estimado.
          </p>
        ) : null}
      </div>
      <CajaCharts accounts={chartAccounts} gastos={chartGastos} monthName={chartMonth ? monthLabel(chartMonth) : "del mes"} />
      {actions}

      <AccountGroup title="Cuentas" accounts={cash} balances={balances} currency="ARS" onEdit={onEdit} />
      <AccountGroup title="Dólares" accounts={dollars} balances={balances} currency="USD" onEdit={onEdit} />
      <AccountGroup title="Tarjetas" accounts={cards} balances={balances} currency="ARS" onEdit={onEdit} debt />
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
}: {
  title: string;
  accounts: Account[];
  balances: Record<string, { amount: number | null; updatedAt: string | null }>;
  currency: "ARS" | "USD";
  onEdit: (account: Account) => void;
  debt?: boolean;
}) {
  return (
    <section className="mt-6">
      <h2 className="mb-2 text-sm font-medium text-muted">{title}</h2>
      <ul className="overflow-hidden rounded-xl border border-line">
        {accounts.map((account) => {
          const amount = balances[account.id]?.amount;
          const known = typeof amount === "number";
          return (
            <li key={account.id} className="border-b border-line last:border-b-0">
              <button
                type="button"
                onClick={() => onEdit(account)}
                className="press flex min-h-14 w-full items-center justify-between gap-3 bg-surface px-4 py-3 text-left"
              >
                <span>
                  <span className="block text-base text-fg">{account.name}</span>
                  <span className="block text-xs text-faint">{relativeUpdate(balances[account.id]?.updatedAt ?? null)}</span>
                </span>
                <span className={`text-base tabular-nums ${debt && known ? "text-bad" : "text-fg"}`}>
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
                            {card ? " · resta del disponible" : ""}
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
