import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { Balance, Movement } from "./model";
import type { MonthSnap } from "./sheet-public";

type CashState = {
  balances: Record<string, Balance>;
  movements: Movement[];
  snapshots: MonthSnap[];
  balanceMonth: string | null;
  lastPullAt: string | null;
  sheetLink: string;
  formLink: string;
  scriptUrl: string;
  yieldTna: Record<string, number>;
  setBalance: (id: string, amount: number | null) => void;
  setMovements: (movements: Movement[], pulledAt: string) => void;
  setSheetLink: (sheetLink: string) => void;
  setFormLink: (formLink: string) => void;
  setScriptUrl: (scriptUrl: string) => void;
  setYieldTna: (id: string, tna: number | null) => void;
  applySheet: (movements: Movement[], snapshots: MonthSnap[], pulledAt: string) => void;
  selectBalanceMonth: (key: string) => void;
  replaceSnapshot: (snap: MonthSnap) => void;
};

function withSnapshot(
  balances: Record<string, Balance>,
  snapshots: MonthSnap[],
  key: string | null,
): Record<string, Balance> {
  const snap = snapshots.find((item) => item.key === key) ?? snapshots[0];
  if (!snap) return balances;
  const ids = [...new Set(snapshots.flatMap((item) => Object.keys(item.amounts)))];
  const next = { ...balances };
  const updatedAt = new Date().toISOString();
  for (const id of ids) {
    const amount = snap.amounts[id];
    next[id] = { amount: typeof amount === "number" ? amount : null, updatedAt };
  }
  return next;
}

export const useCashStore = create<CashState>()(
  persist(
    (set) => ({
      balances: {},
      movements: [],
      snapshots: [],
      balanceMonth: null,
      lastPullAt: null,
      sheetLink: "",
      formLink: "",
      scriptUrl: "",
      yieldTna: {},
      setBalance: (id, amount) =>
        set((state) => ({
          balances: {
            ...state.balances,
            [id]: { amount, updatedAt: new Date().toISOString() },
          },
        })),
      setMovements: (movements, pulledAt) => set({ movements, lastPullAt: pulledAt }),
      setSheetLink: (sheetLink) => set({ sheetLink }),
      setFormLink: (formLink) => set({ formLink }),
      setScriptUrl: (scriptUrl) => set({ scriptUrl }),
      setYieldTna: (id, tna) =>
        set((state) => {
          const yieldTna = { ...state.yieldTna };
          if (tna == null) delete yieldTna[id];
          else yieldTna[id] = tna;
          return { yieldTna };
        }),
      applySheet: (movements, snapshots, pulledAt) =>
        set((state) => {
          const balanceMonth = snapshots[0]?.key ?? null;
          return {
            movements,
            snapshots,
            balanceMonth,
            lastPullAt: pulledAt,
            balances: withSnapshot(state.balances, snapshots, balanceMonth),
          };
        }),
      selectBalanceMonth: (key) =>
        set((state) => ({
          balanceMonth: key,
          balances: withSnapshot(state.balances, state.snapshots, key),
        })),
      replaceSnapshot: (snap) =>
        set((state) => {
          const exists = state.snapshots.some((item) => item.key === snap.key);
          const snapshots = exists
            ? state.snapshots.map((item) => (item.key === snap.key ? snap : item))
            : [snap, ...state.snapshots].sort((a, b) => (a.key < b.key ? 1 : -1));
          return {
            snapshots,
            balances: state.balanceMonth === snap.key ? withSnapshot(state.balances, snapshots, snap.key) : state.balances,
          };
        }),
    }),
    { name: "caja-cashflow-v1" },
  ),
);