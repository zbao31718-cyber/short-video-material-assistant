import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { app, BrowserWindow, net, session, shell } from "electron";
import type {
  AssetType,
  CopywritingEvent,
  DownloadEvent,
  DownloadOptions,
  DownloadTask,
  LibraryInfo,
  ParsedShare,
  Platform,
  ProfileBatchResult,
  ProfileCollectEvent
} from "../shared/types.js";
import { ensureLibrary, safeFileBase } from "./paths.js";
import { extractShareUrls, parseShareLink } from "./parsers.js";
import { collectProfileVideoLinks } from "./profile-crawler.js";
import { ACCEPT_LANGUAGE, getChromeUserAgent } from "./browser-env.js";
import { getFfmpegPath, getNativeToolHelp } from "./native-tools.js";
import { downloadWithYtDlp } from "./yt-dlp.js";

interface QueueEntry {
  task: DownloadTask;
  run: (signal: AbortSignal) => Promise<void>;
}

export class DownloadManager {
  private library: LibraryInfo;
  private runningDownloads = 0;
  private readonly downloadQueue: QueueEntry[] = [];
  private readonly activeControllers = new Set<AbortController>();
  private paused = false;

  constructor(private readonly window: BrowserWindow) {
    this.library = ensureLibrary();
  }

  getLibraryInfo(): LibraryInfo {
    this.library = ensureLibrary();
    return this.library;
  }

  async openLibrary(): Promise<void> {
    const message = await shell.openPath(this.getLibraryInfo().root);
    if (message) {
      throw new Error(`打开素材库失败：${message}`);
    }
  }

  async startBatch(
    text: string,
    options: DownloadOptions,
    outputSubfolder?: string,
    fileNamePrefixes?: Record<string, string>
  ): Promise<DownloadTask[]> {
    const urls = extractShareUrls(text);
    const tasks = urls.map((url) => this.createQueuedTask(url));

    for (let index = 0; index < urls.length; index += 1) {
      const sourceUrl = urls[index];
      const task = tasks[index];
      const fileNamePrefix = fileNamePrefixes?.[sourceUrl];
      this.enqueueDownload(task, (signal) =>
        this.parseAndDownload(sourceUrl, task, options, outputSubfolder, signal, fileNamePrefix).catch((error: Error) => {
          task.status = "failed";
          task.message = isAbortError(error) ? "已停止" : error.message;
          this.emit(task);
        })
      );
    }

    return tasks;
  }

  async downloadBatchAndWait(
    text: string,
    options: DownloadOptions = { video: true, cover: false, music: false },
    outputSubfolder?: string,
    fileNamePrefixes?: Record<string, string>
  ): Promise<{ total: number; completed: number; failed: number; outputDir: string; tasks: DownloadTask[] }> {
    const urls = extractShareUrls(text);
    if (urls.length === 0) {
      throw new Error("没有识别到短视频分享链接，请提供完整分享文案或 http/https 链接");
    }

    const cleanSubfolder = outputSubfolder?.trim() ? safeFileBase(outputSubfolder.trim()) : undefined;
    const outputDir = cleanSubfolder ? path.join(this.getLibraryInfo().videos, cleanSubfolder) : this.getLibraryInfo().videos;
    const tasks = urls.map((url) => this.createQueuedTask(url));

    await Promise.all(
      urls.map(
        (sourceUrl, index) =>
          new Promise<void>((resolve) => {
            const task = tasks[index];
            const fileNamePrefix = fileNamePrefixes?.[sourceUrl];
            this.enqueueDownload(task, async (signal) => {
              try {
                await this.parseAndDownload(sourceUrl, task, options, cleanSubfolder, signal, fileNamePrefix);
              } catch (error) {
                task.status = "failed";
                task.message = isAbortError(error) ? "已停止" : error instanceof Error ? error.message : "下载失败";
                this.emit(task);
              } finally {
                resolve();
              }
            });
          })
      )
    );

    const completed = tasks.filter((task) => task.status === "done").length;
    const failed = tasks.length - completed;
    return {
      total: tasks.length,
      completed,
      failed,
      outputDir,
      tasks: tasks.map((task) => ({ ...task, files: { ...task.files } }))
    };
  }

  async downloadVideosForCopywriting(
    text: string,
    onProgress?: (event: CopywritingEvent) => void
  ): Promise<{ folderPath: string; tasks: DownloadTask[]; total: number; completed: number; failed: number }> {
    const urls = extractShareUrls(text);
    if (urls.length === 0) {
      throw new Error("没有识别到短视频分享链接，请粘贴完整分享文案或链接");
    }

    const folderName = `文案提取-${formatTimestamp(new Date())}`;
    const outputSubfolder = safeFileBase(folderName);
    const folderPath = path.join(this.getLibraryInfo().videos, outputSubfolder);
    const tasks = urls.map((url) => this.createQueuedTask(url));
    let completed = 0;
    let failed = 0;

    fs.mkdirSync(folderPath, { recursive: true });
    onProgress?.({
      phase: "downloading",
      progress: 1,
      message: `准备解析并下载 ${urls.length} 个视频`,
      currentIndex: 0,
      total: urls.length,
      folderPath
    });

    for (let index = 0; index < urls.length; index += 1) {
      const sourceUrl = urls[index];
      const task = tasks[index];
      const controller = new AbortController();
      onProgress?.({
        phase: "downloading",
        progress: Math.max(2, Math.round((index / urls.length) * 48)),
        message: `正在解析并下载第 ${index + 1} / ${urls.length} 个视频`,
        currentIndex: index + 1,
        total: urls.length,
        folderPath
      });

      try {
        await this.parseAndDownload(sourceUrl, task, { video: true, cover: false, music: false }, outputSubfolder, controller.signal);
        completed += 1;
      } catch (error) {
        failed += 1;
        task.status = "failed";
        task.progress = 100;
        task.message = error instanceof Error ? error.message : "下载失败";
        this.emit(task);
      }

      onProgress?.({
        phase: "downloading",
        progress: Math.round(((index + 1) / urls.length) * 50),
        message: `已完成下载 ${index + 1} / ${urls.length} 个，成功 ${completed} 个，失败 ${failed} 个`,
        currentIndex: index + 1,
        total: urls.length,
        folderPath
      });
    }

    return { folderPath, tasks, total: urls.length, completed, failed };
  }

  async collectProfile(profileText: string, existingProfileWindow?: BrowserWindow): Promise<ProfileBatchResult> {
    const collected = await collectProfileVideoLinks(profileText, (event) => this.emitProfileCollect(event), existingProfileWindow);
    return {
      profileUrl: collected.profileUrl,
      profileName: collected.profileName,
      items: collected.items,
      collectedCount: collected.items.length,
      totalCount: collected.totalCount,
      filteredCount: collected.filteredCount,
      tasks: [],
      warnings: collected.warnings
    };
  }

  pauseDownloads(): void {
    this.paused = true;
    for (const entry of this.downloadQueue) {
      if (entry.task.status === "queued") {
        entry.task.message = "已暂停，点击继续下载后会接着下载";
        this.emit(entry.task);
      }
    }
  }

  resumeDownloads(): void {
    this.paused = false;
    for (const entry of this.downloadQueue) {
      if (entry.task.status === "queued") {
        entry.task.message = "排队中";
        this.emit(entry.task);
      }
    }
    this.pumpDownloadQueue();
  }

  private async parseAndDownload(
    sourceUrl: string,
    task: DownloadTask,
    options: DownloadOptions,
    outputSubfolder: string | undefined,
    signal: AbortSignal,
    fileNamePrefix?: string
  ): Promise<void> {
    throwIfAborted(signal);
    task.status = "parsing";
    task.message = "正在解析作品";
    task.progress = 2;
    this.emit(task);

    const parsed = await parseShareLink(sourceUrl);
    task.platform = parsed.platform;
    task.title = parsed.title;
    task.progress = 5;
    this.emit(task);

    await this.downloadParsed(parsed, task, options, outputSubfolder, signal, fileNamePrefix);
  }

  private createQueuedTask(sourceUrl: string): DownloadTask {
    return {
      id: createTaskId(sourceUrl),
      sourceUrl,
      platform: detectPlatform(sourceUrl),
      title: "等待解析",
      status: "queued",
      progress: 0,
      files: {},
      createdAt: new Date().toISOString()
    };
  }

  private async downloadParsed(
    parsed: ParsedShare,
    task: DownloadTask,
    options: DownloadOptions,
    outputSubfolder: string | undefined,
    signal: AbortSignal,
    fileNamePrefix?: string
  ): Promise<void> {
    throwIfAborted(signal);
    task.status = "downloading";
    task.message = "准备下载素材";
    this.emit(task);

    const targets: AssetType[] = [];
    if (options.video && isDownloadableUrl(parsed.videoUrl)) {
      targets.push("video");
    }
    if (options.cover && isDownloadableUrl(parsed.coverUrl)) {
      targets.push("cover");
    }
    if (options.music && isDownloadableUrl(parsed.musicUrl)) {
      targets.push("music");
    }

    if (targets.length === 0) {
      const missing = [
        options.video && "无水印视频",
        options.cover && "封面图片",
        options.music && "背景音乐"
      ]
        .filter(Boolean)
        .join("、");
      throw new Error(`没有解析到可下载地址：${missing || "素材"}`);
    }

    for (let index = 0; index < targets.length; index += 1) {
      throwIfAborted(signal);
      const type = targets[index];
      const url = getAssetUrl(parsed, type);
      if (!isDownloadableUrl(url)) {
        continue;
      }

      const filePath = this.buildFilePath(type, parsed, url, outputSubfolder, fileNamePrefix);
      const baseProgress = (index / targets.length) * 90;
      const progressSpan = 90 / targets.length;
      let lastEmit = 0;

      task.message = `正在下载${assetLabel(type)}`;
      task.progress = Math.round(baseProgress);
      this.emit(task);

      const reportProgress = (ratio: number) => {
        const now = Date.now();
        if (now - lastEmit < 250 && ratio < 1) {
          return;
        }
        lastEmit = now;
        task.progress = Math.min(99, Math.round(baseProgress + ratio * progressSpan));
        this.emit(task);
      };

      if (type === "video") {
        await this.downloadVideoWithRefresh(parsed, task, filePath, reportProgress, signal);
      } else {
        await this.downloadWithRefresh(parsed, task, type, url, filePath, reportProgress, signal);
      }

      task.files[type] = filePath;
      task.progress = Math.round(((index + 1) / targets.length) * 90);
      this.emit(task);
    }

    task.status = "done";
    task.progress = 100;
    task.message = "下载完成";
    this.emit(task);
  }

  private async downloadVideoWithRefresh(
    parsed: ParsedShare,
    task: DownloadTask,
    filePath: string,
    onProgress: (ratio: number) => void,
    signal: AbortSignal
  ): Promise<void> {
    if (!isDownloadableUrl(parsed.videoUrl)) {
      throw new Error("没有解析到无水印视频地址");
    }

    if (parsed.platform === "tiktok") {
      task.message = "正在使用 TikTok 下载引擎";
      this.emit(task);
      await downloadWithYtDlp(parsed.sourceUrl, filePath, onProgress, signal);
      return;
    }

    try {
      await downloadVideoAsset(
        parsed.videoUrl,
        parsed.musicUrl,
        filePath,
        parsed.resolvedUrl,
        onProgress,
        signal,
        parsed.downloadHeaders
      );
      return;
    } catch (error) {
      if (isAbortError(error)) {
        throw error;
      }
      if (!shouldRefreshDownloadUrl(error) && !isMergeRelatedError(error)) {
        throw error;
      }
    }

    throwIfAborted(signal);
    task.message = "下载地址已过期，正在刷新视频";
    task.progress = Math.max(task.progress, 8);
    this.emit(task);

    const refreshed = await parseShareLink(parsed.sourceUrl);
    if (!isDownloadableUrl(refreshed?.videoUrl)) {
      throw new Error("刷新后仍未解析到无水印视频地址");
    }

    await downloadVideoAsset(
      refreshed.videoUrl,
      refreshed.musicUrl,
      filePath,
      refreshed.resolvedUrl || parsed.resolvedUrl,
      onProgress,
      signal,
      refreshed.downloadHeaders
    );
  }

  private async downloadWithRefresh(
    parsed: ParsedShare,
    task: DownloadTask,
    type: AssetType,
    url: string,
    filePath: string,
    onProgress: (ratio: number) => void,
    signal: AbortSignal
  ): Promise<void> {
    try {
      await downloadFile(url, filePath, parsed.resolvedUrl, onProgress, signal);
      return;
    } catch (error) {
      if (isAbortError(error)) {
        throw error;
      }
      if (!shouldRefreshDownloadUrl(error)) {
        throw error;
      }
    }

    throwIfAborted(signal);
    task.message = `下载地址已过期，正在刷新${assetLabel(type)}`;
    task.progress = Math.max(task.progress, 8);
    this.emit(task);

    const refreshed = await parseShareLink(parsed.sourceUrl);
    const refreshedUrl = getAssetUrl(refreshed, type);
    if (!isDownloadableUrl(refreshedUrl)) {
      throw new Error(`刷新后仍未解析到${assetLabel(type)}地址`);
    }

    await downloadFile(refreshedUrl, filePath, refreshed.resolvedUrl || parsed.resolvedUrl, onProgress, signal);
  }

  private buildFilePath(
    type: AssetType,
    parsed: ParsedShare,
    url: string,
    outputSubfolder?: string,
    fileNamePrefix?: string
  ): string {
    const titledBase = fileNamePrefix ? `${safeFileBase(fileNamePrefix)} ${parsed.title}` : parsed.title;
    const base = `${safeFileBase(titledBase)}-${parsed.id}`;
    const ext = type === "video" ? "mp4" : extensionFromUrl(url, type);
    const library = this.getLibraryInfo();
    const rootFolder = type === "video" ? library.videos : type === "cover" ? library.covers : library.music;
    const folder = outputSubfolder ? path.join(rootFolder, safeFileBase(outputSubfolder)) : rootFolder;
    return path.join(folder, `${base}.${ext}`);
  }

  private emit(task: DownloadTask): void {
    if (this.window.isDestroyed() || this.window.webContents.isDestroyed()) {
      return;
    }
    const event: DownloadEvent = { task: { ...task, files: { ...task.files } } };
    this.window.webContents.send("downloads:event", event);
  }

  private emitProfileCollect(event: ProfileCollectEvent): void {
    if (this.window.isDestroyed() || this.window.webContents.isDestroyed()) {
      return;
    }
    this.window.webContents.send("profile:collectEvent", event);
  }

  private enqueueDownload(task: DownloadTask, run: (signal: AbortSignal) => Promise<void>): void {
    this.downloadQueue.push({ task, run });
    this.pumpDownloadQueue();
  }

  private pumpDownloadQueue(): void {
    if (this.paused) {
      return;
    }
    while (this.runningDownloads < 2 && this.downloadQueue.length > 0) {
      const entry = this.downloadQueue.shift();
      if (!entry) {
        return;
      }
      const controller = new AbortController();
      this.activeControllers.add(controller);
      this.runningDownloads += 1;
      void entry.run(controller.signal).finally(() => {
        this.activeControllers.delete(controller);
        this.runningDownloads -= 1;
        this.pumpDownloadQueue();
      });
    }
  }
}

class DownloadHttpError extends Error {
  constructor(readonly status: number) {
    super(`下载失败：HTTP ${status}`);
  }
}

class MergeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MergeError";
  }
}

class AbortDownloadError extends Error {
  constructor() {
    super("已停止");
    this.name = "AbortDownloadError";
  }
}

function createTaskId(input: string): string {
  return crypto.createHash("sha1").update(input).digest("hex").slice(0, 16);
}

function formatTimestamp(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

function detectPlatform(value: string): Platform {
  const normalized = value.toLowerCase();
  if (normalized.includes("douyin")) {
    return "douyin";
  }
  if (normalized.includes("tiktok")) {
    return "tiktok";
  }
  if (normalized.includes("xiaohongshu") || normalized.includes("xhslink")) {
    return "xiaohongshu";
  }
  if (normalized.includes("weixin.qq.com/sph/") || normalized.includes("channels.weixin.qq.com")) {
    return "weixin";
  }
  return "unknown";
}

function shouldRefreshDownloadUrl(error: unknown): boolean {
  if (error instanceof DownloadHttpError) {
    return [401, 403, 404].includes(error.status);
  }
  return /interrupted|ERR_BLOCKED_BY_CLIENT|ERR_FAILED|ERR_ABORTED/i.test(String((error as Error)?.message || error));
}

function isMergeRelatedError(error: unknown): boolean {
  return error instanceof MergeError;
}

function isAbortError(error: unknown): boolean {
  return error instanceof AbortDownloadError || /已停止|aborted|abort/i.test(String((error as Error)?.message || error));
}

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) {
    throw new AbortDownloadError();
  }
}

async function downloadVideoAsset(
  videoUrl: string,
  audioUrl: string | undefined,
  filePath: string,
  referer: string,
  onProgress: (ratio: number) => void,
  signal: AbortSignal,
  downloadHeaders?: Record<string, string>
): Promise<void> {
  if (!isDownloadableUrl(audioUrl)) {
    await downloadFile(videoUrl, filePath, referer, onProgress, signal, downloadHeaders);
    return;
  }

  const ffmpegPath = getFfmpegPath();
  if (!fs.existsSync(ffmpegPath)) {
    throw new MergeError(`缺少 ffmpeg，无法把视频画面和声音合成到同一个文件。${getNativeToolHelp()}`);
  }

  const tempDir = fs.mkdtempSync(path.join(app.getPath("temp"), "short-video-downloader-"));
  const tempVideo = path.join(tempDir, `video.${extensionFromUrl(videoUrl, "video")}`);
  const tempAudio = path.join(tempDir, `audio.${extensionFromUrl(audioUrl, "music")}`);

  try {
    await downloadFile(videoUrl, tempVideo, referer, (ratio) => onProgress(ratio * 0.58), signal, downloadHeaders);
    await downloadFile(audioUrl, tempAudio, referer, (ratio) => onProgress(0.58 + ratio * 0.24), signal, downloadHeaders);
    onProgress(0.86);
    await muxVideoAndAudio(ffmpegPath, tempVideo, tempAudio, filePath, signal);
    onProgress(1);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

function muxVideoAndAudio(
  ffmpegPath: string,
  videoPath: string,
  audioPath: string,
  outputPath: string,
  signal: AbortSignal
): Promise<void> {
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  throwIfAborted(signal);
  return new Promise((resolve, reject) => {
    const child = spawn(
      ffmpegPath,
      [
        "-y",
        "-i",
        videoPath,
        "-i",
        audioPath,
        "-map",
        "0:v:0",
        "-map",
        "1:a:0",
        "-c",
        "copy",
        "-movflags",
        "+faststart",
        "-shortest",
        outputPath
      ],
      { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] }
    );
    let stderr = "";
    const abort = () => {
      child.kill();
      reject(new AbortDownloadError());
    };

    if (signal.aborted) {
      abort();
      return;
    }

    signal.addEventListener("abort", abort, { once: true });
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", (error) => {
      signal.removeEventListener("abort", abort);
      reject(new MergeError(`合成视频失败：${error.message}`));
    });
    child.on("close", (code) => {
      signal.removeEventListener("abort", abort);
      if (signal.aborted) {
        reject(new AbortDownloadError());
        return;
      }
      if (code === 0) {
        resolve();
        return;
      }
      reject(new MergeError(`合成视频失败：${stderr.replace(/\s+/g, " ").trim().slice(0, 180)}`));
    });
  });
}

async function downloadFile(
  url: string,
  filePath: string,
  referer: string,
  onProgress?: (ratio: number) => void,
  signal?: AbortSignal,
  downloadHeaders?: Record<string, string>
): Promise<void> {
  if (!isDownloadableUrl(url)) {
    throw new Error("下载地址不是有效的 http/https 文件地址");
  }

  const activeSignal = signal || new AbortController().signal;
  throwIfAborted(activeSignal);
  const sessionCookieHeader = await getCookieHeader(url, referer);
  const requestHeaders = buildMediaRequestHeaders(referer, sessionCookieHeader, downloadHeaders);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });

  await new Promise<void>((resolve, reject) => {
    const request = net.request({ url, method: "GET", session: session.defaultSession, useSessionCookies: true });
    let fileStream: fs.WriteStream | undefined;
    const abort = () => {
      fileStream?.destroy();
      request.abort();
      reject(new AbortDownloadError());
    };

    if (activeSignal.aborted) {
      abort();
      return;
    }
    activeSignal.addEventListener("abort", abort, { once: true });

    for (const [name, value] of Object.entries(requestHeaders)) {
      request.setHeader(name, value);
    }

    request.on("redirect", () => request.followRedirect());
    request.on("response", async (response) => {
      if (response.statusCode < 200 || response.statusCode >= 300) {
        activeSignal.removeEventListener("abort", abort);
        reject(new DownloadHttpError(response.statusCode));
        return;
      }

      const total = Number(headerValue(response.headers["content-length"]) || 0);
      fileStream = fs.createWriteStream(filePath);
      let downloaded = 0;

      response.on("data", (chunk: Buffer) => {
        downloaded += chunk.length;
        fileStream?.write(chunk);
        if (total > 0) {
          onProgress?.(Math.min(downloaded / total, 1));
        }
      });
      response.on("end", async () => {
        fileStream?.end();
        if (fileStream) {
          await once(fileStream, "finish");
        }
        activeSignal.removeEventListener("abort", abort);
        onProgress?.(1);
        resolve();
      });
      response.on("error", (error) => {
        fileStream?.destroy();
        activeSignal.removeEventListener("abort", abort);
        reject(error);
      });
    });
    request.on("error", (error) => {
      activeSignal.removeEventListener("abort", abort);
      reject(activeSignal.aborted ? new AbortDownloadError() : error);
    });
    request.end();
  }).catch(async (error) => {
    if (isAbortError(error)) {
      throw error;
    }
    if (error instanceof DownloadHttpError || /ERR_BLOCKED_BY_CLIENT/i.test(String(error?.message || error))) {
      await downloadFileWithChromium(url, filePath, requestHeaders, onProgress, activeSignal);
      return;
    }
    throw error;
  });
}

async function downloadFileWithChromium(
  url: string,
  filePath: string,
  requestHeaders: Record<string, string>,
  onProgress?: (ratio: number) => void,
  signal?: AbortSignal
): Promise<void> {
  return new Promise((resolve, reject) => {
    const downloadSession = session.fromPartition(`download-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`);
    const win = new BrowserWindow({
      show: false,
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, session: downloadSession }
    });
    win.webContents.setAudioMuted(true);
    downloadSession.setDownloadPath(path.dirname(filePath));

    const filter = { urls: ["<all_urls>"] };
    const cleanup = () => {
      downloadSession.webRequest.onBeforeSendHeaders(filter, null);
      if (!win.isDestroyed()) {
        win.destroy();
      }
    };
    const abort = () => {
      cleanup();
      reject(new AbortDownloadError());
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("下载超时"));
    }, 90000);

    if (signal?.aborted) {
      abort();
      return;
    }
    signal?.addEventListener("abort", abort, { once: true });

    downloadSession.webRequest.onBeforeSendHeaders(filter, (details, callback) => {
      if (details.url === url || sameHost(details.url, url)) {
        callback({ requestHeaders: { ...details.requestHeaders, ...requestHeaders } });
        return;
      }
      callback({ requestHeaders: details.requestHeaders });
    });

    downloadSession.once("will-download", (_event, item) => {
      item.setSavePath(filePath);
      item.on("updated", () => {
        const total = item.getTotalBytes();
        if (total > 0) {
          onProgress?.(Math.min(item.getReceivedBytes() / total, 1));
        }
      });
      item.once("done", (_event, state) => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", abort);
        cleanup();
        if (signal?.aborted) {
          reject(new AbortDownloadError());
          return;
        }
        if (state === "completed") {
          onProgress?.(1);
          resolve();
          return;
        }
        reject(new Error(`下载失败：${state}`));
      });
    });

    win.webContents.downloadURL(url);
  });
}

function buildMediaRequestHeaders(
  referer: string,
  sessionCookieHeader: string,
  downloadHeaders?: Record<string, string>
): Record<string, string> {
  const suppliedCookieHeader = readHeader(downloadHeaders, "Cookie");
  const cookieHeader = mergeCookieHeaders(sessionCookieHeader, suppliedCookieHeader);
  const headers: Record<string, string> = {
    "User-Agent": readHeader(downloadHeaders, "User-Agent") || getChromeUserAgent(),
    Referer: readHeader(downloadHeaders, "Referer") || referer,
    Accept: readHeader(downloadHeaders, "Accept") || "*/*",
    "Accept-Language": readHeader(downloadHeaders, "Accept-Language") || ACCEPT_LANGUAGE,
    "Cache-Control": "no-cache",
    Pragma: "no-cache",
    "Sec-Fetch-Dest": "video",
    "Sec-Fetch-Mode": "no-cors",
    "Sec-Fetch-Site": "cross-site"
  };
  const origin = readHeader(downloadHeaders, "Origin");
  if (origin) {
    headers.Origin = origin;
  }
  if (cookieHeader) {
    headers.Cookie = cookieHeader;
  }
  return headers;
}

function readHeader(headers: Record<string, string> | undefined, targetName: string): string | undefined {
  if (!headers) {
    return undefined;
  }
  const entry = Object.entries(headers).find(([name]) => name.toLowerCase() === targetName.toLowerCase());
  return entry?.[1]?.trim() || undefined;
}

function mergeCookieHeaders(baseHeader: string, overrideHeader?: string): string {
  const cookies = new Map<string, string>();
  for (const header of [baseHeader, overrideHeader || ""]) {
    for (const part of header.split(/;\s*/)) {
      const separator = part.indexOf("=");
      if (separator <= 0) {
        continue;
      }
      cookies.set(part.slice(0, separator).trim(), part.slice(separator + 1).trim());
    }
  }
  return [...cookies].map(([name, value]) => `${name}=${value}`).join("; ");
}

function sameHost(a: string, b: string): boolean {
  try {
    return new URL(a).host === new URL(b).host;
  } catch {
    return false;
  }
}

function headerValue(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] || "" : value || "";
}

async function getCookieHeader(url: string, referer: string): Promise<string> {
  if (!url.startsWith("http")) {
    return "";
  }

  const cookieMap = new Map<string, string>();
  for (const cookieUrl of [referer, url]) {
    if (!cookieUrl.startsWith("http")) {
      continue;
    }
    const cookies = await session.defaultSession.cookies.get({ url: cookieUrl }).catch(() => []);
    for (const cookie of cookies) {
      cookieMap.set(cookie.name, cookie.value);
    }
  }

  return [...cookieMap.entries()].map(([name, value]) => `${name}=${value}`).join("; ");
}

function getAssetUrl(parsed: ParsedShare, type: AssetType): string | undefined {
  if (type === "video") {
    return parsed.videoUrl;
  }
  if (type === "cover") {
    return parsed.coverUrl;
  }
  return parsed.musicUrl;
}

function isDownloadableUrl(url?: string): url is string {
  return Boolean(url && (url.startsWith("http://") || url.startsWith("https://")));
}

function extensionFromUrl(url: string, type: AssetType): string {
  const parsedUrl = new URL(url);
  const ext = path.extname(parsedUrl.pathname).replace(".", "").toLowerCase();
  if (ext && ext.length <= 5) {
    return ext;
  }
  if (type === "video") {
    return "mp4";
  }
  if (type === "cover") {
    return "jpg";
  }
  return "m4a";
}

function assetLabel(type: AssetType): string {
  if (type === "video") {
    return "无水印视频";
  }
  if (type === "cover") {
    return "封面图片";
  }
  return "背景音乐";
}
