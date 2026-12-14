const fs = require("node:fs");
const path = require("node:path");
const resedit = require("resedit");

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== "win32") {
    return;
  }

  const appInfo = context.packager.appInfo;
  const exePath = path.join(context.appOutDir, `${appInfo.productFilename}.exe`);
  const iconPath = path.join(context.packager.projectDir, "build", "icon.ico");

  if (!fs.existsSync(exePath) || !fs.existsSync(iconPath)) {
    return;
  }

  const exe = resedit.NtExecutable.from(fs.readFileSync(exePath), { ignoreCert: true });
  const res = resedit.NtExecutableResource.from(exe);

  const iconFile = resedit.Data.IconFile.from(fs.readFileSync(iconPath));
  const existingGroups = resedit.Resource.IconGroupEntry.fromEntries(res.entries);
  const targetGroupId = existingGroups[0]?.id ?? 1;
  const targetGroupLang = existingGroups[0]?.lang ?? 1033;

  resedit.Resource.IconGroupEntry.replaceIconsForResource(
    res.entries,
    targetGroupId,
    targetGroupLang,
    iconFile.icons.map((item) => item.data)
  );

  const versionInfos = resedit.Resource.VersionInfo.fromEntries(res.entries);
  if (versionInfos.length > 0) {
    const versionInfo = versionInfos[0];
    const [major = 1, minor = 0, patch = 0] = String(appInfo.version || "1.0.0")
      .split(".")
      .map((part) => Number.parseInt(part, 10) || 0);
    const langs = versionInfo.getAllLanguagesForStringValues();
    const targetLang = langs[0] || { lang: 1033, codepage: 1200 };

    versionInfo.setFileVersion(major, minor, patch, 0, targetLang.lang);
    versionInfo.setProductVersion(major, minor, patch, 0, targetLang.lang);
    versionInfo.setStringValues(targetLang, {
      ProductName: appInfo.productName,
      FileDescription: appInfo.description || appInfo.productName,
      CompanyName: appInfo.companyName || appInfo.productName,
      InternalName: appInfo.productFilename,
      OriginalFilename: `${appInfo.productFilename}.exe`,
      FileVersion: appInfo.version,
      ProductVersion: appInfo.version
    });
    versionInfo.outputToResourceEntries(res.entries);
  }

  res.outputResource(exe);
  fs.writeFileSync(exePath, Buffer.from(exe.generate()));
  console.log(`  • embedded app icon & version metadata into ${path.basename(exePath)}`);
};
