import { ACCOUNTS, movementsFromTable, norm, parseAmount, parseStamp, type Movement } from "./model";

type GvizCell = { v?: unknown; f?: string } | null;
type GvizPayload = {
  status?: string;
  table?: {
    cols: { label?: string }[];
    rows: { c: GvizCell[] | null }[];
  };
};

export function spreadsheetIdFromLink(input: string): string | null {
  const text = input.trim();
  const fromUrl = text.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (fromUrl) return fromUrl[1];
  if (/^[a-zA-Z0-9-_]{25,}$/.test(text)) return text;
  return null;
}

export function formUrlFromLink(input: string): string | null {
  const text = input.trim();
  if (!text) return null;
  try {
    const url = new URL(text);
    if (url.protocol !== "https:" || !url.hostname.endsWith("google.com")) return null;
    return url.toString();
  } catch {
    return null;
  }
}

function cellText(cell: GvizCell): string {
  if (!cell) return "";
  if (typeof cell.f === "string" && /\d{1,2}\/\d{1,2}\/\d{2,4}/.test(cell.f)) return cell.f;
  if (typeof cell.v === "number" && Number.isFinite(cell.v)) return String(cell.v);
  if (typeof cell.f === "string" && cell.f.trim()) return cell.f;
  if (typeof cell.v === "string") {
    const date = cell.v.match(/^Date\((\d+),(\d+),(\d+)(?:,(\d+),(\d+)(?:,(\d+))?)?\)$/);
    if (!date) return cell.v;
    const day = date[3].padStart(2, "0");
    const month = String(Number(date[2]) + 1).padStart(2, "0");
    const hour = (date[4] ?? "0").padStart(2, "0");
    const minute = (date[5] ?? "0").padStart(2, "0");
    const second = (date[6] ?? "0").padStart(2, "0");
    return `${day}/${month}/${date[1]} ${hour}:${minute}:${second}`;
  }
  if (typeof cell.v === "number" && Number.isFinite(cell.v)) return String(cell.v);
  return "";
}

export function gvizToRows(payload: GvizPayload, withLabels = true): string[][] {
  const table = payload.table;
  if (!table) return [];
  const body = table.rows.map((row) => (row.c ?? []).map((cell) => cellText(cell)));
  if (!withLabels) return body;
  const header = table.cols.map((col) => col.label ?? "");
  if (header.every((cell) => !cell.trim())) return body;
  return [header, ...body];
}

const SHORT_MONTHS: [number, string][] = [
  [1, "Ene"],
  [2, "Feb"],
  [3, "Mar"],
  [4, "Abr"],
  [5, "May"],
  [6, "Jun"],
  [7, "Jul"],
  [8, "Ago"],
  [9, "Sep"],
  [10, "Oct"],
  [11, "Nov"],
  [12, "Dic"],
];

const LONG_2025 = ["Enero25", "Feb25", "Mar25", "Abr25", "May25", "Jun25", "Jul25", "Ago25", "Sept25", "Oct25", "Nov25", "Dic25"];

export type MonthTab = { tab: string; key: string };

export function monthTabs(now = new Date()): MonthTab[] {
  const tabs: MonthTab[] = [];
  const push = (tab: string, year: number, month: number) => {
    tabs.push({ tab, key: `${year}-${String(month).padStart(2, "0")}` });
  };
  LONG_2025.forEach((tab, index) => push(tab, 2025, index + 1));
  for (const year of [2026, 2027]) {
    const last = year === now.getFullYear() ? now.getMonth() + 2 : year < now.getFullYear() ? 12 : 1;
    for (const [month, name] of SHORT_MONTHS) {
      if (year > now.getFullYear() && month > last) continue;
      if (year === now.getFullYear() && month > last) continue;
      push(`${name}${String(year).slice(2)}`, year, month);
    }
  }
  return tabs;
}

export type MonthSnap = {
  key: string;
  tab: string;
  diferencia: number | null;
  plataActual: number | null;
  balance: number | null;
  amounts: Record<string, number>;
};

export function parseBalanceBlock(rows: string[][]): Pick<MonthSnap, "diferencia" | "plataActual" | "amounts"> {
  let diferencia: number | null = null;
  let plataActual: number | null = null;
  const amounts: Record<string, number> = {};
  for (const row of rows) {
    const name = norm(row[0] ?? "");
    if (!name) continue;
    const amount = parseAmount(row[1] ?? "");
    if (name.startsWith("diferencia")) {
      diferencia = amount;
      continue;
    }
    if (name.startsWith("plata actual")) {
      plataActual = amount;
      continue;
    }
    const account = ACCOUNTS.find(
      (item) => item.kind === "cash" && item.aliases.some((alias) => alias === name),
    );
    if (account && amount != null) amounts[account.id] = amount;
  }
  return { diferencia, plataActual, amounts };
}

export function parseSheetBalance(rows: string[][]): number | null {
  for (const row of rows) {
    if (norm(row[0] ?? "") === "balance") return parseAmount(row[1] ?? "");
  }
  return null;
}

export function parseMonthGrid(rows: string[][]): Pick<MonthSnap, "diferencia" | "plataActual" | "amounts" | "balance"> {
  return {
    ...parseBalanceBlock(rows.map((row) => [row[7] ?? "", row[8] ?? ""])),
    balance: parseSheetBalance(rows),
  };
}

export function movementsFromLoose(rows: string[][]): Movement[] {
  const out: Movement[] = [];
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    const at = parseStamp(row[0] ?? "");
    const tipo = (row[1] ?? "").trim();
    const detalle = (row[2] ?? "").trim();
    const valor = parseAmount(row[3] ?? "");
    const medio = (row[4] ?? "").trim();
    if (!at || !tipo || valor == null) continue;
    if (norm(tipo).includes("tipo de gasto")) continue;
    out.push({
      id: `${at.toISOString()}-${index}-${norm(medio)}-${norm(detalle)}`,
      at: at.toISOString(),
      tipo,
      detalle,
      valor,
      medio,
      usd: null,
    });
  }
  return out;
}

export function dedupeMovements(list: Movement[]): Movement[] {
  const seen = new Set<string>();
  const out: Movement[] = [];
  for (const movement of list) {
    const key = [movement.at, norm(movement.tipo), norm(movement.detalle), movement.valor, norm(movement.medio)].join("|");
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(movement);
  }
  return out;
}

function loadGviz(spreadsheetId: string, sheet: string, range: string, withLabels: boolean): Promise<string[][] | null> {
  return new Promise((resolve) => {
    const callback = `cajaGviz_${Math.random().toString(36).slice(2)}`;
    const host = window as unknown as Record<string, (data: GvizPayload) => void>;
    const script = document.createElement("script");
    const timeout = window.setTimeout(() => {
      cleanup();
      resolve(null);
    }, 12000);

    function cleanup() {
      window.clearTimeout(timeout);
      script.remove();
      delete host[callback];
    }

    host[callback] = (data) => {
      cleanup();
      if (!data || data.status !== "ok") {
        resolve(null);
        return;
      }
      resolve(gvizToRows(data, withLabels));
    };
    script.onerror = () => {
      cleanup();
      resolve(null);
    };
    const tqx = encodeURIComponent(`out:json;responseHandler:${callback}`);
    script.src = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(spreadsheetId)}/gviz/tq?tqx=${tqx}&sheet=${encodeURIComponent(sheet)}&headers=${withLabels ? 1 : 0}&range=${encodeURIComponent(range)}&t=${Date.now()}`;
    document.head.appendChild(script);
  });
}

export async function loadWorkbook(spreadsheetId: string): Promise<{ movements: Movement[]; snaps: MonthSnap[] }> {
  const respuestas = await loadGviz(spreadsheetId, "Respuestas", "A1:F1500", true);
  if (!respuestas) {
    throw new Error(
      "No pude leer Respuestas. El Sheet tiene que estar compartido como «cualquiera con el enlace puede ver».",
    );
  }
  const extras: Movement[] = [];
  const snaps: MonthSnap[] = [];
  const tabs = monthTabs();
  for (let index = 0; index < tabs.length; index += 4) {
    const batch = tabs.slice(index, index + 4);
    const found = await Promise.all(
      batch.map(async (tab) => {
        const [gridRows, expenseRows] = await Promise.all([
          loadGviz(spreadsheetId, tab.tab, "A1:I26", false),
          loadGviz(spreadsheetId, tab.tab, "A30:F800", false),
        ]);
        return { tab, gridRows, expenseRows };
      }),
    );
    for (const item of found) {
      const parsed = item.gridRows
        ? parseMonthGrid(item.gridRows)
        : { diferencia: null, plataActual: null, balance: null, amounts: {} };
      if (parsed.plataActual != null || parsed.balance != null || Object.keys(parsed.amounts).length > 0) {
        snaps.push({ key: item.tab.key, tab: item.tab.tab, ...parsed });
      }
      if (item.expenseRows) extras.push(...movementsFromLoose(item.expenseRows));
    }
  }
  snaps.sort((a, b) => (a.key < b.key ? 1 : -1));
  return { movements: dedupeMovements([...movementsFromTable(respuestas), ...extras]), snaps };
}

export const SHEET_LABELS: Record<string, string> = {
  cocos: "Cocos",
  lemon: "Lemon",
  mp: "MP",
  efectivo: "Efectivo",
  ciudad: "Ciudad",
  brubank: "Brubank",
  carrefour: "Carrefour banco",
  ppay: "Personal pay",
  uala: "Uala",
  lb: "LB finanzas",
  ripio: "Ripio",
};

export const SAVE_SCRIPT = `function doGet(e) {
  var cb = e.parameter.callback || "cb";
  var out = { ok: false, written: 0, skipped: [], missing: [], cells: [] };
  function norm(value) {
    return String(value || "").trim().toLowerCase()
      .replace(/á/g, "a").replace(/é/g, "e").replace(/í/g, "i").replace(/ó/g, "o").replace(/ú/g, "u");
  }
  try {
    var body = JSON.parse(e.parameter.data);
    var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(body.tab);
    if (!sheet) throw new Error("No está la pestaña " + body.tab);
    var range = sheet.getRange("H14:I40");
    var names = range.getValues();
    (body.rows || []).forEach(function (row) {
      var wanted = norm(row.name);
      var found = false;
      for (var i = 0; i < names.length; i++) {
        if (norm(names[i][0]) !== wanted) continue;
        found = true;
        range.getCell(i + 1, 2).setValue(row.amount);
        out.written += 1;
        out.cells.push(String(names[i][0]) + " " + row.amount);
      }
      if (!found) out.missing.push(row.name);
    });
    out.ok = out.written > 0;
    if (!out.ok && !out.error) out.error = "No escribí ninguna celda en " + body.tab + ".";
    SpreadsheetApp.flush();
    out.file = SpreadsheetApp.getActiveSpreadsheet().getName();
  } catch (err) {
    out.error = String(err);
  }
  return ContentService.createTextOutput(cb + "(" + JSON.stringify(out) + ")").setMimeType(ContentService.MimeType.JAVASCRIPT);
}`;

export function scriptUrlOk(input: string): string | null {
  const text = input.trim();
  try {
    const url = new URL(text);
    if (url.protocol !== "https:" || url.hostname !== "script.google.com") return null;
    if (!url.pathname.includes("/macros/s/") || !url.pathname.endsWith("/exec")) return null;
    return url.toString();
  } catch {
    return null;
  }
}

export async function loadBalance(spreadsheetId: string, tab: string, key: string): Promise<MonthSnap | null> {
  const rows = await loadGviz(spreadsheetId, tab, "A1:I26", false);
  if (!rows) return null;
  const parsed = parseMonthGrid(rows);
  if (parsed.plataActual == null && parsed.balance == null && Object.keys(parsed.amounts).length === 0) return null;
  return { key, tab, ...parsed };
}

export function pushSaldos(
  scriptUrl: string,
  tab: string,
  rows: { name: string; amount: number }[],
): Promise<{ ok: boolean; written?: number; skipped: string[]; missing: string[]; cells: string[]; file?: string; error?: string }> {
  return new Promise((resolve, reject) => {
    const callback = `cajaPush_${Math.random().toString(36).slice(2)}`;
    const host = window as unknown as Record<string, (data: { ok?: boolean; written?: number; skipped?: string[]; missing?: string[]; cells?: string[]; file?: string; error?: string }) => void>;
    const script = document.createElement("script");
    const timeout = window.setTimeout(() => {
      cleanup();
      reject(new Error("El script no respondió. La implementación tiene que ser «Cualquier persona» y la URL terminar en /exec."));
    }, 20000);

    function cleanup() {
      window.clearTimeout(timeout);
      script.remove();
      delete host[callback];
    }

    host[callback] = (data) => {
      cleanup();
      resolve({
        ok: Boolean(data?.ok),
        written: typeof data?.written === "number" ? data.written : undefined,
        skipped: data?.skipped ?? [],
        missing: data?.missing ?? [],
        cells: data?.cells ?? [],
        file: data?.file,
        error: data?.error,
      });
    };
    script.onerror = () => {
      cleanup();
      reject(new Error("No pude llamar al script. Revisá la URL."));
    };
    const url = new URL(scriptUrl);
    url.searchParams.set("callback", callback);
    url.searchParams.set("data", JSON.stringify({ tab, rows }));
    script.src = url.toString();
    document.head.appendChild(script);
  });
}
