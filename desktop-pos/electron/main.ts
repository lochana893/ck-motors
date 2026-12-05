import { BrowserWindow, Menu, app, dialog, session, shell } from "electron";
import path from "node:path";
import { registerIpc, setMainWindow } from "./ipc";
import { log } from "./logger";

const DEV_URL = process.env.VITE_DEV_SERVER_URL;
const isDev = Boolean(DEV_URL) && !app.isPackaged;

app.setAppUserModelId("lk.ckmotors.pos");

// Sri Lankan date format (dd/mm/yyyy) in date pickers regardless of the Windows display language.
app.commandLine.appendSwitch("lang", "en-GB");

if (!app.requestSingleInstanceLock()) {
  app.quit();
}

let mainWindow: BrowserWindow | null = null;

function isAppUrl(url: string) {
  if (isDev && DEV_URL) return url.startsWith(DEV_URL);
  return url.startsWith("file://");
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1280,
    minHeight: 720,
    show: false,
    backgroundColor: "#16181d",
    title: "CK Motors POS",
    icon: path.join(__dirname, "..", "..", "build", "icon.png"),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      spellcheck: false,
      devTools: isDev,
    },
  });
  setMainWindow(mainWindow);

  mainWindow.once("ready-to-show", () => {
    mainWindow?.maximize();
    mainWindow?.show();
  });

  // No new windows; external https links open in the default browser.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://")) void shell.openExternal(url);
    return { action: "deny" };
  });
  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (!isAppUrl(url)) {
      event.preventDefault();
      log("warn", `Blocked navigation to ${url}`);
    }
  });
  mainWindow.webContents.on("render-process-gone", (_event, details) => {
    log("error", `Renderer gone: ${details.reason}`);
    if (details.reason !== "clean-exit") {
      void dialog
        .showMessageBox({ type: "error", title: "CK Motors POS", message: "The application stopped unexpectedly. It will reload now." })
        .then(() => mainWindow?.reload());
    }
  });

  if (isDev && DEV_URL) {
    void mainWindow.loadURL(DEV_URL);
  } else {
    void mainWindow.loadFile(path.join(__dirname, "..", "..", "dist", "index.html"));
  }
}

app.on("second-instance", () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

app.on("web-contents-created", (_event, contents) => {
  contents.on("will-attach-webview", (event) => event.preventDefault());
});

process.on("uncaughtException", (error) => log("error", `Uncaught: ${error.stack || error.message}`));
process.on("unhandledRejection", (reason) => log("error", `Unhandled rejection: ${String(reason)}`));

app.whenReady().then(() => {
  log("info", `CK Motors POS ${app.getVersion()} starting (electron ${process.versions.electron})`);
  // Only desktop notifications (new website bookings) are allowed; camera, microphone,
  // location, clipboard-read etc. stay denied.
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => callback(permission === "notifications"));
  session.defaultSession.setPermissionCheckHandler((_wc, permission) => permission === "notifications");

  if (!isDev) Menu.setApplicationMenu(null);
  registerIpc();
  createWindow();
});

app.on("window-all-closed", () => {
  app.quit();
});
