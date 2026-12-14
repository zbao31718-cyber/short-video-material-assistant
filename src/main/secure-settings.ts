import fs from "node:fs";
import path from "node:path";
import { app, safeStorage } from "electron";

const CLOUD_API_KEY_FILE = "cloud-asr-key.enc";

export function hasSavedCloudApiKey(): boolean {
  try {
    return loadCloudApiKey().length > 0;
  } catch {
    return false;
  }
}

export function loadCloudApiKey(): string {
  const filePath = getCloudApiKeyPath();
  if (!fs.existsSync(filePath)) {
    return "";
  }
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error("当前系统暂时无法解密已保存的 API Key");
  }

  const encrypted = Buffer.from(fs.readFileSync(filePath, "utf8"), "base64");
  return safeStorage.decryptString(encrypted).trim();
}

export function saveCloudApiKey(apiKey: string): void {
  const normalized = apiKey.trim();
  if (!normalized) {
    throw new Error("API Key 不能为空");
  }
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error("当前系统不支持安全保存 API Key");
  }

  const filePath = getCloudApiKeyPath();
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const encrypted = safeStorage.encryptString(normalized);
  fs.writeFileSync(filePath, encrypted.toString("base64"), { encoding: "utf8", mode: 0o600 });
}

export function clearCloudApiKey(): void {
  const filePath = getCloudApiKeyPath();
  if (fs.existsSync(filePath)) {
    fs.rmSync(filePath, { force: true });
  }
}

function getCloudApiKeyPath(): string {
  return path.join(app.getPath("userData"), CLOUD_API_KEY_FILE);
}
