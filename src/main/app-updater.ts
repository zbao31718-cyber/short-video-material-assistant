import fs from "node:fs";
import path from "node:path";
import { once } from "node:events";
import { app, BrowserWindow, net, shell } from "electron";
import type { UpdateCheckResult, UpdateDownloadEvent } from "../shared/types.js";

export const GITHUB_REPO_OWNER = "zbao31718-cyber";
export const GITHUB_REPO_NAME = "short-video-material-assistant";
export const GITHUB_RELEASES_URL = `https://github.com/${GITHUB_REPO_OWNER}/${GITHUB_REPO_NAME}/releases`;

const LATEST_RELEASE_API = `https://api.github.com/repos/${GITHUB_REPO_OWNER}/${GITHUB_REPO_NAME}/releases/latest`;
const CHECK_TIMEOUT_MS = 15_000;
const PENDING_CLEANUP_FILE = "pending-update-cleanup.json";
const ALLOWED_DOWNLOAD_HOSTS = [
  "github.com",
  "objects.githubusercontent.com",
  "release-assets.githubusercontent.com",
  "github-releases.githubusercontent.com"
];

interface GitHubReleaseAsset {
  name?: string;
  label?: string;
  size?: number;
  browser_download_url?: string;
}

interface GitHubReleaseResponse {
  tag_name?: string;
  name?: string;
  body?: string;
  html_url?: string;
  published_at?: string;
  draft?: boolean;
  prerelease?: boolean;
  assets?: GitHubReleaseAsset[];
}

interface PendingCleanupRecord {
  installerPath: string;
  targetVersion: string;
  createdAt: string;
}

export class AppUpdater {
  private activeDownloadRequest?: Electron.ClientRequest;
  private activeDownloadTempPath?: string;
  private downloadCancelled = false;
  private lastDownloadedFilePath?: string;
  private lastCleanedNotice?: string;

  constructor(private readonly getWindow: () => BrowserWindow | undefined) {}

  getCurrentVersion(): string {
    return app.getVersion();
  }

  consumeStartupNotice(): string | undefined {
    const note = this.lastCleanedNotice;
    this.lastCleanedNotice = undefined;
    return note;
  }

  cleanupPendingInstallerOnStartup(): void {
    const recordPath = getPendingCleanupPath();
    if (!fs.existsSync(recordPath)) {
      return;
    }

    let record: Partial<PendingCleanupRecord>;
    try {
      record = JSON.parse(fs.readFileSync(recordPath, "utf8")) as Partial<PendingCleanupRecord>;
    } catch {
      fs.rmSync(recordPath, { force: true });
      return;
    }

    const installerPath = typeof record.installerPath === "string" ? record.installerPath : "";
    const targetVersion = typeof record.targetVersion === "string" ? record.targetVersion : "";
    if (!installerPath || !isSafeManagedInstallerPath(installerPath)) {
      fs.rmSync(recordPath, { force: true });
      return;
    }

    if (!fs.existsSync(installerPath)) {
      fs.rmSync(recordPath, { force: true });
      return;
    }

    // Only delete automatically once the upgraded version is actually running.
    if (targetVersion && compareVersions(app.getVersion(), targetVersion) >= 0) {
      try {
        fs.rmSync(installerPath, { force: true });
        fs.rmSync(recordPath, { force: true });
        this.lastCleanedNotice = `更新已完成，已自动删除安装包：${path.basename(installerPath)}`;
      } catch {
        // Keep record to retry on next startup if the file is still temporarily locked.
      }
    }
  }

  async checkForUpdates(): Promise<UpdateCheckResult> {
    const currentVersion = normalizeVersion(app.getVersion());
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), CHECK_TIMEOUT_MS);

    try {
      const response = await fetch(LATEST_RELEASE_API, {
        method: "GET",
        headers: {
          Accept: "application/vnd.github+json",
          "User-Agent": `short-video-material-assistant/${currentVersion}`,
          "X-GitHub-Api-Version": "2022-11-28"
        },
        signal: controller.signal
      });

      if (response.status === 404) {
        return {
          currentVersion,
          latestVersion: currentVersion,
          hasUpdate: false,
          releaseUrl: GITHUB_RELEASES_URL
        };
      }
      if (response.status === 403 || response.status === 429) {
        throw new Error("GitHub 接口访问频繁，暂时被限流，请稍后重试或直接打开 GitHub 发布页查看。");
      }
      if (!response.ok) {
        throw new Error(`连接 GitHub 检查更新失败（HTTP ${response.status}）`);
      }

      const data = (await response.json()) as GitHubReleaseResponse;
      const latestVersion = normalizeVersion(data.tag_name || data.name || currentVersion);
      const hasUpdate = compareVersions(latestVersion, currentVersion) > 0;
      const asset = selectReleaseAsset(data.assets || [], process.platform);
      const releaseUrl =
        data.html_url && isAllowedGitHubUrl(data.html_url) ? data.html_url : GITHUB_RELEASES_URL;
      const downloadUrl =
        asset?.browser_download_url && isAllowedGitHubUrl(asset.browser_download_url)
          ? asset.browser_download_url
          : undefined;

      return {
        currentVersion,
        latestVersion,
        hasUpdate,
        releaseName: data.name || `v${latestVersion}`,
        releaseNotes: (data.body || "").trim(),
        publishedAt: data.published_at,
        releaseUrl,
        assetName: asset?.label || asset?.name,
        assetSize: typeof asset?.size === "number" ? asset.size : undefined,
        downloadUrl
      };
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") {
        throw new Error("连接 GitHub 检查更新超时，请检查网络或直接打开 GitHub 发布页。");
      }
      throw error instanceof Error ? error : new Error("检查更新失败，请稍后重试。");
    } finally {
      clearTimeout(timer);
    }
  }

  async downloadUpdate(downloadUrl: string, suggestedFileName?: string): Promise<string> {
    if (!isAllowedGitHubUrl(downloadUrl)) {
      throw new Error("只允许从 GitHub 官方发布地址下载更新包");
    }
    if (this.activeDownloadRequest) {
      throw new Error("当前已有更新包正在下载中");
    }

    const fileName = sanitizeInstallerFileName(suggestedFileName, downloadUrl);
    const downloadsDir = app.getPath("downloads");
    fs.mkdirSync(downloadsDir, { recursive: true });

    const finalPath = path.join(downloadsDir, fileName);
    const tempPath = `${finalPath}.downloading`;
    fs.rmSync(tempPath, { force: true });

    this.downloadCancelled = false;
    this.activeDownloadTempPath = tempPath;
    this.emitDownload({
      phase: "downloading",
      progress: 0,
      downloadedBytes: 0,
      totalBytes: 0,
      message: "正在连接 GitHub 下载更新包..."
    });

    try {
      await this.streamDownload(downloadUrl, tempPath);
      fs.rmSync(finalPath, { force: true });
      fs.renameSync(tempPath, finalPath);
      this.lastDownloadedFilePath = finalPath;

      const size = fs.statSync(finalPath).size;
      this.emitDownload({
        phase: "done",
        progress: 100,
        downloadedBytes: size,
        totalBytes: size,
        filePath: finalPath,
        message: "新版安装包下载完成"
      });
      return finalPath;
    } catch (error) {
      fs.rmSync(tempPath, { force: true });
      if (this.downloadCancelled) {
        this.emitDownload({
          phase: "cancelled",
          progress: 0,
          downloadedBytes: 0,
          totalBytes: 0,
          message: "已取消下载更新包"
        });
        throw new Error("已取消下载更新包");
      }
      const message = error instanceof Error ? error.message : "下载更新包失败";
      this.emitDownload({
        phase: "failed",
        progress: 0,
        downloadedBytes: 0,
        totalBytes: 0,
        message
      });
      throw new Error(message);
    } finally {
      this.activeDownloadRequest = undefined;
      this.activeDownloadTempPath = undefined;
    }
  }

  cancelDownload(): void {
    if (!this.activeDownloadRequest) {
      return;
    }
    this.downloadCancelled = true;
    try {
      this.activeDownloadRequest.abort();
    } catch {
      // Ignore abort errors on already-closed requests.
    }
    if (this.activeDownloadTempPath) {
      fs.rmSync(this.activeDownloadTempPath, { force: true });
    }
  }

  async openDownloadedInstaller(
    filePath: string,
    targetVersion?: string,
    autoDeleteAfterInstall = true
  ): Promise<void> {
    if (
      typeof filePath !== "string" ||
      !path.isAbsolute(filePath) ||
      (!isSafeManagedInstallerPath(filePath) && path.resolve(filePath) !== path.resolve(this.lastDownloadedFilePath || ""))
    ) {
      throw new Error("只能运行通过本软件下载的新版安装包");
    }
    if (!fs.existsSync(filePath)) {
      throw new Error("没有找到已下载的安装包，请重新下载");
    }

    const recordPath = getPendingCleanupPath();
    if (autoDeleteAfterInstall && targetVersion) {
      fs.mkdirSync(path.dirname(recordPath), { recursive: true });
      const record: PendingCleanupRecord = {
        installerPath: path.resolve(filePath),
        targetVersion: normalizeVersion(targetVersion),
        createdAt: new Date().toISOString()
      };
      fs.writeFileSync(recordPath, `${JSON.stringify(record, null, 2)}\n`, "utf8");
    } else {
      fs.rmSync(recordPath, { force: true });
    }

    const openError = await shell.openPath(filePath);
    if (openError) {
      fs.rmSync(recordPath, { force: true });
      throw new Error(`启动安装包失败：${openError}`);
    }

    // Quit current app shortly after launching installer so Windows NSIS can overwrite cleanly.
    if (process.platform === "win32") {
      setTimeout(() => {
        app.quit();
      }, 500);
    }
  }

  showDownloadedInFolder(filePath: string): void {
    if (typeof filePath !== "string" || !path.isAbsolute(filePath) || !fs.existsSync(filePath)) {
      throw new Error("未找到已下载的安装包文件");
    }
    shell.showItemInFolder(filePath);
  }

  async openReleasePage(releaseUrl?: string): Promise<void> {
    const targetUrl = releaseUrl && isAllowedGitHubUrl(releaseUrl) ? releaseUrl : GITHUB_RELEASES_URL;
    await shell.openExternal(targetUrl);
  }

  private streamDownload(url: string, tempPath: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const request = net.request({
        url,
        method: "GET",
        redirect: "manual"
      });
      this.activeDownloadRequest = request;
      request.setHeader("User-Agent", `short-video-material-assistant/${normalizeVersion(app.getVersion())}`);
      request.setHeader("Accept", "application/octet-stream");

      let fileStream: fs.WriteStream | undefined;
      let lastEmitAt = 0;

      request.on("redirect", (_statusCode, _method, redirectUrl) => {
        if (!isAllowedGitHubUrl(redirectUrl)) {
          request.abort();
          reject(new Error("更新包跳转到了不受信任的非 GitHub 地址，已停止下载"));
          return;
        }
        request.followRedirect();
      });

      request.on("response", (response) => {
        if (response.statusCode < 200 || response.statusCode >= 300) {
          reject(new Error(`下载更新包失败（HTTP ${response.statusCode}）`));
          return;
        }

        const contentLengthHeader = response.headers["content-length"];
        const totalBytes = Number(Array.isArray(contentLengthHeader) ? contentLengthHeader[0] : contentLengthHeader || 0);
        let downloadedBytes = 0;
        fileStream = fs.createWriteStream(tempPath);

        response.on("data", (chunk: Buffer) => {
          if (this.downloadCancelled) {
            return;
          }
          downloadedBytes += chunk.length;
          fileStream?.write(chunk);
          const now = Date.now();
          if (now - lastEmitAt >= 200 || (totalBytes > 0 && downloadedBytes >= totalBytes)) {
            lastEmitAt = now;
            const progress = totalBytes > 0 ? Math.min(99, Math.round((downloadedBytes / totalBytes) * 100)) : 0;
            this.emitDownload({
              phase: "downloading",
              progress,
              downloadedBytes,
              totalBytes,
              message:
                totalBytes > 0
                  ? `正在下载更新包：${formatMb(downloadedBytes)} / ${formatMb(totalBytes)} MB`
                  : `正在下载更新包：已下载 ${formatMb(downloadedBytes)} MB`
            });
          }
        });

        response.on("end", async () => {
          if (this.downloadCancelled) {
            fileStream?.destroy();
            reject(new Error("已取消下载"));
            return;
          }
          fileStream?.end();
          if (fileStream) {
            await once(fileStream, "finish");
          }
          if (downloadedBytes <= 0 || (totalBytes > 0 && downloadedBytes < totalBytes)) {
            reject(new Error("更新包下载不完整，请重试或前往 GitHub 发布页手动下载"));
            return;
          }
          resolve();
        });

        response.on("error", (error) => {
          fileStream?.destroy();
          reject(error);
        });
      });

      request.on("error", (error) => {
        fileStream?.destroy();
        reject(error);
      });

      request.end();
    });
  }

  private emitDownload(event: UpdateDownloadEvent): void {
    const win = this.getWindow();
    if (!win || win.isDestroyed() || win.webContents.isDestroyed()) {
      return;
    }
    win.webContents.send("update:downloadEvent", event);
  }
}

export function normalizeVersion(raw: string): string {
  return String(raw || "")
    .trim()
    .replace(/^v/i, "");
}

export function compareVersions(a: string, b: string): number {
  const parsedA = parseSemver(a);
  const parsedB = parseSemver(b);
  const maxLen = Math.max(parsedA.core.length, parsedB.core.length);
  for (let i = 0; i < maxLen; i += 1) {
    const partA = parsedA.core[i] || 0;
    const partB = parsedB.core[i] || 0;
    if (partA !== partB) {
      return partA > partB ? 1 : -1;
    }
  }
  if (parsedA.prerelease === parsedB.prerelease) {
    return 0;
  }
  if (!parsedA.prerelease) {
    return 1;
  }
  if (!parsedB.prerelease) {
    return -1;
  }
  return parsedA.prerelease > parsedB.prerelease ? 1 : -1;
}

export function isAllowedGitHubUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") {
      return false;
    }
    const host = parsed.hostname.toLowerCase();
    return ALLOWED_DOWNLOAD_HOSTS.some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
  } catch {
    return false;
  }
}

export function selectReleaseAsset(
  assets: GitHubReleaseAsset[],
  platform: NodeJS.Platform
): GitHubReleaseAsset | undefined {
  const valid = assets.filter((item) => item.browser_download_url && isAllowedGitHubUrl(item.browser_download_url));
  if (platform === "win32") {
    return (
      valid.find((item) => /setup\.exe$/i.test(item.name || "") || /setup\.exe$/i.test(item.label || "")) ||
      valid.find((item) => /\.exe$/i.test(item.name || "")) ||
      valid.find((item) => /\.msi$/i.test(item.name || ""))
    );
  }
  if (platform === "darwin") {
    return (
      valid.find((item) => /arm64.*\.dmg$/i.test(item.name || "")) ||
      valid.find((item) => /\.dmg$/i.test(item.name || "")) ||
      valid.find((item) => /\.zip$/i.test(item.name || ""))
    );
  }
  return valid[0];
}

export function isSafeManagedInstallerPath(filePath: string): boolean {
  if (!filePath || !path.isAbsolute(filePath)) {
    return false;
  }
  const baseName = path.basename(filePath);
  return /^(ShortVideoAssistant|短视频采集助手)-.+\.(exe|dmg|zip|msi)$/i.test(baseName);
}

function parseSemver(input: string): { core: number[]; prerelease: string } {
  const normalized = normalizeVersion(input);
  const [coreText, ...preParts] = normalized.split("-");
  const core = coreText.split(".").map((part) => {
    const num = Number.parseInt(part, 10);
    return Number.isFinite(num) ? num : 0;
  });
  return { core, prerelease: preParts.join("-") };
}

function sanitizeInstallerFileName(suggestedName: string | undefined, downloadUrl: string): string {
  const fromUrl = (() => {
    try {
      return path.basename(new URL(downloadUrl).pathname);
    } catch {
      return "";
    }
  })();
  const candidate = (suggestedName || fromUrl || "ShortVideoAssistant-Update-Setup.exe")
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_")
    .trim();
  if (/^(ShortVideoAssistant|短视频采集助手)-.+\.(exe|dmg|zip|msi)$/i.test(candidate)) {
    return candidate;
  }
  return `ShortVideoAssistant-${candidate || "Update-Setup.exe"}`;
}

function getPendingCleanupPath(): string {
  return path.join(app.getPath("userData"), PENDING_CLEANUP_FILE);
}

function formatMb(bytes: number): string {
  return (bytes / (1024 * 1024)).toFixed(1);
}
