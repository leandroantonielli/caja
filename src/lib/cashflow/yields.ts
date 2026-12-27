export const YIELD_AS_OF = "2026-12-26";
export const YIELD_SOURCE = "https://comparatasas.ar/";

export type YieldInfo = {
  tna: number;
  cap: number | null;
  note: string;
  estimated: boolean;
  presets: number[];
};

export const DEFAULT_YIELDS: Record<string, YieldInfo> = {
  uala: {
    tna: 19,
    cap: 1_000_000,
    note: "Base, tope $1.000.000. Plus 1 es 20% si gastás $50.000 en el mes. Plus 2 es 24% si gastás $500.000.",
    estimated: false,
    presets: [19, 20, 24],
  },
  lemon: {
    tna: 22.92,
    cap: 4_000_000,
    note: "Fondo de liquidez, estimado a 7 días. No es una tasa fija.",
    estimated: true,
    presets: [22.92, 21.92],
  },
  mp: {
    tna: 19.58,
    cap: null,
    note: "Fondo money market, estimado a 7 días.",
    estimated: true,
    presets: [19.58],
  },
  brubank: {
    tna: 19,
    cap: 1_000_000,
    note: "Cuenta Max hasta $1.000.000. La cartera seleccionada es 22% hasta $2.000.000.",
    estimated: false,
    presets: [19, 22],
  },
  ppay: {
    tna: 19.84,
    cap: null,
    note: "Fondo money market, estimado a 7 días.",
    estimated: true,
    presets: [19.84],
  },
  carrefour: {
    tna: 20,
    cap: null,
    note: "Cuenta remunerada, sin tope publicado.",
    estimated: false,
    presets: [20],
  },
  cocos: {
    tna: 20.17,
    cap: null,
    note: "FCI de liquidez, estimado a 7 días.",
    estimated: true,
    presets: [20.17],
  },
};

export function capFor(id: string, tna: number, info: YieldInfo): number | null {
  if (id === "brubank" && tna >= 22) return 2_000_000;
  if (id === "lemon" && tna < 22.5) return 2_000_000;
  return info.cap;
}

export function monthlyYield(amount: number, tna: number, cap: number | null): { base: number; monthly: number } {
  const positive = Math.max(0, amount);
  const base = cap == null ? positive : Math.min(positive, cap);
  return { base, monthly: (base * tna) / 100 / 12 };
}

export function formatTna(tna: number): string {
  return `${new Intl.NumberFormat("es-AR", { maximumFractionDigits: 2 }).format(tna)}%`;
}
