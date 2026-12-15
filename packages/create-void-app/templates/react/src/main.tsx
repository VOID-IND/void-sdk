import { createRoot } from "react-dom/client";
import { VoidProvider } from "@void-platform/sdk/react";
import { App } from "./app";
import "./styles.css";

createRoot(document.getElementById("root")!).render(
  <VoidProvider loading={<p className="muted">Connecting…</p>} fallback={(error) => <p className="error">{error.message}</p>}>
    <App />
  </VoidProvider>,
);
