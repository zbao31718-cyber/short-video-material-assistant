"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");

const rootDir = path.resolve(__dirname, "..");
const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, "package.json"), "utf8"));
const electronPkg = JSON.parse(fs.readFileSync(path.join(rootDir, "node_modules", "electron", "package.json"), "utf8"));

const version = String(pkg.version || "0.0.0").trim();
const electronVersion = String(electronPkg.version || "").trim();
const unpackedDir = path.join(rootDir, "release", "win-unpacked");
const outputZipPath = path.join(rootDir, "release", `ShortVideoAssistant-${version}-Patch.zip`);

const PATCH_RELATIVE_FILES = [
  "resources/app.asar",
  "resources/mcp/server.cjs",
  "resources/mcp/skill/SKILL.md"
];

function buildPatchArchive(options = {}) {
  const sourceDir = options.sourceDir || unpackedDir;
  const targetZip = options.targetZip || outputZipPath;
  const patchVersion = options.version || version;
  const targetElectronVersion = options.electronVersion || electronVersion;
  const relFiles = options.relativeFiles || PATCH_RELATIVE_FILES;

  if (!fs.existsSync(sourceDir)) {
    throw new Error(`找不到打包目录：${sourceDir}，请先执行 electron-builder 生成 win-unpacked`);
  }

  const manifestFiles = [];
  const zipEntries = [];

  for (const relPath of relFiles) {
    const normalizedRel = relPath.replace(/\\/g, "/");
    const fullPath = path.join(sourceDir, ...normalizedRel.split("/"));
    if (!fs.existsSync(fullPath)) {
      throw new Error(`生成增量包失败，缺少关键文件：${fullPath}`);
    }
    const content = fs.readFileSync(fullPath);
    const sha256 = crypto.createHash("sha256").update(content).digest("hex");
    manifestFiles.push({
      path: normalizedRel,
      size: content.length,
      sha256
    });
    zipEntries.push({
      name: `payload/${normalizedRel}`,
      data: content
    });
  }

  const manifest = {
    formatVersion: 1,
    version: patchVersion,
    electronVersion: targetElectronVersion,
    platform: "win32",
    arch: "x64",
    builtAt: new Date().toISOString(),
    files: manifestFiles
  };

  zipEntries.unshift({
    name: "patch-manifest.json",
    data: Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, "utf8")
  });

  const zipBuffer = createZipBuffer(zipEntries);
  fs.mkdirSync(path.dirname(targetZip), { recursive: true });
  fs.writeFileSync(targetZip, zipBuffer);

  const zipSha256 = crypto.createHash("sha256").update(zipBuffer).digest("hex");
  return {
    outputPath: targetZip,
    sizeBytes: zipBuffer.length,
    sha256: zipSha256,
    manifest
  };
}

function createZipBuffer(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  const { dosTime, dosDate } = getDosDateTime(new Date());

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name.replace(/\\/g, "/"), "utf8");
    const rawData = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data);
    const crc = crc32(rawData);
    const deflated = zlib.deflateRawSync(rawData, { level: 9 });
    const useDeflate = deflated.length < rawData.length;
    const method = useDeflate ? 8 : 0;
    const compressedData = useDeflate ? deflated : rawData;

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0); // Local file header signature
    localHeader.writeUInt16LE(20, 4); // Version needed to extract (2.0)
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(crc >>> 0, 14);
    localHeader.writeUInt32LE(compressedData.length, 18);
    localHeader.writeUInt32LE(rawData.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // Extra field length

    localParts.push(localHeader, nameBuf, compressedData);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0); // Central directory file header
    centralHeader.writeUInt16LE(20, 4); // Version made by
    centralHeader.writeUInt16LE(20, 6); // Version needed
    centralHeader.writeUInt16LE(0x0800, 8); // UTF-8 flag
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(crc >>> 0, 16);
    centralHeader.writeUInt32LE(compressedData.length, 20);
    centralHeader.writeUInt32LE(rawData.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30); // Extra length
    centralHeader.writeUInt16LE(0, 32); // Comment length
    centralHeader.writeUInt16LE(0, 34); // Disk number start
    centralHeader.writeUInt16LE(0, 36); // Internal attrs
    centralHeader.writeUInt32LE(0, 38); // External attrs
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressedData.length;
  }

  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const endRecord = Buffer.alloc(22);
  endRecord.writeUInt32LE(0x06054b50, 0); // End of central directory
  endRecord.writeUInt16LE(0, 4);
  endRecord.writeUInt16LE(0, 6);
  endRecord.writeUInt16LE(entries.length, 8);
  endRecord.writeUInt16LE(entries.length, 10);
  endRecord.writeUInt32LE(centralSize, 12);
  endRecord.writeUInt32LE(offset, 16);
  endRecord.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, ...centralParts, endRecord]);
}

function getDosDateTime(date) {
  const year = Math.max(1980, date.getFullYear());
  const dosTime = ((date.getHours() & 0x1f) << 11) | ((date.getMinutes() & 0x3f) << 5) | ((date.getSeconds() >> 1) & 0x1f);
  const dosDate = (((year - 1980) & 0x7f) << 9) | (((date.getMonth() + 1) & 0x0f) << 5) | (date.getDate() & 0x1f);
  return { dosTime, dosDate };
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

if (require.main === module) {
  const result = buildPatchArchive();
  const sizeMb = (result.sizeBytes / (1024 * 1024)).toFixed(2);
  console.log(
    `  • built incremental patch ${path.basename(result.outputPath)} (${sizeMb} MB, electron=${result.manifest.electronVersion}, sha256=${result.sha256.slice(0, 12)}...)`
  );
}

module.exports = { buildPatchArchive, createZipBuffer, crc32 };
