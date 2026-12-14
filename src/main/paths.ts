import fs from "node:fs";
import path from "node:path";
import { app } from "electron";
import type { LibraryInfo } from "../shared/types.js";

export function ensureLibrary(): LibraryInfo {
  const videosHome = app.getPath("videos");
  const root = path.join(videosHome, "短视频采集助手");
  migrateLegacyLibrary(path.join(videosHome, "抖音素材采集助手"), root);
  const videos = path.join(root, "videos");
  const covers = path.join(root, "covers");
  const music = path.join(root, "music");

  for (const dir of [root, videos]) {
    fs.mkdirSync(dir, { recursive: true });
  }
  removeEmptyLegacyFolder(covers);
  removeEmptyLegacyFolder(music);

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
