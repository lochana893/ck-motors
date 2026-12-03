// Sets the Windows .exe icon and version information without Wine (electron-builder's
// rcedit step is disabled with win.signAndEditExecutable=false so the installer can be
// built on Linux/macOS). Uses the pure-JavaScript "resedit" library.
const fs = require("node:fs");
const path = require("node:path");

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== "win32") return;
  const ResEdit = await import("resedit");
  const { NtExecutable, NtExecutableResource, Resource, Data } = ResEdit;
  const info = context.packager.appInfo;
  const exePath = path.join(context.appOutDir, `${info.productFilename}.exe`);
  const exe = NtExecutable.from(fs.readFileSync(exePath), { ignoreCert: true });
  const res = NtExecutableResource.from(exe);

  const iconFile = Data.IconFile.from(fs.readFileSync(path.join(context.packager.projectDir, "build", "icon.ico")));
  const groups = Resource.IconGroupEntry.fromEntries(res.entries);
  const groupId = groups.length ? groups[0].id : 1;
  const lang = groups.length ? groups[0].lang : 1033;
  Resource.IconGroupEntry.replaceIconsForResource(res.entries, groupId, lang, iconFile.icons.map((i) => i.data));

  const [vi] = Resource.VersionInfo.fromEntries(res.entries);
  const version = info.version.split(".").map((n) => parseInt(n, 10) || 0);
  while (version.length < 4) version.push(0);
  vi.setFileVersion(...version);
  vi.setProductVersion(...version);
  const strings = {
    FileDescription: info.productName,
    ProductName: info.productName,
    CompanyName: "CK Motors",
    LegalCopyright: info.copyright,
    OriginalFilename: `${info.productFilename}.exe`,
    InternalName: info.productFilename,
    FileVersion: info.version,
    ProductVersion: info.version,
  };
  for (const lang of vi.getAllLanguagesForStringValues()) vi.setStringValues(lang, strings);
  vi.outputToResourceEntries(res.entries);
  res.outputResource(exe);
  fs.writeFileSync(exePath, Buffer.from(exe.generate()));
  console.log(`  • afterPack: icon and version info written to ${path.basename(exePath)}`);
};
