import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { CajaApp } from "@/components/caja-app";
import "@/styles.css";

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    <StrictMode>
      <CajaApp />
    </StrictMode>,
  );
}
