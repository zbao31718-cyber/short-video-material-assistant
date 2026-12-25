import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { spawn } from "node:child_process";
import { app, BrowserWindow, net, session, shell } from "electron";
import type {
  UpdateCheckResult,
  UpdateDownloadChannel,
  UpdateDownloadEvent,
  UpdateDownloadRequest,
  UpdatePackageKind
} from "../shared/types.js";
import { getUpdateDownloadChannel, setUpdateDownloadChannel } from "./app-settings.js";

export const GITHUB_REPO_OWNER = "zbao31718-cyber";
export const GITHUB_REPO_NAME = "short-video-material-assistant";
export const GITHUB_RELEASES_URL = `https://github.com/${GITHUB_REPO_OWNER}/${GITHUB_REPO_NAME}/releases`;

const LATEST_RELEASE_API = `https://api.github.com/repos/${GITHUB_REPO_OWNER}/${GITHUB_REPO_NAME}/releases/latest`;
const CHECK_TIMEOUT_MS = 15_000;
const REQUEST_IDLE_TIMEOUT_MS = 30_000;
const CHUNK_CONCURRENCY = 4;
const MIN_MULTITHREAD_BYTES = 1024 * 1024;
const MAX_CHUNK_RETRIES = 2;
const PENDING_CLEANUP_FILE = "pending-update-cleanup.json";
const PATCH_ERROR_LOG_FILE = "last-patch-error.txt";

const ALLOWED_DOWNLOAD_HOSTS = [
  "github.com",
  "objects.githubusercontent.com",
  "release-assets.githubusercontent.com",
  "github-releases.githubusercontent.com"
];

export interface DomesticMirrorConfig {
  id: string;
  label: string;
  prefix: string;
  host: string;
}

export const DOMESTIC_MIRRORS: DomesticMirrorConfig[] = [
  { id: "gh-proxy", label: "国内加速通道 1", prefix: "https://gh-proxy.com/", host: "gh-proxy.com" },
  { id: "ghproxy-net", label: "国内加速通道 2", prefix: "https://ghproxy.net/", host: "ghproxy.net" }
];

interface GitHubReleaseAsset {
  name?: string;
  label?: string;
  size?: number;
  digest?: string;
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
  kind?: UpdatePackageKind;
  autoDelete?: boolean;
}

export interface PatchManifestFile {
  path: string;
  size: number;
  sha256: string;
}

export interface PatchManifest {
  formatVersion: number;
  version: string;
  electronVersion: string;
  platform: string;
  arch: string;
  builtAt?: string;
  files: PatchManifestFile[];
}

export interface DownloadCandidate {
  url: string;
  label: string;
  isMirror: boolean;
  mirrorHost?: string;
  useDirectProxy: boolean;
}

export interface HttpStreamResponse {
  statusCode: number;
  headers: Record<string, string | string[] | undefined>;
  finalUrl: string;
  onData: (cb: (chunk: Buffer) => void) => void;
  onEnd: (cb: () => void) => void;
  onError: (cb: (err: Error) => void) => void;
  pause: () => void;
  resume: () => void;
  destroy: () => void;
}

export type UpdateHttpTransport = (options: {
  url: string;
  headers: Record<string, string>;
  signal: AbortSignal;
  useDirectProxy: boolean;
  isAllowedRedirect: (redirectUrl: string) => boolean;
}) => Promise<HttpStreamResponse>;

export class DownloadCancelledError extends Error {
  constructor(message = "已取消下载更新包") {
    super(message);
    this.name = "DownloadCancelledError";
  }
}

export class AppUpdater {
  private activeAbortController?: AbortController;
  private activeDownloadKind?: UpdatePackageKind;
  private downloadCancelled = false;
  private lastDownloadedFilePath?: string;
  private lastDownloadedKind?: UpdatePackageKind;
  private lastCleanedNotice?: string;
  private directSessionPromise?: Promise<Electron.Session>;

  constructor(
    private readonly getWindow: () => BrowserWindow | undefined,
    private readonly customTransport?: UpdateHttpTransport
  ) {}

  getCurrentVersion(): string {
    return app.getVersion();
  }

  getDownloadChannel(): UpdateDownloadChannel {
    return getUpdateDownloadChannel();
  }

  setDownloadChannel(channel: UpdateDownloadChannel): UpdateDownloadChannel {
    return setUpdateDownloadChannel(channel);
  }

  consumeStartupNotice(): string | undefined {
    const note = this.lastCleanedNotice;
    this.lastCleanedNotice = undefined;
    return note;
  }

  cleanupPendingInstallerOnStartup(): void {
    const errorLogPath = path.join(app.getPath("userData"), PATCH_ERROR_LOG_FILE);
    if (fs.existsSync(errorLogPath)) {
      try {
        const msg = fs.readFileSync(errorLogPath, "utf8").trim();
        fs.rmSync(errorLogPath, { force: true });
        if (msg) {
          this.lastCleanedNotice = `上次增量更新未能完成，已自动恢复原版本：${msg.slice(0, 120)}`;
        }
      } catch {
        // Ignore error log read failures.
      }
    }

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
    const autoDelete = record.autoDelete !== false;
    if (!installerPath || !isSafeManagedInstallerPath(installerPath)) {
      fs.rmSync(recordPath, { force: true });
      return;
    }

    if (targetVersion && compareVersions(app.getVersion(), targetVersion) >= 0) {
      if (autoDelete && fs.existsSync(installerPath)) {
        try {
          fs.rmSync(installerPath, { force: true });
          fs.rmSync(recordPath, { force: true });
          this.lastCleanedNotice = `已更新至 v${app.getVersion()}，并自动删除更新包：${path.basename(installerPath)}`;
        } catch {
          // Retry on next startup if still locked.
        }
      } else {
        fs.rmSync(recordPath, { force: true });
        if (record.kind === "patch") {
          this.lastCleanedNotice = `增量更新已完成，当前版本：v${app.getVersion()}`;
        }
      }
    } else if (!fs.existsSync(installerPath)) {
      fs.rmSync(recordPath, { force: true });
    }
  }

  async checkForUpdates(): Promise<UpdateCheckResult> {
    const currentVersion = normalizeVersion(app.getVersion());
    const downloadChannel = getUpdateDownloadChannel();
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
          releaseUrl: GITHUB_RELEASES_URL,
          downloadChannel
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
      const assets = data.assets || [];
      const fullAsset = selectReleaseAsset(assets, process.platform);
      const patchAsset = selectPatchAsset(assets, process.platform);
      const releaseUrl =
        data.html_url && isAllowedGitHubUrl(data.html_url) ? data.html_url : GITHUB_RELEASES_URL;
      const downloadUrl =
        fullAsset?.browser_download_url && isAllowedGitHubUrl(fullAsset.browser_download_url)
          ? fullAsset.browser_download_url
          : undefined;
      const patchDownloadUrl =
        patchAsset?.browser_download_url && isAllowedGitHubUrl(patchAsset.browser_download_url)
          ? patchAsset.browser_download_url
          : undefined;
      const patchEligible = Boolean(patchDownloadUrl && isIncrementalPatchSupportedOnCurrentApp());

      return {
        currentVersion,
        latestVersion,
        hasUpdate,
        releaseName: data.name || `v${latestVersion}`,
        releaseNotes: (data.body || "").trim(),
        publishedAt: data.published_at,
        releaseUrl,
        assetName: fullAsset?.label || fullAsset?.name,
        assetSize: typeof fullAsset?.size === "number" ? fullAsset.size : undefined,
        downloadUrl,
        assetSha256: parseSha256Digest(fullAsset?.digest),
        patchAssetName: patchAsset?.label || patchAsset?.name,
        patchAssetSize: typeof patchAsset?.size === "number" ? patchAsset.size : undefined,
        patchDownloadUrl: patchEligible ? patchDownloadUrl : undefined,
        patchSha256: patchEligible ? parseSha256Digest(patchAsset?.digest) : undefined,
        recommendedKind: patchEligible ? "patch" : downloadUrl ? "full" : undefined,
        downloadChannel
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

  async downloadUpdate(request: UpdateDownloadRequest): Promise<string> {
    const downloadUrl = typeof request?.downloadUrl === "string" ? request.downloadUrl.trim() : "";
    if (!isAllowedGitHubUrl(downloadUrl)) {
      throw new Error("只允许从 GitHub 官方发布地址下载更新包");
    }
    if (this.activeAbortController) {
      throw new Error("当前已有更新包正在下载中");
    }

    const packageKind: UpdatePackageKind =
      request.packageKind === "patch" || /patch\.zip$/i.test(request.suggestedFileName || downloadUrl)
        ? "patch"
        : "full";
    const channel: UpdateDownloadChannel = request.channel ?? getUpdateDownloadChannel();
    const expectedSha256 = parseSha256Digest(request.expectedSha256);
    const fileName = sanitizeInstallerFileName(request.suggestedFileName, downloadUrl);
    const downloadsDir = app.getPath("downloads");
    fs.mkdirSync(downloadsDir, { recursive: true });

    const finalPath = path.join(downloadsDir, fileName);
    const tempPath = `${finalPath}.downloading`;
    safeRemoveFile(tempPath);

    const controller = new AbortController();
    this.activeAbortController = controller;
    this.activeDownloadKind = packageKind;
    this.downloadCancelled = false;

    const candidates = buildDownloadCandidates(downloadUrl, channel, expectedSha256);
    const kindLabel = packageKind === "patch" ? "增量更新包" : "完整安装包";

    this.emitDownload({
      phase: "downloading",
      progress: 0,
      downloadedBytes: 0,
      totalBytes: 0,
      channelLabel: candidates[0]?.label,
      packageKind,
      message: `正在连接${candidates[0]?.label || "服务器"}下载${kindLabel}...`
    });

    try {
      let lastError: Error | undefined;
      let succeededCandidate: DownloadCandidate | undefined;

      for (let index = 0; index < candidates.length; index += 1) {
        if (controller.signal.aborted || this.downloadCancelled) {
          throw new DownloadCancelledError();
        }
        const candidate = candidates[index];
        safeRemoveFile(tempPath);

        if (index > 0) {
          this.emitDownload({
            phase: "downloading",
            progress: 0,
            downloadedBytes: 0,
            totalBytes: 0,
            channelLabel: candidate.label,
            packageKind,
            message: `上一通道不可用，正在自动切换到${candidate.label}...`
          });
        }

        try {
          await this.downloadFromCandidate(candidate, tempPath, packageKind, controller.signal);

          if (controller.signal.aborted || this.downloadCancelled) {
            throw new DownloadCancelledError();
          }

          if (expectedSha256) {
            this.emitDownload({
              phase: "verifying",
              progress: 99,
              downloadedBytes: fs.statSync(tempPath).size,
              totalBytes: fs.statSync(tempPath).size,
              channelLabel: candidate.label,
              packageKind,
              message: "正在校验更新包完整性（SHA-256）..."
            });
            const actualSha256 = await computeFileSha256(tempPath);
            if (actualSha256 !== expectedSha256) {
              safeRemoveFile(tempPath);
              throw new Error("更新包 SHA-256 完整性校验未通过，文件可能已损坏或被篡改");
            }
          }

          succeededCandidate = candidate;
          break;
        } catch (error) {
          safeRemoveFile(tempPath);
          if (isCancelledError(error) || controller.signal.aborted || this.downloadCancelled) {
            throw new DownloadCancelledError();
          }
          lastError = error instanceof Error ? error : new Error("下载更新包失败");
        }
      }

      if (!succeededCandidate) {
        throw lastError || new Error("所有下载通道均失败，请检查网络或前往 GitHub 发布页手动下载");
      }

      if (controller.signal.aborted || this.downloadCancelled) {
        safeRemoveFile(tempPath);
        throw new DownloadCancelledError();
      }

      safeRemoveFile(finalPath);
      fs.renameSync(tempPath, finalPath);
      this.lastDownloadedFilePath = finalPath;
      this.lastDownloadedKind = packageKind;

      const size = fs.statSync(finalPath).size;
      this.emitDownload({
        phase: "done",
        progress: 100,
        downloadedBytes: size,
        totalBytes: size,
        channelLabel: succeededCandidate.label,
        packageKind,
        filePath: finalPath,
        message: `${kindLabel}下载并校验完成（${formatMb(size)} MB）`
      });
      return finalPath;
    } catch (error) {
      safeRemoveFile(tempPath);
      if (isCancelledError(error) || this.downloadCancelled) {
        this.emitDownload({
          phase: "cancelled",
          progress: 0,
          downloadedBytes: 0,
          totalBytes: 0,
          packageKind,
          message: "已取消下载更新包"
        });
        throw new DownloadCancelledError();
      }
      const message = error instanceof Error ? error.message : "下载更新包失败";
      this.emitDownload({
        phase: "failed",
        progress: 0,
        downloadedBytes: 0,
        totalBytes: 0,
        packageKind,
        message
      });
      throw new Error(message);
    } finally {
      if (this.activeAbortController === controller) {
        this.activeAbortController = undefined;
      }
      this.activeDownloadKind = undefined;
    }
  }

  cancelDownload(): void {
    const controller = this.activeAbortController;
    if (!controller) {
      return;
    }
    this.downloadCancelled = true;
    this.activeAbortController = undefined;
    try {
      controller.abort();
    } catch {
      // Ignore abort errors.
    }
    this.emitDownload({
      phase: "cancelled",
      progress: 0,
      downloadedBytes: 0,
      totalBytes: 0,
      packageKind: this.activeDownloadKind,
      message: "已取消下载更新包"
    });
  }

  async openDownloadedInstaller(
    filePath: string,
    targetVersion?: string,
    autoDeleteAfterInstall = true,
    packageKind?: UpdatePackageKind
  ): Promise<void> {
    if (
      typeof filePath !== "string" ||
      !path.isAbsolute(filePath) ||
      (!isSafeManagedInstallerPath(filePath) && path.resolve(filePath) !== path.resolve(this.lastDownloadedFilePath || ""))
    ) {
      throw new Error("只能运行通过本软件下载的新版更新包");
    }
    if (!fs.existsSync(filePath)) {
      throw new Error("没有找到已下载的更新包，请重新下载");
    }

    const effectiveKind: UpdatePackageKind =
      packageKind ?? (this.lastDownloadedKind || (/patch\.zip$/i.test(filePath) ? "patch" : "full"));

    if (effectiveKind === "patch") {
      await this.launchIncrementalPatchApply(filePath, targetVersion, autoDeleteAfterInstall);
      return;
    }

    const recordPath = getPendingCleanupPath();
    if (autoDeleteAfterInstall && targetVersion) {
      fs.mkdirSync(path.dirname(recordPath), { recursive: true });
      const record: PendingCleanupRecord = {
        installerPath: path.resolve(filePath),
        targetVersion: normalizeVersion(targetVersion),
        createdAt: new Date().toISOString(),
        kind: "full",
        autoDelete: true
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

    if (process.platform === "win32") {
      setTimeout(() => {
        app.quit();
      }, 500);
    }
  }

  showDownloadedInFolder(filePath: string): void {
    if (typeof filePath !== "string" || !path.isAbsolute(filePath) || !fs.existsSync(filePath)) {
      throw new Error("未找到已下载的更新包文件");
    }
    shell.showItemInFolder(filePath);
  }

  async openReleasePage(releaseUrl?: string): Promise<void> {
    const targetUrl = releaseUrl && isAllowedGitHubUrl(releaseUrl) ? releaseUrl : GITHUB_RELEASES_URL;
    await shell.openExternal(targetUrl);
  }

  private async launchIncrementalPatchApply(
    zipPath: string,
    targetVersion: string | undefined,
    autoDeleteAfterInstall: boolean
  ): Promise<void> {
    if (process.platform !== "win32") {
      throw new Error("当前平台暂不支持增量更新，请改用完整安装包");
    }
    if (!app.isPackaged) {
      throw new Error("开发运行模式不支持增量热更新，请在打包后的正式版/免安装版中使用");
    }

    const installDir = path.dirname(process.execPath);
    const { stageDir, manifest } = validateAndStageIncrementalPatch(zipPath, {
      electronVersion: process.versions.electron,
      platform: process.platform,
      arch: process.arch
    });

    const resolvedVersion = normalizeVersion(targetVersion || manifest.version);
    const needsElevation = !isDirectoryWritable(path.join(installDir, "resources"));
    const errorLogPath = path.join(app.getPath("userData"), PATCH_ERROR_LOG_FILE);
    const scriptPath = path.join(os.tmpdir(), `sva-apply-patch-${Date.now()}-${process.pid}.ps1`);
    const scriptContent = buildWindowsPatchScript({
      oldPid: process.pid,
      stageDir,
      installDir,
      exePath: process.execPath,
      relativeFiles: manifest.files.map((item) => item.path),
      errorLogPath,
      scriptPath
    });

    // UTF-8 BOM is required for Windows PowerShell 5.1 to correctly parse Chinese paths.
    fs.writeFileSync(scriptPath, `\uFEFF${scriptContent}`, "utf8");

    const recordPath = getPendingCleanupPath();
    fs.mkdirSync(path.dirname(recordPath), { recursive: true });
    const record: PendingCleanupRecord = {
      installerPath: path.resolve(zipPath),
      targetVersion: resolvedVersion,
      createdAt: new Date().toISOString(),
      kind: "patch",
      autoDelete: autoDeleteAfterInstall
    };
    fs.writeFileSync(recordPath, `${JSON.stringify(record, null, 2)}\n`, "utf8");

    try {
      await spawnWindowsPatchHelper(scriptPath, needsElevation);
    } catch (error) {
      fs.rmSync(recordPath, { force: true });
      fs.rmSync(stageDir, { recursive: true, force: true });
      fs.rmSync(scriptPath, { force: true });
      throw error;
    }

    setTimeout(() => {
      app.quit();
    }, 300);
  }

  private async downloadFromCandidate(
    candidate: DownloadCandidate,
    tempPath: string,
    packageKind: UpdatePackageKind,
    signal: AbortSignal
  ): Promise<void> {
    const transport = this.customTransport ?? ((opts) => this.electronTransport(opts));
    const isAllowedRedirect = (redirectUrl: string) => isAllowedCandidateRedirect(redirectUrl, candidate);
    const userAgent = `short-video-material-assistant/${normalizeVersion(app.getVersion())}`;

    const probe = await probeRangeSupport(transport, candidate, userAgent, isAllowedRedirect, signal);
    const kindLabel = packageKind === "patch" ? "增量更新包" : "完整安装包";
    const speedTracker = new SpeedTracker();
    let lastEmitAt = 0;

    const reportProgress = (downloadedBytes: number, totalBytes: number, threads: number, force = false) => {
      if (signal.aborted || this.downloadCancelled) {
        return;
      }
      const now = Date.now();
      speedTracker.record(downloadedBytes, now);
      if (!force && now - lastEmitAt < 200 && !(totalBytes > 0 && downloadedBytes >= totalBytes)) {
        return;
      }
      lastEmitAt = now;
      const speedBytesPerSec = speedTracker.getSpeed(now);
      const etaSeconds =
        totalBytes > downloadedBytes && speedBytesPerSec > 0
          ? Math.max(1, Math.ceil((totalBytes - downloadedBytes) / speedBytesPerSec))
          : undefined;
      const progress = totalBytes > 0 ? Math.min(98, Math.round((downloadedBytes / totalBytes) * 98)) : 0;
      const threadHint = threads > 1 ? `（${threads} 线程）` : "";
      this.emitDownload({
        phase: "downloading",
        progress,
        downloadedBytes,
        totalBytes,
        speedBytesPerSec,
        etaSeconds,
        threads,
        channelLabel: candidate.label,
        packageKind,
        message:
          totalBytes > 0
            ? `正在下载${kindLabel}${threadHint}：${formatMb(downloadedBytes)} / ${formatMb(totalBytes)} MB`
            : `正在下载${kindLabel}：已下载 ${formatMb(downloadedBytes)} MB`
      });
    };

    if (probe.supportsRange && probe.totalBytes >= MIN_MULTITHREAD_BYTES) {
      const threads = Math.min(CHUNK_CONCURRENCY, Math.max(2, Math.ceil(probe.totalBytes / (512 * 1024))));
      try {
        await downloadWithRangeChunks({
          transport,
          url: probe.finalUrl || candidate.url,
          totalBytes: probe.totalBytes,
          threads,
          tempPath,
          userAgent,
          useDirectProxy: candidate.useDirectProxy,
          isAllowedRedirect,
          signal,
          onProgress: (downloaded) => reportProgress(downloaded, probe.totalBytes, threads)
        });
        reportProgress(probe.totalBytes, probe.totalBytes, threads, true);
        return;
      } catch (error) {
        if (isCancelledError(error) || signal.aborted) {
          throw new DownloadCancelledError();
        }
        // If multi-thread chunking fails (e.g., mirror rate-limits parallel Range), fall back to single stream.
        safeRemoveFile(tempPath);
      }
    }

    await downloadSingleStream({
      transport,
      url: probe.finalUrl || candidate.url,
      tempPath,
      userAgent,
      useDirectProxy: candidate.useDirectProxy,
      isAllowedRedirect,
      signal,
      onProgress: (downloaded, total) => reportProgress(downloaded, total || probe.totalBytes, 1)
    });
  }

  private async getDirectSession(): Promise<Electron.Session> {
    if (!this.directSessionPromise) {
      this.directSessionPromise = (async () => {
        const directSession = session.fromPartition("sva-update-direct", { cache: false });
        await directSession.setProxy({ mode: "direct" });
        return directSession;
      })();
    }
    return this.directSessionPromise;
  }

  private async electronTransport(options: {
    url: string;
    headers: Record<string, string>;
    signal: AbortSignal;
    useDirectProxy: boolean;
    isAllowedRedirect: (redirectUrl: string) => boolean;
  }): Promise<HttpStreamResponse> {
    if (options.signal.aborted) {
      throw new DownloadCancelledError();
    }
    const targetSession = options.useDirectProxy ? await this.getDirectSession() : session.defaultSession;
    if (options.signal.aborted) {
      throw new DownloadCancelledError();
    }

    return new Promise<HttpStreamResponse>((resolve, reject) => {
      let settled = false;
      let currentUrl = options.url;
      let redirectCount = 0;

      const request = net.request({
        url: options.url,
        method: "GET",
        redirect: "manual",
        session: targetSession
      });

      for (const [key, value] of Object.entries(options.headers)) {
        request.setHeader(key, value);
      }

      const connectTimer = setTimeout(() => {
        cleanupConnect();
        try {
          request.abort();
        } catch {
          // Ignore.
        }
        if (!settled) {
          settled = true;
          reject(new Error("连接下载服务器超时"));
        }
      }, REQUEST_IDLE_TIMEOUT_MS);

      const onAbortBeforeResponse = () => {
        cleanupConnect();
        try {
          request.abort();
        } catch {
          // Ignore.
        }
        if (!settled) {
          settled = true;
          reject(new DownloadCancelledError());
        }
      };

      const cleanupConnect = () => {
        clearTimeout(connectTimer);
        options.signal.removeEventListener("abort", onAbortBeforeResponse);
      };

      options.signal.addEventListener("abort", onAbortBeforeResponse, { once: true });

      request.on("redirect", (_statusCode, _method, redirectUrl) => {
        redirectCount += 1;
        if (redirectCount > 8) {
          cleanupConnect();
          request.abort();
          if (!settled) {
            settled = true;
            reject(new Error("下载重定向次数过多"));
          }
          return;
        }
        if (!options.isAllowedRedirect(redirectUrl)) {
          cleanupConnect();
          request.abort();
          if (!settled) {
            settled = true;
            reject(new Error("更新包跳转到了不受信任的地址，已停止下载"));
          }
          return;
        }
        currentUrl = redirectUrl;
        request.followRedirect();
      });

      request.on("response", (response) => {
        cleanupConnect();
        if (settled) {
          try {
            request.abort();
          } catch {
            // Ignore.
          }
          return;
        }
        settled = true;

        const dataListeners: Array<(chunk: Buffer) => void> = [];
        const endListeners: Array<() => void> = [];
        const errorListeners: Array<(err: Error) => void> = [];
        const earlyChunks: Buffer[] = [];
        let ended = false;
        let errored = false;
        let lastErr: Error | undefined;

        let idleTimer: ReturnType<typeof setTimeout> | undefined;
        const resetIdleTimer = () => {
          if (idleTimer) {
            clearTimeout(idleTimer);
          }
          idleTimer = setTimeout(() => {
            fireError(new Error("下载连接长时间无响应（超时）"));
            destroy();
          }, REQUEST_IDLE_TIMEOUT_MS);
        };
        const clearIdleTimer = () => {
          if (idleTimer) {
            clearTimeout(idleTimer);
            idleTimer = undefined;
          }
        };

        const fireError = (err: Error) => {
          if (ended || errored) {
            return;
          }
          errored = true;
          lastErr = err;
          clearIdleTimer();
          options.signal.removeEventListener("abort", onAbortDuringStream);
          for (const cb of errorListeners) {
            cb(err);
          }
        };

        const destroy = () => {
          clearIdleTimer();
          options.signal.removeEventListener("abort", onAbortDuringStream);
          try {
            request.abort();
          } catch {
            // Ignore.
          }
        };

        const onAbortDuringStream = () => {
          fireError(new DownloadCancelledError());
          destroy();
        };
        options.signal.addEventListener("abort", onAbortDuringStream, { once: true });

        resetIdleTimer();

        response.on("data", (chunk: Buffer) => {
          if (ended || errored) {
            return;
          }
          resetIdleTimer();
          if (dataListeners.length === 0) {
            earlyChunks.push(chunk);
            return;
          }
          for (const cb of dataListeners) {
            cb(chunk);
          }
        });

        response.on("end", () => {
          if (ended || errored) {
            return;
          }
          ended = true;
          clearIdleTimer();
          options.signal.removeEventListener("abort", onAbortDuringStream);
          for (const cb of endListeners) {
            cb();
          }
        });

        response.on("error", (err) => {
          fireError(err instanceof Error ? err : new Error(String(err)));
        });

        response.on("aborted", () => {
          fireError(options.signal.aborted ? new DownloadCancelledError() : new Error("下载连接被意外中断"));
        });

        request.on("error", (err) => {
          fireError(options.signal.aborted ? new DownloadCancelledError() : err instanceof Error ? err : new Error(String(err)));
        });

        request.on("close", () => {
          if (!ended && !errored) {
            fireError(options.signal.aborted ? new DownloadCancelledError() : new Error("下载连接提前关闭"));
          }
        });

        resolve({
          statusCode: response.statusCode,
          headers: response.headers,
          finalUrl: currentUrl,
          onData: (cb) => {
            dataListeners.push(cb);
            if (earlyChunks.length > 0) {
              const queued = earlyChunks.splice(0, earlyChunks.length);
              for (const chunk of queued) {
                cb(chunk);
              }
            }
          },
          onEnd: (cb) => {
            endListeners.push(cb);
            if (ended) {
              queueMicrotask(() => cb());
            }
          },
          onError: (cb) => {
            errorListeners.push(cb);
            if (errored && lastErr) {
              const errToSend = lastErr;
              queueMicrotask(() => cb(errToSend));
            }
          },
          pause: () => {
            const stream = response as unknown as { pause?: () => void };
            if (typeof stream.pause === "function") {
              stream.pause();
            }
          },
          resume: () => {
            const stream = response as unknown as { resume?: () => void };
            if (typeof stream.resume === "function") {
              stream.resume();
            }
          },
          destroy
        });
      });

      request.on("error", (error) => {
        cleanupConnect();
        if (!settled) {
          settled = true;
          reject(options.signal.aborted ? new DownloadCancelledError() : error);
        }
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

export class SpeedTracker {
  private readonly samples: Array<{ time: number; bytes: number }> = [];
  private readonly windowMs: number;

  constructor(windowMs = 2_500) {
    this.windowMs = windowMs;
  }

  record(bytes: number, now = Date.now()): void {
    this.samples.push({ time: now, bytes });
    const cutoff = now - this.windowMs;
    while (this.samples.length > 2 && this.samples[0].time < cutoff) {
      this.samples.shift();
    }
  }

  getSpeed(now = Date.now()): number {
    if (this.samples.length < 2) {
      return 0;
    }
    const oldest = this.samples[0];
    const newest = this.samples[this.samples.length - 1];
    const dtMs = Math.max(now - oldest.time, newest.time - oldest.time);
    if (dtMs < 150) {
      return 0;
    }
    const deltaBytes = newest.bytes - oldest.bytes;
    if (deltaBytes <= 0) {
      return 0;
    }
    return Math.round((deltaBytes * 1000) / dtMs);
  }
}

export function buildDownloadCandidates(
  officialUrl: string,
  channel: UpdateDownloadChannel,
  expectedSha256?: string
): DownloadCandidate[] {
  const candidates: DownloadCandidate[] = [];
  // Security guardrail: only use third-party mirrors when official SHA-256 digest is available for verification.
  if (channel === "mirror" && expectedSha256) {
    for (const mirror of DOMESTIC_MIRRORS) {
      candidates.push({
        url: `${mirror.prefix}${officialUrl}`,
        label: mirror.label,
        isMirror: true,
        mirrorHost: mirror.host,
        useDirectProxy: true
      });
    }
  }
  candidates.push({
    url: officialUrl,
    label: "GitHub 官方直连",
    isMirror: false,
    useDirectProxy: false
  });
  return candidates;
}

export function isAllowedCandidateRedirect(redirectUrl: string, candidate: DownloadCandidate): boolean {
  if (isAllowedGitHubUrl(redirectUrl)) {
    return true;
  }
  if (!candidate.isMirror || !candidate.mirrorHost) {
    return false;
  }
  try {
    const parsed = new URL(redirectUrl);
    if (parsed.protocol !== "https:") {
      return false;
    }
    const host = parsed.hostname.toLowerCase();
    return host === candidate.mirrorHost || host.endsWith(`.${candidate.mirrorHost}`);
  } catch {
    return false;
  }
}

async function probeRangeSupport(
  transport: UpdateHttpTransport,
  candidate: DownloadCandidate,
  userAgent: string,
  isAllowedRedirect: (redirectUrl: string) => boolean,
  signal: AbortSignal
): Promise<{ supportsRange: boolean; totalBytes: number; finalUrl: string }> {
  const response = await transport({
    url: candidate.url,
    headers: {
      "User-Agent": userAgent,
      Accept: "application/octet-stream",
      Range: "bytes=0-0"
    },
    signal,
    useDirectProxy: candidate.useDirectProxy,
    isAllowedRedirect
  });

  try {
    if (response.statusCode === 206) {
      const contentRange = readHeaderSingle(response.headers, "content-range");
      const match = contentRange.match(/bytes\s+\d+-\d+\/(\d+)/i);
      const totalBytes = match ? Number(match[1]) : 0;
      return {
        supportsRange: totalBytes > 0,
        totalBytes,
        finalUrl: response.finalUrl || candidate.url
      };
    }
    if (response.statusCode >= 200 && response.statusCode < 300) {
      const totalBytes = Number(readHeaderSingle(response.headers, "content-length") || 0);
      return {
        supportsRange: false,
        totalBytes,
        finalUrl: response.finalUrl || candidate.url
      };
    }
    throw new Error(`下载更新包失败（HTTP ${response.statusCode}）`);
  } finally {
    response.destroy();
  }
}

export async function downloadWithRangeChunks(options: {
  transport: UpdateHttpTransport;
  url: string;
  totalBytes: number;
  threads: number;
  tempPath: string;
  userAgent: string;
  useDirectProxy: boolean;
  isAllowedRedirect: (redirectUrl: string) => boolean;
  signal: AbortSignal;
  onProgress: (downloadedBytes: number) => void;
}): Promise<void> {
  const { transport, url, totalBytes, threads, tempPath, userAgent, useDirectProxy, isAllowedRedirect, signal, onProgress } = options;
  const chunkSize = Math.ceil(totalBytes / threads);
  const ranges: Array<{ start: number; end: number }> = [];
  for (let i = 0; i < threads; i += 1) {
    const start = i * chunkSize;
    if (start >= totalBytes) {
      break;
    }
    const end = Math.min(totalBytes - 1, start + chunkSize - 1);
    ranges.push({ start, end });
  }

  const chunkProgress = new Array<number>(ranges.length).fill(0);
  const fileHandle = await fs.promises.open(tempPath, "w");
  const internalAbort = new AbortController();
  const forwardAbort = () => internalAbort.abort();
  signal.addEventListener("abort", forwardAbort, { once: true });

  const emitSum = () => {
    const sum = chunkProgress.reduce((acc, value) => acc + value, 0);
    onProgress(sum);
  };

  try {
    await fileHandle.truncate(totalBytes);

    const runChunk = async (chunkIndex: number) => {
      const range = ranges[chunkIndex];
      const expectedLength = range.end - range.start + 1;
      let writtenInChunk = 0;

      for (let attempt = 0; attempt <= MAX_CHUNK_RETRIES; attempt += 1) {
        if (internalAbort.signal.aborted || signal.aborted) {
          throw new DownloadCancelledError();
        }
        const reqStart = range.start + writtenInChunk;
        const reqEnd = range.end;

        try {
          const response = await transport({
            url,
            headers: {
              "User-Agent": userAgent,
              Accept: "application/octet-stream",
              Range: `bytes=${reqStart}-${reqEnd}`
            },
            signal: internalAbort.signal,
            useDirectProxy,
            isAllowedRedirect
          });

          if (response.statusCode !== 206) {
            response.destroy();
            throw new Error(`分片下载返回异常状态码（HTTP ${response.statusCode}）`);
          }

          await new Promise<void>((resolve, reject) => {
            let writeChain = Promise.resolve();
            let finished = false;
            const fail = (err: Error) => {
              if (finished) return;
              finished = true;
              response.destroy();
              reject(err);
            };

            response.onData((chunk) => {
              if (finished || internalAbort.signal.aborted) {
                return;
              }
              const remaining = expectedLength - writtenInChunk;
              if (remaining <= 0) {
                return;
              }
              const slice = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk;
              const writePos = range.start + writtenInChunk;
              writtenInChunk += slice.length;
              chunkProgress[chunkIndex] = writtenInChunk;
              response.pause();
              writeChain = writeChain
                .then(async () => {
                  if (internalAbort.signal.aborted) {
                    throw new DownloadCancelledError();
                  }
                  await writeFullBuffer(fileHandle, slice, writePos);
                  emitSum();
                  if (!finished && !internalAbort.signal.aborted) {
                    response.resume();
                  }
                })
                .catch((err) => {
                  fail(err instanceof Error ? err : new Error(String(err)));
                });
            });

            response.onEnd(() => {
              void writeChain
                .then(() => {
                  if (finished) return;
                  finished = true;
                  resolve();
                })
                .catch((err) => fail(err instanceof Error ? err : new Error(String(err))));
            });

            response.onError((err) => {
              fail(err);
            });
          });

          if (writtenInChunk === expectedLength) {
            return;
          }
          throw new Error("分片数据长度不完整");
        } catch (error) {
          if (isCancelledError(error) || signal.aborted) {
            throw new DownloadCancelledError();
          }
          if (attempt >= MAX_CHUNK_RETRIES) {
            internalAbort.abort();
            throw error;
          }
        }
      }
    };

    const results = await Promise.allSettled(ranges.map((_r, index) => runChunk(index)));
    const firstFailure = results.find((res): res is PromiseRejectedResult => res.status === "rejected");
    if (firstFailure) {
      throw firstFailure.reason;
    }
  } finally {
    signal.removeEventListener("abort", forwardAbort);
    await fileHandle.close().catch(() => undefined);
  }

  const stat = fs.statSync(tempPath);
  if (stat.size !== totalBytes) {
    throw new Error("分片合并后文件大小不匹配");
  }
}

export async function downloadSingleStream(options: {
  transport: UpdateHttpTransport;
  url: string;
  tempPath: string;
  userAgent: string;
  useDirectProxy: boolean;
  isAllowedRedirect: (redirectUrl: string) => boolean;
  signal: AbortSignal;
  onProgress: (downloadedBytes: number, totalBytes: number) => void;
}): Promise<void> {
  const { transport, url, tempPath, userAgent, useDirectProxy, isAllowedRedirect, signal, onProgress } = options;
  const response = await transport({
    url,
    headers: {
      "User-Agent": userAgent,
      Accept: "application/octet-stream"
    },
    signal,
    useDirectProxy,
    isAllowedRedirect
  });

  if (response.statusCode < 200 || response.statusCode >= 300) {
    response.destroy();
    throw new Error(`下载更新包失败（HTTP ${response.statusCode}）`);
  }

  const totalBytes = Number(readHeaderSingle(response.headers, "content-length") || 0);
  const fileHandle = await fs.promises.open(tempPath, "w");
  let downloadedBytes = 0;

  try {
    await new Promise<void>((resolve, reject) => {
      let writeChain = Promise.resolve();
      let finished = false;
      const fail = (err: Error) => {
        if (finished) return;
        finished = true;
        response.destroy();
        reject(err);
      };

      response.onData((chunk) => {
        if (finished || signal.aborted) {
          return;
        }
        const writePos = downloadedBytes;
        downloadedBytes += chunk.length;
        response.pause();
        writeChain = writeChain
          .then(async () => {
            if (signal.aborted) {
              throw new DownloadCancelledError();
            }
            await writeFullBuffer(fileHandle, chunk, writePos);
            onProgress(downloadedBytes, totalBytes);
            if (!finished && !signal.aborted) {
              response.resume();
            }
          })
          .catch((err) => fail(err instanceof Error ? err : new Error(String(err))));
      });

      response.onEnd(() => {
        void writeChain
          .then(() => {
            if (finished) return;
            finished = true;
            resolve();
          })
          .catch((err) => fail(err instanceof Error ? err : new Error(String(err))));
      });

      response.onError((err) => fail(err));
    });
  } finally {
    await fileHandle.close().catch(() => undefined);
  }

  if (downloadedBytes <= 0 || (totalBytes > 0 && downloadedBytes < totalBytes)) {
    throw new Error("更新包下载不完整，请重试或前往 GitHub 发布页手动下载");
  }
}

async function writeFullBuffer(fileHandle: fs.promises.FileHandle, buffer: Buffer, position: number): Promise<void> {
  let offset = 0;
  while (offset < buffer.length) {
    const { bytesWritten } = await fileHandle.write(buffer, offset, buffer.length - offset, position + offset);
    if (bytesWritten <= 0) {
      throw new Error("写入本地更新文件失败");
    }
    offset += bytesWritten;
  }
}

export function computeFileSha256(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    const stream = fs.createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("end", () => resolve(hash.digest("hex").toLowerCase()));
    stream.on("error", reject);
  });
}

export function extractZipArchive(zipPath: string, destDir: string): string[] {
  const buf = fs.readFileSync(zipPath);
  const eocdOffset = findEndOfCentralDirectory(buf);
  if (eocdOffset < 0) {
    throw new Error("更新包不是有效的 ZIP 格式");
  }

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const centralDirOffset = buf.readUInt32LE(eocdOffset + 16);
  const extractedPaths: string[] = [];
  const resolvedDest = path.resolve(destDir);
  fs.mkdirSync(resolvedDest, { recursive: true });

  let cursor = centralDirOffset;
  for (let i = 0; i < totalEntries; i += 1) {
    if (cursor + 46 > buf.length || buf.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error("更新包压缩目录已损坏");
    }
    const method = buf.readUInt16LE(cursor + 10);
    const expectedCrc = buf.readUInt32LE(cursor + 16);
    const compressedSize = buf.readUInt32LE(cursor + 20);
    const uncompressedSize = buf.readUInt32LE(cursor + 24);
    const fileNameLen = buf.readUInt16LE(cursor + 28);
    const extraLen = buf.readUInt16LE(cursor + 30);
    const commentLen = buf.readUInt16LE(cursor + 32);
    const localHeaderOffset = buf.readUInt32LE(cursor + 42);
    const entryName = buf.subarray(cursor + 46, cursor + 46 + fileNameLen).toString("utf8");
    cursor += 46 + fileNameLen + extraLen + commentLen;

    if (!entryName || entryName.endsWith("/")) {
      continue;
    }
    if (entryName.includes("..") || entryName.startsWith("/") || entryName.startsWith("\\") || entryName.includes(":")) {
      throw new Error(`更新包包含非法路径：${entryName}`);
    }

    if (localHeaderOffset + 30 > buf.length || buf.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      throw new Error("更新包文件头已损坏");
    }
    const localNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const compressedData = buf.subarray(dataStart, dataStart + compressedSize);

    let rawData: Buffer;
    if (method === 0) {
      rawData = compressedData;
    } else if (method === 8) {
      rawData = zlib.inflateRawSync(compressedData);
    } else {
      throw new Error(`更新包使用了不支持的压缩方式（${method}）`);
    }

    if (rawData.length !== uncompressedSize || crc32Buffer(rawData) !== expectedCrc) {
      throw new Error(`更新包内文件校验损坏：${entryName}`);
    }

    const outPath = path.resolve(resolvedDest, ...entryName.split("/"));
    if (!outPath.startsWith(resolvedDest + path.sep)) {
      throw new Error(`更新包路径越界：${entryName}`);
    }
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, rawData);
    extractedPaths.push(entryName);
  }

  return extractedPaths;
}

export function validateAndStageIncrementalPatch(
  zipPath: string,
  runtime: { electronVersion: string; platform: string; arch: string }
): { stageDir: string; manifest: PatchManifest } {
  const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), "sva-patch-stage-"));
  try {
    extractZipArchive(zipPath, stageDir);
    const manifestPath = path.join(stageDir, "patch-manifest.json");
    if (!fs.existsSync(manifestPath)) {
      throw new Error("增量更新包缺少清单文件（patch-manifest.json）");
    }

    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as PatchManifest;
    if (!manifest || manifest.formatVersion !== 1 || !Array.isArray(manifest.files) || manifest.files.length === 0) {
      throw new Error("增量更新包清单格式无效");
    }
    if (manifest.platform !== runtime.platform || manifest.arch !== runtime.arch) {
      throw new Error("该增量更新包与当前系统架构不匹配，请改用完整安装包");
    }
    if (manifest.electronVersion !== runtime.electronVersion) {
      throw new Error(
        `新版升级了底层引擎（${runtime.electronVersion} → ${manifest.electronVersion}），无法使用增量包，请改用完整安装包升级`
      );
    }

    for (const item of manifest.files) {
      const normalized = String(item.path || "").replace(/\\/g, "/");
      if (!normalized.startsWith("resources/") || normalized.includes("..") || normalized.includes(":")) {
        throw new Error(`增量更新包包含不受允许的目标路径：${item.path}`);
      }
      const stagedFile = path.join(stageDir, "payload", ...normalized.split("/"));
      if (!fs.existsSync(stagedFile)) {
        throw new Error(`增量更新包缺少文件：${normalized}`);
      }
      const data = fs.readFileSync(stagedFile);
      if (data.length !== item.size) {
        throw new Error(`增量更新包文件大小不匹配：${normalized}`);
      }
      const actualSha = crypto.createHash("sha256").update(data).digest("hex").toLowerCase();
      if (actualSha !== String(item.sha256 || "").toLowerCase()) {
        throw new Error(`增量更新包文件哈希校验失败：${normalized}`);
      }
    }

    return { stageDir, manifest };
  } catch (error) {
    fs.rmSync(stageDir, { recursive: true, force: true });
    throw error;
  }
}

export function applyStagedPatchInPlace(
  stageDir: string,
  manifest: PatchManifest,
  installDir: string,
  options?: { simulateFailOnFile?: string }
): void {
  const backupDir = path.join(stageDir, "backup");
  fs.mkdirSync(backupDir, { recursive: true });
  const copiedTargets: Array<{ targetPath: string; backupPath?: string }> = [];

  try {
    for (const item of manifest.files) {
      const relParts = item.path.replace(/\\/g, "/").split("/");
      const srcPath = path.join(stageDir, "payload", ...relParts);
      const targetPath = path.join(installDir, ...relParts);
      const backupPath = path.join(backupDir, ...relParts);

      let hadExisting = false;
      if (fs.existsSync(targetPath)) {
        fs.mkdirSync(path.dirname(backupPath), { recursive: true });
        fs.copyFileSync(targetPath, backupPath);
        hadExisting = true;
      }

      copiedTargets.push({ targetPath, backupPath: hadExisting ? backupPath : undefined });

      if (options?.simulateFailOnFile && item.path === options.simulateFailOnFile) {
        throw new Error(`Simulated failure on ${item.path}`);
      }

      fs.mkdirSync(path.dirname(targetPath), { recursive: true });
      fs.copyFileSync(srcPath, targetPath);
    }
  } catch (error) {
    // Atomic rollback: restore every modified file back to its pre-patch state.
    for (const entry of copiedTargets.reverse()) {
      try {
        if (entry.backupPath && fs.existsSync(entry.backupPath)) {
          fs.copyFileSync(entry.backupPath, entry.targetPath);
        } else if (fs.existsSync(entry.targetPath)) {
          fs.rmSync(entry.targetPath, { force: true });
        }
      } catch {
        // Best-effort rollback for each file.
      }
    }
    throw error;
  }
}

function buildWindowsPatchScript(params: {
  oldPid: number;
  stageDir: string;
  installDir: string;
  exePath: string;
  relativeFiles: string[];
  errorLogPath: string;
  scriptPath: string;
}): string {
  const psQuote = (value: string) => `'${value.replace(/'/g, "''")}'`;
  const filesArray = params.relativeFiles.map((f) => psQuote(f.replace(/\//g, "\\"))).join(", ");
  return [
    "$ErrorActionPreference = 'Stop'",
    `$OldPid = ${params.oldPid}`,
    `$StageDir = ${psQuote(params.stageDir)}`,
    `$InstallDir = ${psQuote(params.installDir)}`,
    `$ExePath = ${psQuote(params.exePath)}`,
    `$ErrorLogPath = ${psQuote(params.errorLogPath)}`,
    `$SelfScript = ${psQuote(params.scriptPath)}`,
    `$Files = @(${filesArray})`,
    "$BackupDir = Join-Path $StageDir 'backup'",
    "for ($i = 0; $i -lt 80; $i++) {",
    "  if (-not (Get-Process -Id $OldPid -ErrorAction SilentlyContinue)) { break }",
    "  Start-Sleep -Milliseconds 250",
    "}",
    "Start-Sleep -Milliseconds 400",
    "$Applied = @()",
    "try {",
    "  foreach ($rel in $Files) {",
    "    $src = Join-Path (Join-Path $StageDir 'payload') $rel",
    "    $dst = Join-Path $InstallDir $rel",
    "    $bak = Join-Path $BackupDir $rel",
    "    $hadOld = Test-Path -LiteralPath $dst",
    "    if ($hadOld) {",
    "      $bakParent = Split-Path -Parent $bak",
    "      if (-not (Test-Path -LiteralPath $bakParent)) { New-Item -ItemType Directory -Path $bakParent -Force | Out-Null }",
    "      Copy-Item -LiteralPath $dst -Destination $bak -Force",
    "    }",
    "    $Applied += ,@($dst, $bak, $hadOld)",
    "    $dstParent = Split-Path -Parent $dst",
    "    if (-not (Test-Path -LiteralPath $dstParent)) { New-Item -ItemType Directory -Path $dstParent -Force | Out-Null }",
    "    Copy-Item -LiteralPath $src -Destination $dst -Force",
    "  }",
    "} catch {",
    "  $errMsg = $_.Exception.Message",
    "  [Array]::Reverse($Applied)",
    "  foreach ($entry in $Applied) {",
    "    try {",
    "      if ($entry[2] -and (Test-Path -LiteralPath $entry[1])) {",
    "        Copy-Item -LiteralPath $entry[1] -Destination $entry[0] -Force",
    "      } elseif (-not $entry[2] -and (Test-Path -LiteralPath $entry[0])) {",
    "        Remove-Item -LiteralPath $entry[0] -Force",
    "      }",
    "    } catch {}",
    "  }",
    "  try {",
    "    $logDir = Split-Path -Parent $ErrorLogPath",
    "    if (-not (Test-Path -LiteralPath $logDir)) { New-Item -ItemType Directory -Path $logDir -Force | Out-Null }",
    "    Set-Content -LiteralPath $ErrorLogPath -Value $errMsg -Encoding UTF8",
    "  } catch {}",
    "} finally {",
    "  try { Remove-Item -LiteralPath $StageDir -Recurse -Force -ErrorAction SilentlyContinue } catch {}",
    "  try { Start-Process -FilePath $ExePath } catch {}",
    "  try { Remove-Item -LiteralPath $SelfScript -Force -ErrorAction SilentlyContinue } catch {}",
    "}"
  ].join("\r\n");
}

function spawnWindowsPatchHelper(scriptPath: string, needsElevation: boolean): Promise<void> {
  if (!needsElevation) {
    const child = spawn(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-File", scriptPath],
      { detached: true, stdio: "ignore", windowsHide: true }
    );
    child.unref();
    return Promise.resolve();
  }

  return new Promise<void>((resolve, reject) => {
    const escapedScript = scriptPath.replace(/'/g, "''");
    const cmd = `Start-Process -FilePath 'powershell.exe' -Verb RunAs -WindowStyle Hidden -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-File','${escapedScript}')`;
    const child = spawn("powershell.exe", ["-NoProfile", "-WindowStyle", "Hidden", "-Command", cmd], {
      windowsHide: true,
      stdio: ["ignore", "ignore", "pipe"]
    });
    let stderr = "";
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", (err) => reject(new Error(`启动增量更新程序失败：${err.message}`)));
    child.on("close", (code) => {
      if (code === 0) {
        resolve();
        return;
      }
      if (/canceled by the user|被用户取消/i.test(stderr)) {
        reject(new Error("已取消管理员授权，未应用本次增量更新"));
        return;
      }
      reject(new Error("启动管理员权限更新程序失败，你可以改用完整安装包升级"));
    });
  });
}

function isIncrementalPatchSupportedOnCurrentApp(): boolean {
  if (process.platform !== "win32" || process.arch !== "x64") {
    return false;
  }
  if (!app.isPackaged) {
    return false;
  }
  const resourcesDir = process.resourcesPath;
  return (
    fs.existsSync(path.join(resourcesDir, "app.asar")) &&
    fs.existsSync(path.join(resourcesDir, "vendor"))
  );
}

function isDirectoryWritable(dirPath: string): boolean {
  const probe = path.join(dirPath, `.sva-patch-probe-${process.pid}-${Date.now()}.tmp`);
  try {
    fs.writeFileSync(probe, "ok", "utf8");
    fs.rmSync(probe, { force: true });
    return true;
  } catch {
    return false;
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

export function parseSha256Digest(digest?: string): string | undefined {
  if (typeof digest !== "string") {
    return undefined;
  }
  const cleaned = digest.trim().replace(/^sha256:/i, "").toLowerCase();
  return /^[a-f0-9]{64}$/.test(cleaned) ? cleaned : undefined;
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
      valid.find((item) => /\.zip$/i.test(item.name || "") && !/patch\.zip$/i.test(item.name || ""))
    );
  }
  return valid[0];
}

export function selectPatchAsset(
  assets: GitHubReleaseAsset[],
  platform: NodeJS.Platform
): GitHubReleaseAsset | undefined {
  if (platform !== "win32") {
    return undefined;
  }
  const valid = assets.filter((item) => item.browser_download_url && isAllowedGitHubUrl(item.browser_download_url));
  return valid.find((item) => /patch\.zip$/i.test(item.name || "") || /patch\.zip$/i.test(item.label || ""));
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

function readHeaderSingle(headers: Record<string, string | string[] | undefined>, key: string): string {
  const target = key.toLowerCase();
  for (const [name, value] of Object.entries(headers)) {
    if (name.toLowerCase() === target) {
      return Array.isArray(value) ? value[0] || "" : value || "";
    }
  }
  return "";
}

function safeRemoveFile(filePath: string): void {
  try {
    if (filePath && fs.existsSync(filePath)) {
      fs.rmSync(filePath, { force: true });
    }
  } catch {
    // Ignore busy/cleanup errors on temp files.
  }
}

function isCancelledError(error: unknown): boolean {
  return (
    error instanceof DownloadCancelledError ||
    (error instanceof Error && (error.name === "AbortError" || error.message.includes("已取消")))
  );
}

function findEndOfCentralDirectory(buf: Buffer): number {
  const minPos = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= minPos; i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      return i;
    }
  }
  return -1;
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

function crc32Buffer(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function getPendingCleanupPath(): string {
  return path.join(app.getPath("userData"), PENDING_CLEANUP_FILE);
}

function formatMb(bytes: number): string {
  return (bytes / (1024 * 1024)).toFixed(1);
}
