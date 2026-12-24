// Types shared by the preload bridge and the renderer. Type-only: no runtime code here,
// because the sandboxed preload cannot load local modules.

export type PrintMode = "receipt" | "a4";

export interface PrintRequest {
  html: string;
  mode: PrintMode;
  /** Printer name from listPrinters(). Empty = system default / dialog. */
  deviceName?: string;
  /** true = print without the system dialog (requires deviceName or default printer). */
  silent?: boolean;
  copies?: number;
}

export interface PdfRequest {
  html: string;
  mode: PrintMode;
  defaultFileName: string;
}

export interface SaveTextRequest {
  content: string;
  defaultFileName: string;
  filters: { name: string; extensions: string[] }[];
}

export interface PrinterInfo {
  name: string;
  displayName: string;
  isDefault: boolean;
}

export interface DeviceSettings {
  receiptPrinter: string;
  a4Printer: string;
  silentReceipt: boolean;
  receiptCopies: number;
  theme: "light" | "dark" | "system";
  registerId: string;
  sidebarCollapsed: boolean;
  /** Supabase project URL (https://<ref>.supabase.co). Not secret. */
  supabaseUrl: string;
  /** Supabase PUBLIC anon key. Validated so a service-role key can never be stored. */
  supabaseAnonKey: string;
  /** Website address (https://ckmotors.lk). Used only for admin user management. */
  websiteUrl: string;
}

export type AdminUserRole = "admin" | "staff";

/** Requests forwarded to the website's /api/admin/users (which holds the service-role key). */
export type AdminUsersRequest =
  | { accessToken: string; method: "GET" }
  | { accessToken: string; method: "POST"; body: { full_name: string; email: string; phone?: string; role: AdminUserRole } }
  | { accessToken: string; method: "PATCH"; body: { id: string; action: "reset" } }
  | { accessToken: string; method: "PATCH"; body: { id: string; action?: "update"; full_name: string; phone: string; role: AdminUserRole; status: "active" | "disabled" } };

export interface AdminUsersResponse {
  status: number;
  body: unknown;
}

export interface AppInfo {
  name: string;
  version: string;
  platform: string;
  electron: string;
  chrome: string;
  userDataPath: string;
  logPath: string;
  encryptionAvailable: boolean;
}

export interface UpdateInfo {
  current: string;
  /** Newest published POS version, or null if none was found. */
  latest: string | null;
  available: boolean;
  notes: string;
  publishedAt: string | null;
  /** Download size of this device's installer / APK in bytes (0 if unknown). */
  size: number;
  /** false when this device cannot install the update itself (then the release page opens). */
  canInstall: boolean;
}

export interface UpdateProgress {
  received: number;
  total: number;
}

export interface ResultOk<T> { ok: true; data: T }
export interface ResultErr { ok: false; error: string }
export type IpcResult<T> = ResultOk<T> | ResultErr;

export interface CkBridge {
  session: {
    get(key: string): Promise<string | null>;
    set(key: string, value: string): Promise<void>;
    remove(key: string): Promise<void>;
  };
  print: {
    listPrinters(): Promise<IpcResult<PrinterInfo[]>>;
    html(req: PrintRequest): Promise<IpcResult<null>>;
    pdf(req: PdfRequest): Promise<IpcResult<string | null>>;
  };
  file: {
    saveText(req: SaveTextRequest): Promise<IpcResult<string | null>>;
  };
  settings: {
    get(): Promise<DeviceSettings>;
    set(patch: Partial<DeviceSettings>): Promise<DeviceSettings>;
  };
  adminUsers: {
    request(req: AdminUsersRequest): Promise<IpcResult<AdminUsersResponse>>;
  };
  app: {
    info(): Promise<AppInfo>;
    log(level: "info" | "warn" | "error", message: string): void;
    openLogsFolder(): Promise<void>;
    /** Opens a WhatsApp chat, the phone dialer (Android) or the release page. Other addresses are refused. */
    openExternal(url: string): Promise<IpcResult<null>>;
  };
  updates: {
    check(): Promise<IpcResult<UpdateInfo>>;
    /** Windows: downloads, checks and runs the installer, which restarts the app. Android: downloads the APK in the browser. */
    install(): Promise<IpcResult<null>>;
    onProgress(cb: (p: UpdateProgress) => void): () => void;
  };
}
