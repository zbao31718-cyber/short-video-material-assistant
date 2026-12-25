import fs from "node:fs";
import path from "node:path";
import { app } from "electron";

const APP_SETTINGS_FILE = "app-settings.json";

export interface AppSettings {
  libraryRoot?: string;
}

export function getAppSettingsPath(userDataDir?: string): string {
  const baseDir = userDataDir ?? app.getPath("userData");
  return path.join(baseDir, APP_SETTINGS_FILE);
}

export function loadAppSettings(userDataDir?: string): AppSettings {
  const filePath = getAppSettingsPath(userDataDir);
  if (!fs.existsSync(filePath)) {
    return {};
  }
  try {
    const raw = fs.readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    const record = parsed as Record<string, unknown>;
    const libraryRoot = normalizeOptionalAbsolutePath(record.libraryRoot);
    return libraryRoot ? { libraryRoot } : {};
  } catch {
    return {};
  }
}

export function saveAppSettings(patch: Partial<AppSettings>, userDataDir?: string): AppSettings {
  const current = loadAppSettings(userDataDir);
  const next: AppSettings = { ...current };

  if ("libraryRoot" in patch) {
    const normalized = normalizeOptionalAbsolutePath(patch.libraryRoot);
    if (normalized) {
      next.libraryRoot = normalized;
    } else {
      delete next.libraryRoot;
    }
  }

  const filePath = getAppSettingsPath(userDataDir);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(next, null, 2)}\n`, "utf8");
  return next;
}

export function getConfiguredLibraryRoot(userDataDir?: string): string | undefined {
  return loadAppSettings(userDataDir).libraryRoot;
}

export function setConfiguredLibraryRoot(dirPath: string | undefined, userDataDir?: string): AppSettings {
  return saveAppSettings({ libraryRoot: dirPath }, userDataDir);
}

function normalizeOptionalAbsolutePath(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  if (!trimmed || !path.isAbsolute(trimmed)) {
    return undefined;
  }
  return path.resolve(trimmed);
}
