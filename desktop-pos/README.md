# CK Motors POS (Windows desktop)

The point-of-sale and back-office app for CK Motors Vehicle Service Center, Imbulgoda, Akuressa.
It uses the same Supabase project as the website, so customers, vehicles, job cards, parts and
suppliers are shared. Built with Electron, React, TypeScript, Vite and Tailwind.

This folder is self-contained. The website ignores it: the root `tsconfig.json` and
`eslint.config.mjs` exclude `desktop-pos/`. Nothing else in the website was changed.

## Before first use: the database

The POS needs new `pos_*` tables and functions (sales, register, accounts, expenses and so on).
**They have not been applied.** There are five files; file 5 (limited administrators) can be applied later. Read [`database/README.md`](database/README.md), apply them to a
staging project first, and then to production when you are happy.
Until they are applied, staff can sign in and the website-backed modules work (workshop, customers,
vehicles, inventory, suppliers); the POS-only screens show "POS database update not installed".

## Installing on a shop computer

1. Run `CK-Motors-POS-Setup.exe`. It installs for the current Windows user without needing
   admin rights. The installer is not code-signed, so Windows SmartScreen may show
   "Windows protected your PC". Click **More info → Run anyway**.
2. On first start, enter the **Project URL** and the **anon public key**
   (Supabase → Project Settings → API). These are the same values as the website's
   `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`.
   The app refuses a `service_role` / secret key, or a key that belongs to a different project.
3. Staff sign in with their existing website staff/admin accounts. Customers cannot sign in.
4. As an admin, open **Staff & Permissions** to grant POS rights. Then go to **Settings** to
   enter business details, choose the receipt printer and A4 printer, and create a cash register.

### Adding administrators and staff

Admins can add administrators and staff in **Staff & Permissions → Add admin / staff**. They can
also edit an account's role or status and reset its password. The POS does not hold the
service-role key. It sends the signed-in admin's access token to the website's existing
`/api/admin/users` endpoint, which checks for an active admin and creates the account on the server.
- This needs the website version that accepts the POS token (`src/app/api/admin/users/route.ts`,
  committed on the `desktop-pos` branch). **Until that is merged and the website is redeployed,
  the POS shows "The website did not accept this sign-in".**
- The website address is set in Settings → This computer (default `https://ckmotors.lk`).
- A full admin can **limit** another admin (Staff & Permissions → Limit access) so they get only
  the POS permissions ticked for them. This needs database file 5. On the website a limited admin
  keeps admin access; use the Staff role to keep someone out of the website admin area.
- New accounts get a temporary password that is shown once. On first sign-in the POS asks the
  person to choose their own password. Anyone can also change their password in Settings → About.

Uninstalling removes the program but keeps this computer's settings
(`%APPDATA%\CK Motors POS`). No business data is stored on the computer; everything lives in Supabase.

## Android phone app

The same app also builds as an Android app (Capacitor 8), in `android/`. Every screen works on a
phone: the menu opens from the ☰ button, dialogs fill the screen and wide tables scroll sideways.

| | Windows | Android |
|---|---|---|
| Sign-in session | Windows DPAPI (`safeStorage`) | Android Keystore AES-GCM key (`CkNativePlugin.java`) |
| Printing / PDF | Chosen printers, silent receipts | Android print screen: pick a printer service or **Save as PDF**, then share |
| CSV export | Save dialog | Android share sheet (Drive, WhatsApp, email…) |
| Admin users | Website API via Electron `net` | Website API via native HTTP; redirects checked the same way |

Install: copy `CK-Motors-POS-<version>.apk` to the phone, open it and allow "Install unknown apps"
for the app you opened it from. On first start enter the Supabase URL and anon key, as on Windows.
App backups are switched off so the session never leaves the phone.

Build (needs JDK 21 and the Android SDK with platform 36):

```bash
npm run android:sync
```

```bash
cd android && ./gradlew assembleRelease
```

The release APK is signed only when `CK_KEYSTORE`, `CK_KEYSTORE_PASSWORD`, `CK_KEY_ALIAS` and
`CK_KEY_PASSWORD` are set. **Keep the keystore safe and out of git**: an update installs over the
old app only when it is signed with the same key.

Not yet tested on a real phone or emulator (none was available); layouts were checked in Chromium
at phone size with test data.

## Developing

Requires Node 20+ (tested on Node 22).

```bash
cd desktop-pos
```

```bash
npm ci
```

```bash
npm run dev
```

`npm run dev` starts Vite and Electron with hot reload. Optionally copy `.env.example` to `.env`
to build the connection in. Without it the first-run connection screen is used.

| Command | What it does |
|---|---|
| `npm run typecheck` | TypeScript checks for renderer and main process |
| `npm run build` | Typecheck + build `dist-electron/` and `dist/` |
| `npm start` | Run the built app |
| `npm run dist:win` | Build `release/win-unpacked/`, then `release/CK-Motors-POS-Setup.exe` |

`dist:win` needs NSIS 3 (`makensis`). On Windows, install it from nsis.sourceforge.io. On
Linux, `apt install nsis`. Set the `MAKENSIS` env var if it is not on PATH. The installer script
is `build/installer.nsi`, and `scripts/after-pack.cjs` sets the exe icon and version info.

## Security design

- The Electron renderer runs with `contextIsolation`, `sandbox` and no `nodeIntegration`.
  It only sees a small `window.ck` bridge (session, print, file save, settings, app info).
- Every IPC message is validated with Zod and accepted only from the app's own window.
- Navigation away from the app and `window.open` are blocked, and external links open in the
  browser. The production Content Security Policy only allows connections to `*.supabase.co`.
- Only the anon public key is used. Every read and write goes through the signed-in staff
  member's Supabase session and RLS.
- Money and stock changes are made only by `pos_*` database functions, which check permissions,
  lock stock rows, and use idempotency keys so a retried sale is never saved twice.
- The sign-in session is encrypted with Windows DPAPI (Electron `safeStorage`).
- Invoice, receipt, quotation and PO numbers come from the database and are never generated in the app.

## Modules

Dashboard · POS (barcode/keyboard, split payment, credit sales) · Cash Register (open,
cash in/out, close with denomination count) · Sales History (reprint, payments, void with reason) ·
Workshop / Job Cards (website job cards + service records, bill at POS) · Quotations (print/PDF,
convert to sale) · Customers · Vehicles · Inventory (stock adjustments with history, CSV) ·
Suppliers · Purchase Orders (receive goods) · Expenses · Income & Payments (outstanding invoices) ·
Financial Accounts (ledger, transfers) · Reports (15 reports, CSV/PDF/print) · Staff & Permissions ·
Settings · Audit Logs.

Receipts print on 80 mm thermal printers, and invoices, quotations, POs and reports print on A4.
Any document can also be saved as PDF.

## Known limitations / not yet verified

- **Not yet run on a real Windows PC.** The app and installer were built and tested on Linux:
  every screen was rendered in Electron with mocked data, the packaged `app.asar` was tested,
  and the installer's contents and icons were inspected. Please do a test install on one shop PC first.
- **Printing has not been tested on real printers.** Use Settings → "Print test slip" on the thermal printer.
- **Not yet tested against the live Supabase project**, because the `pos_*` migrations are not applied.
  The database functions pass 77 local tests (see `database/README.md`).
- The live website uses `inventory_parts.sku` / `category_id` and `suppliers.name`, while the repo
  migration says `part_number` / `category` / `supplier_name`. The app detects which ones exist at sign-in.
- No auto-update yet. Install a newer `Setup.exe` over the old one; settings are kept.
