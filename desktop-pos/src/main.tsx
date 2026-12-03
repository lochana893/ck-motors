import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { initSupabase } from "./lib/supabase";
import { ErrorBoundary } from "./app/ErrorBoundary";
import "./index.css";

window.addEventListener("unhandledrejection", (e) => {
  window.ck?.app.log("warn", `Unhandled promise rejection: ${String((e.reason as Error)?.stack ?? e.reason)}`);
});

async function start() {
  const device = await window.ck.settings.get().catch(() => null);
  initSupabase(device?.supabaseUrl ?? "", device?.supabaseAnonKey ?? "");
  // Imported after the client exists, so every module sees the initialised connection.
  const { App } = await import("./App");
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </StrictMode>,
  );
}

void start();
