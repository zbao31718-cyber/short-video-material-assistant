import fs from "node:fs";
import path from "node:path";
import { app } from "electron";

const SENSEVOICE_MODEL_DIR = "sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2025-09-09";
const LEGACY_SHERPA_WIN_DIR = "sherpa-onnx-v1.13.2-win-x64-static-MT-Release-no-tts";

export function getFfmpegPath(): string {
  return resolveVendorExecutable("ffmpeg");
}

export function getYtDlpPath(): string {
  return resolveVendorExecutable("yt-dlp");
}

export function getSherpaOfflinePath(): string {
  const root = getSherpaRoot();
  const executableName = withPlatformExtension("sherpa-onnx-offline");
  const candidates = [
    path.join(root, "runtime", platformArch(), "bin", executableName),
    path.join(root, "runtime", platformFamily(), "bin", executableName),
    path.join(root, "bin", executableName),
    path.join(root, LEGACY_SHERPA_WIN_DIR, "bin", executableName)
  ];

  return resolveExistingPath(candidates, () => findFirstFile(root, [executableName], 6));
}

export function getSenseVoiceModelPath(): string {
  return resolveSenseVoiceFile("model.int8.onnx");
}

export function getSenseVoiceTokensPath(): string {
  return resolveSenseVoiceFile("tokens.txt");
}

export function getNativeToolHelp(): string {
  if (process.platform === "darwin") {
    return "请确认 Mac 版 ffmpeg、yt-dlp 和 sherpa-onnx 已放入 vendor 目录。";
  }
  return "请确认 ffmpeg.exe、yt-dlp.exe 和 sherpa-onnx 已放入 vendor 目录。";
}

function resolveVendorExecutable(name: string): string {
  const vendorRoot = getVendorRoot();
  const executableName = withPlatformExtension(name);
  const candidates = [
    path.join(vendorRoot, "bin", platformArch(), executableName),
    path.join(vendorRoot, "bin", platformFamily(), executableName),
    path.join(vendorRoot, "tools", platformArch(), executableName),
    path.join(vendorRoot, "tools", platformFamily(), executableName),
    path.join(vendorRoot, platformArch(), executableName),
    path.join(vendorRoot, platformFamily(), executableName),
    path.join(vendorRoot, executableName)
  ];

  return resolveExistingPath(candidates);
}

function resolveSenseVoiceFile(fileName: string): string {
  const root = getSherpaRoot();
  const candidates = [
    path.join(root, "models", "sense-voice", fileName),
    path.join(root, SENSEVOICE_MODEL_DIR, fileName)
  ];

  return resolveExistingPath(candidates, () => findFirstFile(root, [fileName], 4));
}

function resolveExistingPath(candidates: string[], fallback?: () => string | undefined): string {
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      makeExecutableIfNeeded(candidate);
      return candidate;
    }
  }

  const found = fallback?.();
  if (found) {
    makeExecutableIfNeeded(found);
    return found;
  }

  return candidates[0];
}

function findFirstFile(root: string, names: string[], maxDepth: number): string | undefined {
  if (!fs.existsSync(root)) {
    return undefined;
  }

  const pending: Array<{ dir: string; depth: number }> = [{ dir: root, depth: 0 }];
  while (pending.length > 0) {
    const current = pending.shift()!;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(current.dir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      const fullPath = path.join(current.dir, entry.name);
      if (entry.isFile() && names.includes(entry.name)) {
        return fullPath;
      }
      if (entry.isDirectory() && current.depth < maxDepth) {
        pending.push({ dir: fullPath, depth: current.depth + 1 });
      }
    }
  }

  return undefined;
}

function makeExecutableIfNeeded(filePath: string): void {
  if (process.platform === "win32") {
    return;
  }
  try {
    fs.chmodSync(filePath, 0o755);
  } catch {
    // The file may be read-only inside a packaged app; spawning will report a clear error if it is not executable.
  }
}

function getSherpaRoot(): string {
  return path.join(getVendorRoot(), "sherpa-onnx");
}

function getVendorRoot(): string {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, "vendor");
  }
  return path.join(app.getAppPath(), "vendor");
}

function withPlatformExtension(name: string): string {
  return process.platform === "win32" ? `${name}.exe` : name;
}

function platformArch(): string {
  return `${process.platform}-${process.arch}`;
}

function platformFamily(): string {
  if (process.platform === "darwin") {
    return "darwin-universal";
  }
  return process.platform;
}
