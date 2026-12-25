import fs from "node:fs";
import path from "node:path";
import { app } from "electron";
import type { LibraryInfo, LibrarySettingsInfo } from "../shared/types.js";
import { getConfiguredLibraryRoot, setConfiguredLibraryRoot } from "./app-settings.js";

export interface LibraryResolveOptions {
  userDataDir?: string;
  videosHome?: string;
  verifyWrite?: boolean;
}

export interface ResolvedLibraryState {
  library: LibraryInfo;
  settings: LibrarySettingsInfo;
}

export function getDefaultLibraryRoot(videosHome?: string): string {
  const base = videosHome ?? app.getPath("videos");
  return path.join(base, "短视频采集助手");
}

export function isSameDirectoryPath(a: string, b: string): boolean {
  const resolvedA = path.resolve(a);
  const resolvedB = path.resolve(b);
  return process.platform === "win32"
    ? resolvedA.toLowerCase() === resolvedB.toLowerCase()
    : resolvedA === resolvedB;
}

export function validateWritableDirectory(dirPath: string): string {
  if (typeof dirPath !== "string" || !dirPath.trim()) {
    throw new Error("素材库路径不能为空");
  }
  const trimmed = dirPath.trim();
  if (!path.isAbsolute(trimmed)) {
    throw new Error("素材库路径必须是绝对路径");
  }

  const resolved = path.resolve(trimmed);
  const rootPrefix = path.parse(resolved).root;
  if (rootPrefix && !fs.existsSync(rootPrefix)) {
    throw new Error(`所选磁盘或根目录不存在：${rootPrefix}`);
  }

  try {
    if (fs.existsSync(resolved)) {
      if (!fs.statSync(resolved).isDirectory()) {
        throw new Error("所选路径不是文件夹，请重新选择一个文件夹");
      }
    } else {
      fs.mkdirSync(resolved, { recursive: true });
    }

    const videosDir = path.join(resolved, "videos");
    if (fs.existsSync(videosDir) && !fs.statSync(videosDir).isDirectory()) {
      throw new Error("所选文件夹内存在同名文件「videos」，请更换其他文件夹");
    }

    probeDirectoryWritable(resolved);
    fs.mkdirSync(videosDir, { recursive: true });
    probeDirectoryWritable(videosDir);
    return resolved;
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes("不是文件夹") ||
        error.message.includes("同名文件") ||
        error.message.includes("磁盘或根目录") ||
        error.message.includes("没有写入权限"))
    ) {
      throw error;
    }
    const code = (error as NodeJS.ErrnoException)?.code;
    if (code === "EACCES" || code === "EPERM" || code === "EROFS") {
      throw new Error("所选文件夹没有写入权限（可能是系统保护目录或只读磁盘），请更换其他文件夹");
    }
    throw new Error(`所选文件夹不可用：${error instanceof Error ? error.message : "无法写入"}`);
  }
}

export function resolveLibraryState(options?: LibraryResolveOptions): ResolvedLibraryState {
  const videosHome = options?.videosHome ?? app.getPath("videos");
  const defaultRoot = getDefaultLibraryRoot(videosHome);
  const configured = getConfiguredLibraryRoot(options?.userDataDir);
  const isCustomConfigured = Boolean(configured && !isSameDirectoryPath(configured, defaultRoot));

  if (isCustomConfigured && configured) {
    try {
      const activeRoot = options?.verifyWrite ? validateWritableDirectory(configured) : ensureDirectoryQuick(configured);
      const library = buildAndPrepareLibrary(activeRoot, false);
      return {
        library,
        settings: {
          activeRoot: library.root,
          videosDir: library.videos,
          defaultRoot,
          customRoot: configured,
          isCustom: true
        }
      };
    } catch (error) {
      const reason = error instanceof Error ? error.message : "路径暂不可用";
      migrateLegacyLibrary(path.join(videosHome, "抖音素材采集助手"), defaultRoot);
      const fallbackLibrary = buildAndPrepareLibrary(defaultRoot, true);
      return {
        library: fallbackLibrary,
        settings: {
          activeRoot: fallbackLibrary.root,
          videosDir: fallbackLibrary.videos,
          defaultRoot,
          customRoot: configured,
          isCustom: false,
          fallbackWarning: `已设置的自定义位置暂不可用（${configured}：${reason}），本次已自动回退到默认素材库。`
        }
      };
    }
  }

  migrateLegacyLibrary(path.join(videosHome, "抖音素材采集助手"), defaultRoot);
  const defaultLibrary = buildAndPrepareLibrary(defaultRoot, true);
  return {
    library: defaultLibrary,
    settings: {
      activeRoot: defaultLibrary.root,
      videosDir: defaultLibrary.videos,
      defaultRoot,
      customRoot: undefined,
      isCustom: false
    }
  };
}

export function ensureLibrary(options?: LibraryResolveOptions): LibraryInfo {
  return resolveLibraryState(options).library;
}

export function getLibrarySettingsInfo(options?: LibraryResolveOptions): LibrarySettingsInfo {
  return resolveLibraryState({ ...options, verifyWrite: true }).settings;
}

export function updateLibraryRoot(dirPath: string, options?: LibraryResolveOptions): LibrarySettingsInfo {
  const validated = validateWritableDirectory(dirPath);
  const defaultRoot = getDefaultLibraryRoot(options?.videosHome);
  if (isSameDirectoryPath(validated, defaultRoot)) {
    setConfiguredLibraryRoot(undefined, options?.userDataDir);
  } else {
    setConfiguredLibraryRoot(validated, options?.userDataDir);
  }
  return getLibrarySettingsInfo(options);
}

export function resetLibraryRoot(options?: LibraryResolveOptions): LibrarySettingsInfo {
  setConfiguredLibraryRoot(undefined, options?.userDataDir);
  return getLibrarySettingsInfo(options);
}

function ensureDirectoryQuick(dirPath: string): string {
  const resolved = path.resolve(dirPath);
  const rootPrefix = path.parse(resolved).root;
  if (rootPrefix && !fs.existsSync(rootPrefix)) {
    throw new Error(`所选磁盘或根目录不存在：${rootPrefix}`);
  }
  if (fs.existsSync(resolved) && !fs.statSync(resolved).isDirectory()) {
    throw new Error("所选路径不是文件夹");
  }
  fs.mkdirSync(resolved, { recursive: true });
  const videosDir = path.join(resolved, "videos");
  if (fs.existsSync(videosDir) && !fs.statSync(videosDir).isDirectory()) {
    throw new Error("存在同名文件「videos」");
  }
  fs.mkdirSync(videosDir, { recursive: true });
  fs.accessSync(videosDir, fs.constants.W_OK);
  return resolved;
}

function probeDirectoryWritable(dirPath: string): void {
  const probeName = `.sva-write-probe-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}.tmp`;
  const probePath = path.join(dirPath, probeName);
  try {
    fs.writeFileSync(probePath, "ok", "utf8");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code;
    if (code === "EACCES" || code === "EPERM" || code === "EROFS") {
      throw new Error("所选文件夹没有写入权限（可能是系统保护目录或只读磁盘），请更换其他文件夹");
    }
    throw error;
  } finally {
    try {
      if (fs.existsSync(probePath)) {
        fs.rmSync(probePath, { force: true });
      }
    } catch {
      // Ignore cleanup errors on probe file.
    }
  }
}

function buildAndPrepareLibrary(root: string, cleanupEmptyLegacySubfolders: boolean): LibraryInfo {
  const videos = path.join(root, "videos");
  const covers = path.join(root, "covers");
  const music = path.join(root, "music");

  for (const dir of [root, videos]) {
    fs.mkdirSync(dir, { recursive: true });
  }
  if (cleanupEmptyLegacySubfolders) {
    removeEmptyLegacyFolder(covers);
    removeEmptyLegacyFolder(music);
  }

  return { root, videos, covers, music };
}

function migrateLegacyLibrary(legacyRoot: string, currentRoot: string): void {
  if (fs.existsSync(currentRoot) || !fs.existsSync(legacyRoot)) {
    return;
  }
  try {
    fs.renameSync(legacyRoot, currentRoot);
  } catch {
    // Keep using the new folder if the old library is locked; no user files are deleted.
  }
}

function removeEmptyLegacyFolder(folderPath: string): void {
  try {
    if (fs.existsSync(folderPath) && fs.readdirSync(folderPath).length === 0) {
      fs.rmdirSync(folderPath);
    }
  } catch {
    // Keep folders that are in use or contain user files.
  }
}

export function safeFileBase(input: string): string {
  const compact = input.replace(/\s+/g, " ").trim().slice(0, 80) || "untitled";
  return compact.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_");
}
