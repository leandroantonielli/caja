import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { Balance, Movement } from "./model";

type CashState = {
  balances: Record<string, Balance>;
  movements: Movement[];
  lastPullAt: string | null;
  sheetLink: string;
  formLink: string;
  setBalance: (id: string, amount: number | null) => void;
  setMovements: (movements: Movement[], pulledAt: string) => void;
  setSheetLink: (sheetLink: string) => void;
  setFormLink: (formLink: string) => void;
};

export const useCashStore = create<CashState>()(
  persist(
    (set) => ({
      balances: {},
      movements: [],
      lastPullAt: null,
      sheetLink: "",
      formLink: "",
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
    }),
    { name: "caja-cashflow-v1" },
  ),
);
