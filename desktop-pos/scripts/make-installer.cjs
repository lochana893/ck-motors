// Builds release/CK-Motors-POS-Setup.exe from release/win-unpacked with NSIS (makensis).
// Works on Windows, Linux and macOS without Wine: the uninstaller is written at install time.
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const { version } = require(path.join(root, "package.json"));
if (!fs.existsSync(path.join(root, "release", "win-unpacked", "CK Motors POS.exe"))) {
  console.error("release/win-unpacked is missing — run `electron-builder --win dir --x64` first.");
  process.exit(1);
}
const candidates = [process.env.MAKENSIS, "makensis", "C:\\Program Files (x86)\\NSIS\\makensis.exe", "C:\\Program Files\\NSIS\\makensis.exe"].filter(Boolean);
for (const exe of candidates) {
  try {
    execFileSync(exe, ["-V2", `-DVERSION=${version}`, path.join("build", "installer.nsi")], { cwd: root, stdio: "inherit" });
    const out = path.join(root, "release", "CK-Motors-POS-Setup.exe");
    console.log(`Installer: ${out} (${(fs.statSync(out).size / 1048576).toFixed(1)} MB)`);
    process.exit(0);
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
}
console.error("makensis was not found. Install NSIS 3 (https://nsis.sourceforge.io) or set MAKENSIS to its path.");
process.exit(1);
