// Sandboxed preload: may only require("electron"). Exposes a small, typed API — never
// ipcRenderer itself — to the renderer.
import { contextBridge, ipcRenderer } from "electron";
import type { CkBridge } from "../shared/ipc-types";

const bridge: CkBridge = {
  session: {
    get: (key) => ipcRenderer.invoke("session:get", key),
    set: (key, value) => ipcRenderer.invoke("session:set", key, value),
    remove: (key) => ipcRenderer.invoke("session:remove", key),
  },
  print: {
    listPrinters: () => ipcRenderer.invoke("print:list"),
    html: (req) => ipcRenderer.invoke("print:html", req),
    pdf: (req) => ipcRenderer.invoke("print:pdf", req),
  },
  file: {
    saveText: (req) => ipcRenderer.invoke("file:saveText", req),
  },
  settings: {
    get: () => ipcRenderer.invoke("settings:get"),
    set: (patch) => ipcRenderer.invoke("settings:set", patch),
  },
  adminUsers: {
    request: (req) => ipcRenderer.invoke("admin:users", req),
  },
  app: {
    info: () => ipcRenderer.invoke("app:info"),
    log: (level, message) => ipcRenderer.send("app:log", level, message),
    openLogsFolder: () => ipcRenderer.invoke("app:openLogs"),
    openExternal: (url) => ipcRenderer.invoke("app:openExternal", url),
  },
  updates: {
    check: () => ipcRenderer.invoke("updates:check"),
    install: () => ipcRenderer.invoke("updates:install"),
    onProgress: (cb) => {
      const handler = (_e: unknown, p: { received: number; total: number }) => cb({ received: Number(p?.received) || 0, total: Number(p?.total) || 0 });
      ipcRenderer.on("updates:progress", handler);
      return () => ipcRenderer.removeListener("updates:progress", handler);
    },
  },
};

contextBridge.exposeInMainWorld("ck", bridge);
