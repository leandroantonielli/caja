export type AccountKind = "cash" | "card" | "usd";

export type Account = {
  id: string;
  name: string;
  kind: AccountKind;
  aliases: string[];
};

export type Movement = {
  id: string;
  at: string;
  tipo: string;
  detalle: string;
  valor: number;
  medio: string;
  usd: number | null;
};

export type Balance = {
  amount: number | null;
  updatedAt: string | null;
};

export const ACCOUNTS: Account[] = [
  { id: "cocos", name: "Cocos", kind: "cash", aliases: ["cocos"] },
  { id: "lemon", name: "Lemon", kind: "cash", aliases: ["lemon"] },
  { id: "mp", name: "Mercado Pago", kind: "cash", aliases: ["mp", "mercadopago", "mercado pago"] },
  { id: "efectivo", name: "Efectivo", kind: "cash", aliases: ["efectivo"] },
  { id: "ciudad", name: "Banco Ciudad", kind: "cash", aliases: ["ciudad", "banco ciudad/bueapp", "banco ciudad", "bueapp"] },
  { id: "brubank", name: "Brubank", kind: "cash", aliases: ["brubank"] },
  { id: "carrefour", name: "Carrefour Banco", kind: "cash", aliases: ["carrefour banco", "carrefour"] },
  { id: "ppay", name: "Personal Pay", kind: "cash", aliases: ["personal pay", "personalpay"] },
  { id: "uala", name: "UALA", kind: "cash", aliases: ["uala"] },
  { id: "lb", name: "LB Finanzas", kind: "cash", aliases: ["lb finanzas", "lb"] },
  { id: "ripio", name: "Ripio", kind: "cash", aliases: ["ripio"] },
  { id: "astropay", name: "Astropay", kind: "cash", aliases: ["astropay"] },
  { id: "usd", name: "Dólares", kind: "usd", aliases: ["dolares", "dólares", "usd"] },
  { id: "tc-mp", name: "Credito MercadoPago Master", kind: "card", aliases: ["credito mercadopago master", "credito mp master"] },
  { id: "tc-visa-ciudad", name: "Credito VISA Ciudad", kind: "card", aliases: ["credito visa ciudad", "visa ciudad", "credito visa"] },
  { id: "tc-master-ciudad", name: "Credito Master Ciudad", kind: "card", aliases: ["credito master ciudad", "master ciudad", "credito master"] },
];

export const CARD_NAMES = ["Credito MercadoPago Master", "Credito VISA Ciudad", "Credito Master Ciudad"];

export function norm(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

export function accountByMedio(medio: string): Account | undefined {
  const key = norm(medio);
  if (!key) return undefined;
  return ACCOUNTS.find((account) => account.aliases.some((alias) => alias === key));
}

export function isCardMedio(medio: string): boolean {
  const account = accountByMedio(medio);
  if (account) return account.kind === "card";
  const key = norm(medio);
  return key.startsWith("credito") || key.includes("tarjeta");
}

export function parseAmount(raw: string): number | null {
  let s = raw.trim().replace(/\s/g, "").replace(/\$/g, "");
  if (!s || s === "-") return null;
  const wrapped = /^\(.*\)$/.test(s);
  const signed = s.startsWith("-");
  s = s.replace(/[()]/g, "").replace(/^-/, "");
  if (s.includes(",")) {
    const parts = s.split(",");
    if (parts.length === 2 && parts[1].length <= 2) {
      s = `${parts[0].replace(/\./g, "")}.${parts[1]}`;
    } else {
      s = s.replace(/\./g, "").replace(/,/g, "");
    }
  } else if (/^\d{1,3}(\.\d{3})+$/.test(s)) {
    s = s.replace(/\./g, "");
  }
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  return wrapped || signed ? -Math.abs(n) : n;
}

export function parseStamp(raw: string): Date | null {
  const match = raw
    .trim()
    .match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (!match) return null;
  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  const hour = Number(match[4] ?? "0");
  const minute = Number(match[5] ?? "0");
  const second = Number(match[6] ?? "0");
  const date = new Date(year, month - 1, day, hour, minute, second);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const source = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];
    if (quoted) {
      if (char === '"') {
        if (source[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        cell += char;
      }
      continue;
    }
    if (char === '"') {
      quoted = true;
    } else if (char === ",") {
      row.push(cell);
      cell = "";
    } else if (char === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else if (char !== "\r") {
      cell += char;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

export function movementsFromTable(rows: string[][]): Movement[] {
  const headerIdx = rows.findIndex((row) =>
    row.some((cell) => norm(cell).includes("tipo de gasto")),
  );
  if (headerIdx < 0) return [];
  const header = rows[headerIdx].map((cell) => norm(cell));
  const col = (...needles: string[]) =>
    header.findIndex((cell) => needles.some((needle) => cell.includes(needle)));
  const iDate = col("marca");
  const iTipo = col("tipo de gasto");
  const iDet = col("detalle");
  const iVal = col("valor");
  const iMed = col("pagaste");
  const iUsd = col("dolar");
  const out: Movement[] = [];
  for (let index = headerIdx + 1; index < rows.length; index += 1) {
    const row = rows[index];
    if (row.some((cell) => norm(cell).includes("tipo de gasto"))) break;
    const tipo = (row[iTipo] ?? "").trim();
    const detalle = (row[iDet] ?? "").trim();
    const medio = (row[iMed] ?? "").trim();
    const valor = parseAmount(row[iVal] ?? "");
    const at = iDate >= 0 ? parseStamp(row[iDate] ?? "") : null;
    if (!tipo || !at || valor == null) continue;
    out.push({
      id: `${at.toISOString()}-${index}-${norm(medio)}`,
      at: at.toISOString(),
      tipo,
      detalle,
      valor,
      medio,
      usd: iUsd >= 0 ? parseAmount(row[iUsd] ?? "") : null,
    });
  }
  return out;
}

export function movementsFromCsv(csv: string): Movement[] {
  return movementsFromTable(parseCsv(csv));
}

export function extractTable(data: unknown): string[][] {
  if (typeof data === "string") return parseCsv(data);
  if (Array.isArray(data)) {
    if (data.every((row) => Array.isArray(row))) {
      return (data as unknown[][]).map((row) => row.map((cell) => String(cell ?? "")));
    }
  }
  if (!data || typeof data !== "object") return [];
  const record = data as Record<string, unknown>;
  if (typeof record.content === "string") return parseCsv(record.content);
  if (typeof record.text === "string") return parseCsv(record.text);
  if (typeof record.csv === "string") return parseCsv(record.csv);
  if (Array.isArray(record.values)) return extractTable(record.values);
  if (Array.isArray(record.ranges)) {
    const chunks = record.ranges.flatMap((range) => {
      if (!range || typeof range !== "object") return [];
      const body = range as Record<string, unknown>;
      if (typeof body.content === "string") return parseCsv(body.content);
      if (Array.isArray(body.values)) return extractTable(body.values);
      return [];
    });
    return chunks;
  }
  return [];
}

export function cardDebtEstimate(movements: Movement[]): number {
  let charges = 0;
  let payments = 0;
  for (const movement of movements) {
    if (isCardMedio(movement.medio)) {
      charges -= movement.valor;
    } else if (norm(movement.tipo) === "tarjetas de credito" && movement.valor < 0) {
      payments += -movement.valor;
    }
  }
  return Math.max(0, charges - payments);
}

export type CardSpend = { name: string; amount: number; items: Movement[] };

export function cardSpendForMonth(movements: Movement[], month: string): CardSpend[] {
  const groups = new Map<string, CardSpend>();
  for (const movement of movements) {
    if (!month || monthKey(movement.at) !== month || !isCardMedio(movement.medio)) continue;
    const account = accountByMedio(movement.medio);
    const name = account?.name ?? movement.medio;
    const current = groups.get(name) ?? { name, amount: 0, items: [] };
    current.amount -= movement.valor;
    current.items.push(movement);
    groups.set(name, current);
  }
  return [...groups.values()]
    .map((group) => ({ ...group, items: group.items.sort((a, b) => (a.at < b.at ? 1 : -1)) }))
    .sort((a, b) => b.amount - a.amount);
}

export function money(value: number, currency: "ARS" | "USD" = "ARS"): string {
  return new Intl.NumberFormat("es-AR", {
    style: "currency",
    currency,
    maximumFractionDigits: 0,
  }).format(value);
}

export function monthKey(iso: string): string {
  const date = new Date(iso);
  const month = String(date.getMonth() + 1).padStart(2, "0");
  return `${date.getFullYear()}-${month}`;
}

export function monthLabel(key: string): string {
  const [year, month] = key.split("-");
  const date = new Date(Number(year), Number(month) - 1, 1);
  const label = new Intl.DateTimeFormat("es-AR", { month: "long", year: "numeric" }).format(date);
  return label.charAt(0).toUpperCase() + label.slice(1);
}

export function dayLabel(iso: string): string {
  const label = new Intl.DateTimeFormat("es-AR", {
    weekday: "long",
    day: "numeric",
    month: "short",
  }).format(new Date(iso));
  return label.charAt(0).toUpperCase() + label.slice(1);
}

export function relativeUpdate(iso: string | null): string {
  if (!iso) return "Sin cargar";
  const delta = Date.now() - new Date(iso).getTime();
  const minutes = Math.round(delta / 60000);
  if (minutes < 1) return "Recién";
  if (minutes < 60) return `Hace ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `Hace ${hours} h`;
  const days = Math.round(hours / 24);
  return `Hace ${days} d`;
}
