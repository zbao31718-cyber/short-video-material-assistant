import fs from "node:fs";
import path from "node:path";
import { app, BrowserWindow, Menu, dialog, ipcMain, shell } from "electron";
import { DownloadManager } from "./download-manager.js";
import { TranscriptionManager } from "./transcription-manager.js";
import { ensureLibrary, getLibrarySettingsInfo, resetLibraryRoot, safeFileBase, updateLibraryRoot } from "./paths.js";
import { extractShareUrls } from "./parsers.js";
import { ACCEPT_LANGUAGE, applyBrowserIdentity, configureDefaultBrowserSession, getChromeUserAgent } from "./browser-env.js";
import type {
  AgentTarget,
  CloudAsrOptions,
  CopywritingEvent,
  CopywritingOptions,
  CopywritingResult,
  DownloadOptions,
  TranscriptionMode,
  UpdateDownloadChannel,
  UpdateDownloadRequest,
  UpdatePackageKind
} from "../shared/types.js";
import { clearCloudApiKey, hasSavedCloudApiKey, loadCloudApiKey, saveCloudApiKey } from "./secure-settings.js";
import { getWeixinAuthStatus, YUANBAO_AUTH_PARTITION, YUANBAO_LOGIN_URL } from "./weixin-sph.js";
import { AgentBridgeServer } from "./agent-bridge.js";
import { applyAgentIntegration, getAgentIntegrationInfo, pickAgentConfigPath } from "./agent-setup.js";
import { AppUpdater } from "./app-updater.js";

let mainWindow: BrowserWindow | undefined;
let lastProfileWindow: BrowserWindow | undefined;
let weixinAuthWindow: BrowserWindow | undefined;
let lastProfileRequestUrl = "";
let downloadManager: DownloadManager | undefined;
let transcriptionManager: TranscriptionManager | undefined;
let agentBridge: AgentBridgeServer | undefined;
let appUpdater: AppUpdater | undefined;
let backgroundMode = process.argv.includes("--background");
const blockedProtocols = ["bytedance:", "douyin:", "snssdk1128:", "snssdk2329:", "aweme:", "weixin:"];

const isDev = Boolean(process.env.VITE_DEV_SERVER_URL);
const APP_TITLE = "短视频采集助手";
const LEGACY_APP_TITLE = "抖音素材采集助手";
const COPYWRITING_MEDIA_EXTENSIONS = new Set([
  ".mp4",
  ".mov",
  ".mkv",
  ".avi",
  ".flv",
  ".webm",
  ".m4v",
  ".mp3",
  ".wav",
  ".m4a",
  ".aac",
  ".flac",
  ".ogg",
  ".opus"
]);

migrateLegacyUserData();

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on("second-instance", (_event, argv) => {
    if (argv.includes("--background")) {
      return;
    }
    backgroundMode = false;
    agentBridge?.onForegroundRestored();
    if (!mainWindow || mainWindow.isDestroyed()) {
      void createWindow();
      return;
    }
    if (mainWindow.isMinimized()) {
      mainWindow.restore();
    }
    mainWindow.show();
    mainWindow.focus();
  });
}

async function createWindow(): Promise<void> {
  ensureLibrary();

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 914,
    minWidth: 1280,
    minHeight: 914,
    show: false,
    autoHideMenuBar: true,
    icon: path.join(app.getAppPath(), "build/icon.ico"),
    title: APP_TITLE,
    backgroundColor: "#f5f6f7",
    webPreferences: {
      preload: path.join(app.getAppPath(), "dist/main/preload/preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  mainWindow.once("ready-to-show", () => {
    if (!backgroundMode) {
      mainWindow?.show();
    }
  });
  mainWindow.on("closed", () => {
    mainWindow = undefined;
    downloadManager = undefined;
    transcriptionManager = undefined;
  });

  downloadManager = new DownloadManager(mainWindow);
  transcriptionManager = new TranscriptionManager(mainWindow);

  if (isDev) {
    await mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL!);
    mainWindow.webContents.openDevTools({ mode: "detach" });
  } else {
    await mainWindow.loadFile(path.join(app.getAppPath(), "dist/renderer/index.html"));
  }
}

if (gotSingleInstanceLock) {
  app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    configureDefaultBrowserSession();
    registerProtocolGuards();
    appUpdater = new AppUpdater(() => mainWindow);
    appUpdater.cleanupPendingInstallerOnStartup();
    registerIpc();
    await createWindow();
    agentBridge = new AgentBridgeServer({
      getDownloadManager: () => {
        assertReady();
        return downloadManager!;
      },
      getTranscriptionManager: () => {
        assertReady();
        return transcriptionManager!;
      },
      resolveCloudOptions: resolveCloudAsrOptions,
      extractCopywriting: runCopywritingExtraction,
      openAuthWindow: (platform) => (platform === "weixin" ? openWeixinAuthWindow() : openDouyinAuthWindow()),
      isBackgroundMode: () => backgroundMode,
      requestQuit: () => app.quit()
    });
    await agentBridge.start().catch((error) => {
      console.warn("本机智能体桥接服务启动失败，界面功能不受影响。", error);
    });

    app.on("activate", () => {
      backgroundMode = false;
      agentBridge?.onForegroundRestored();
      if (!mainWindow || mainWindow.isDestroyed()) {
        void createWindow();
      } else {
        mainWindow.show();
      }
    });
  });
}

app.on("before-quit", () => {
  appUpdater?.cancelDownload();
  agentBridge?.stop();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

function registerIpc(): void {
  ipcMain.handle(
    "downloads:startBatch",
    async (_event, text: string, options: DownloadOptions, outputSubfolder?: string, fileNamePrefixes?: Record<string, string>) => {
    assertReady();
      return downloadManager!.startBatch(text, options, outputSubfolder, fileNamePrefixes);
    }
  );

  ipcMain.handle("profile:collect", async (_event, profileText: string) => {
    assertReady();
    return downloadManager!.collectProfile(profileText, getUsableProfileWindow(profileText));
  });

  ipcMain.handle("downloads:pause", async () => {
    assertReady();
    downloadManager!.pauseDownloads();
  });

  ipcMain.handle("downloads:resume", async () => {
    assertReady();
    downloadManager!.resumeDownloads();
  });

  ipcMain.handle("library:open", async () => {
    assertReady();
    await downloadManager!.openLibrary();
  });

  ipcMain.handle("library:getSettings", async () => getLibrarySettingsInfo());

  ipcMain.handle("library:chooseRoot", async () => {
    if (!mainWindow || mainWindow.isDestroyed()) {
      throw new Error("应用窗口尚未准备完成");
    }
    const current = getLibrarySettingsInfo();
    const defaultPath = fs.existsSync(current.activeRoot) ? current.activeRoot : app.getPath("videos");
    const selected = await dialog.showOpenDialog(mainWindow, {
      title: "选择默认素材库保存文件夹",
      defaultPath,
      properties: ["openDirectory", "createDirectory"]
    });
    if (selected.canceled || selected.filePaths.length === 0) {
      return undefined;
    }
    const updated = updateLibraryRoot(selected.filePaths[0]);
    downloadManager?.getLibraryInfo();
    return updated;
  });

  ipcMain.handle("library:resetRoot", async () => {
    const updated = resetLibraryRoot();
    downloadManager?.getLibraryInfo();
    return updated;
  });

  ipcMain.handle("file:openText", async (_event, filePath: string) => {
    if (typeof filePath !== "string" || !path.isAbsolute(filePath) || path.extname(filePath).toLowerCase() !== ".txt") {
      throw new Error("只能打开已导出的 txt 文本文件");
    }
    if (!fs.existsSync(filePath)) {
      throw new Error("没有找到这个文本文件，请先完成一次视频转文本");
    }
    const message = await shell.openPath(filePath);
    if (message) {
      throw new Error(message);
    }
  });

  ipcMain.handle("auth:openDouyin", async () => {
    await openDouyinAuthWindow();
  });

  ipcMain.handle("auth:openWeixin", async () => {
    await openWeixinAuthWindow();
  });

  ipcMain.handle("auth:getWeixinStatus", async () => getWeixinAuthStatus());

  ipcMain.handle("profile:openPage", async (_event, profileText: string) => {
    const [profileUrl] = extractShareUrls(profileText || "");
    if (!profileUrl) {
      throw new Error("请先粘贴博主主页分享链接");
    }
    lastProfileRequestUrl = profileUrl;
    const openedWindow = await openPlatformBrowserWindow(profileUrl, `博主主页 - ${APP_TITLE}`);
    lastProfileWindow = openedWindow;
    openedWindow.on("closed", () => {
      if (lastProfileWindow === openedWindow) {
        lastProfileWindow = undefined;
      }
    });
  });

  ipcMain.handle("transcription:startFolder", async (_event, mode?: TranscriptionMode, options?: CloudAsrOptions) => {
    assertReady();
    return transcriptionManager!.transcribeVideoFolder(mode, resolveCloudAsrOptions(mode, options));
  });

  ipcMain.handle("transcription:startFiles", async (_event, mode?: TranscriptionMode, options?: CloudAsrOptions) => {
    assertReady();
    return transcriptionManager!.transcribeVideoFiles(mode, resolveCloudAsrOptions(mode, options));
  });

  ipcMain.handle("transcription:startLibraryFolder", async (_event, subfolderName: string, mode?: TranscriptionMode, options?: CloudAsrOptions) => {
    assertReady();
    const library = downloadManager!.getLibraryInfo();
    const safeSubfolderName = safeFileBase(typeof subfolderName === "string" ? subfolderName : "");
    const folderPath = path.resolve(library.videos, safeSubfolderName);
    const videosRoot = path.resolve(library.videos);
    if (folderPath !== videosRoot && !folderPath.startsWith(videosRoot + path.sep)) {
      throw new Error("只能转换素材库视频文件夹里的内容");
    }
    return transcriptionManager!.transcribeExistingFolder(
      folderPath,
      mode || "local",
      resolveCloudAsrOptions(mode, options),
      undefined,
      "视频转文本结果.txt"
    );
  });

  ipcMain.handle("transcription:retryFailed", async (_event, outputPath: string, options?: CloudAsrOptions) => {
    assertReady();
    return transcriptionManager!.retryFailedCloudTranscriptions(
      outputPath,
      resolveCloudAsrOptions("cloud", options)
    );
  });

  ipcMain.handle("transcription:getCloudKeyStatus", async () => ({ saved: hasSavedCloudApiKey() }));

  ipcMain.handle("transcription:validateCloud", async (_event, apiKey?: string) => {
    assertReady();
    const providedApiKey = typeof apiKey === "string" ? apiKey.trim() : "";
    const activeApiKey = providedApiKey || loadCloudApiKey();
    const result = await transcriptionManager!.validateCloudAsr(activeApiKey);
    if (result.ok && providedApiKey) {
      saveCloudApiKey(providedApiKey);
    }
    return result;
  });

  ipcMain.handle("transcription:clearCloudKey", async () => {
    clearCloudApiKey();
  });

  ipcMain.handle("copywriting:extract", async (_event, text: string, mode?: TranscriptionMode, options?: CopywritingOptions): Promise<CopywritingResult> => {
    return runCopywritingExtraction(text, mode, options);
  });

  ipcMain.handle("agent:getIntegrationInfo", async (_event, customPaths?: Partial<Record<AgentTarget, string>>) => {
    return getAgentIntegrationInfo(customPaths);
  });

  ipcMain.handle("agent:pickConfigPath", async (_event, target: AgentTarget, currentPath?: string) => {
    if (!mainWindow || mainWindow.isDestroyed()) {
      throw new Error("应用窗口尚未准备完成");
    }
    if (target !== "codex" && target !== "antigravity") {
      throw new Error("不支持的智能体类型");
    }
    return pickAgentConfigPath(mainWindow, target, currentPath);
  });

  ipcMain.handle(
    "agent:applyIntegration",
    async (_event, target: AgentTarget, customConfigPath?: string, installSkill?: boolean) => {
      if (target !== "codex" && target !== "antigravity") {
        throw new Error("不支持的智能体类型");
      }
      return applyAgentIntegration(target, customConfigPath, installSkill !== false);
    }
  );

  ipcMain.handle("app:getInfo", async () => ({
    version: app.getVersion(),
    startupNotice: appUpdater?.consumeStartupNotice()
  }));

  ipcMain.handle("update:getChannel", async () => {
    assertUpdaterReady();
    return appUpdater!.getDownloadChannel();
  });

  ipcMain.handle("update:setChannel", async (_event, channel: UpdateDownloadChannel) => {
    assertUpdaterReady();
    if (channel !== "mirror" && channel !== "github") {
      throw new Error("不支持的下载通道类型");
    }
    return appUpdater!.setDownloadChannel(channel);
  });

  ipcMain.handle("update:check", async () => {
    assertUpdaterReady();
    return appUpdater!.checkForUpdates();
  });

  ipcMain.handle("update:download", async (_event, request: UpdateDownloadRequest) => {
    assertUpdaterReady();
    return appUpdater!.downloadUpdate(request);
  });

  ipcMain.handle("update:cancelDownload", async () => {
    appUpdater?.cancelDownload();
  });

  ipcMain.handle(
    "update:openInstaller",
    async (
      _event,
      filePath: string,
      targetVersion?: string,
      autoDeleteAfterInstall?: boolean,
      packageKind?: UpdatePackageKind
    ) => {
      assertUpdaterReady();
      await appUpdater!.openDownloadedInstaller(filePath, targetVersion, autoDeleteAfterInstall !== false, packageKind);
    }
  );

  ipcMain.handle("update:showInFolder", async (_event, filePath: string) => {
    assertUpdaterReady();
    appUpdater!.showDownloadedInFolder(filePath);
  });

  ipcMain.handle("update:openReleasePage", async (_event, releaseUrl?: string) => {
    assertUpdaterReady();
    await appUpdater!.openReleasePage(releaseUrl);
  });
}

async function openDouyinAuthWindow(): Promise<void> {
  await openPlatformBrowserWindow("https://www.douyin.com/", `抖音授权 - ${APP_TITLE}`);
}

async function openWeixinAuthWindow(): Promise<void> {
  if (weixinAuthWindow && !weixinAuthWindow.isDestroyed()) {
    weixinAuthWindow.show();
    weixinAuthWindow.focus();
    return;
  }
  const openedWindow = await openPlatformBrowserWindow(
    YUANBAO_LOGIN_URL,
    `视频号授权（登录腾讯元宝） - ${APP_TITLE}`,
    YUANBAO_AUTH_PARTITION
  );
  weixinAuthWindow = openedWindow;
  openedWindow.on("closed", () => {
    if (weixinAuthWindow === openedWindow) {
      weixinAuthWindow = undefined;
    }
  });
}

async function runCopywritingExtraction(
  text: string,
  mode?: TranscriptionMode,
  options?: CopywritingOptions
): Promise<CopywritingResult> {
  assertReady();
  const activeMode = mode || "local";
  const activeOptions = resolveCloudAsrOptions(activeMode, options);
  const startedAt = Date.now();
  try {
    const downloaded = await downloadManager!.downloadVideosForCopywriting(text, (event) => {
      sendCopywritingEvent(event);
    });

    if (downloaded.completed === 0) {
      throw new Error("没有成功下载视频，无法继续提取文案");
    }

    const transcribed = await transcriptionManager!.transcribeExistingFolder(
      downloaded.folderPath,
      activeMode,
      activeOptions,
      (event) => {
        sendCopywritingEvent({
          phase: event.phase === "failed" ? "failed" : event.phase === "done" ? "done" : "transcribing",
          progress: Math.min(99, 50 + Math.round(event.progress * 0.5)),
          message: event.message,
          currentIndex: event.currentIndex,
          total: event.total,
          outputPath: event.outputPath,
          folderPath: downloaded.folderPath
        });
      },
      "文案提取结果.txt"
    );
    if (!activeOptions?.keepSourceVideo) {
      const removedCount = cleanupCopywritingMedia(downloaded.folderPath, transcribed.outputPath);
      if (removedCount > 0) {
        sendCopywritingEvent({
          phase: "transcribing",
          progress: 99,
          message: `已清理原视频和录音文件 ${removedCount} 个`,
          currentIndex: transcribed.total,
          total: transcribed.total,
          outputPath: transcribed.outputPath,
          folderPath: downloaded.folderPath
        });
      }
    }

    const result: CopywritingResult = {
      outputPath: transcribed.outputPath,
      timelineOutputPath: transcribed.timelineOutputPath,
      folderPath: downloaded.folderPath,
      total: downloaded.total,
      completed: transcribed.completed,
      failed: downloaded.failed + transcribed.failed
    };
    sendCopywritingEvent({
      phase: "done",
      progress: 100,
      message: `文案提取完成：成功 ${result.completed} 个，失败 ${result.failed} 个，用时：${formatDuration(Date.now() - startedAt)}`,
      currentIndex: result.total,
      total: result.total,
      outputPath: result.outputPath,
      folderPath: result.folderPath
    });
    return result;
  } catch (error) {
    const message = error instanceof Error ? error.message : "文案提取失败";
    sendCopywritingEvent({
      phase: "failed",
      progress: 100,
      message,
      currentIndex: 0,
      total: 0
    });
    throw error;
  }
}

function cleanupCopywritingMedia(folderPath: string, outputPath: string): number {
  if (!path.isAbsolute(folderPath) || !fs.existsSync(folderPath)) {
    return 0;
  }

  const root = path.resolve(folderPath);
  const output = path.resolve(outputPath);
  let removed = 0;
  const visit = (current: string) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const fullPath = path.join(current, entry.name);
      const resolved = path.resolve(fullPath);
      if (!resolved.startsWith(root + path.sep) && resolved !== root) {
        continue;
      }
      if (entry.isDirectory()) {
        visit(resolved);
        continue;
      }
      if (!entry.isFile() || resolved === output) {
        continue;
      }
      if (COPYWRITING_MEDIA_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
        try {
          fs.unlinkSync(resolved);
          removed += 1;
        } catch {
          // Keep files that are still in use.
        }
      }
    }
  };
  visit(root);
  return removed;
}

function resolveCloudAsrOptions<T extends CloudAsrOptions>(mode: TranscriptionMode | undefined, options?: T): T | undefined {
  if (mode !== "cloud") {
    return options;
  }
  const apiKey = options?.apiKey?.trim() || loadCloudApiKey();
  return { ...(options || ({} as T)), apiKey };
}

function migrateLegacyUserData(): void {
  try {
    const legacyPath = path.join(app.getPath("appData"), LEGACY_APP_TITLE);
    const currentPath = app.getPath("userData");
    if (path.resolve(legacyPath) === path.resolve(currentPath) || !fs.existsSync(legacyPath)) {
      return;
    }
    const currentHasData = fs.existsSync(currentPath) && fs.readdirSync(currentPath).length > 0;
    if (currentHasData) {
      return;
    }
    fs.mkdirSync(currentPath, { recursive: true });
    fs.cpSync(legacyPath, currentPath, { recursive: true, force: false, errorOnExist: false });
  } catch (error) {
    console.warn("旧版用户数据迁移失败，将使用新的用户数据目录。", error);
  }
}

function sendCopywritingEvent(event: CopywritingEvent): void {
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) {
    return;
  }
  mainWindow.webContents.send("copywriting:event", event);
}

function formatDuration(durationMs: number): string {
  const totalSeconds = Math.max(1, Math.round(durationMs / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) {
    return `${hours}小时${minutes}分${seconds}秒`;
  }
  if (minutes > 0) {
    return `${minutes}分${seconds}秒`;
  }
  return `${seconds}秒`;
}

function registerProtocolGuards(): void {
  app.on("web-contents-created", (_event, contents) => {
    contents.setWindowOpenHandler(({ url }) => {
      if (shouldBlockNavigation(url)) {
        return { action: "deny" };
      }
      return { action: "allow" };
    });
    contents.on("will-navigate", (event, url) => {
      if (shouldBlockNavigation(url)) {
        event.preventDefault();
      }
    });
    contents.on("will-frame-navigate" as "will-navigate", (event, url) => {
      if (shouldBlockNavigation(url)) {
        event.preventDefault();
      }
    });
    contents.on("will-redirect", (event, url) => {
      if (shouldBlockNavigation(url)) {
        event.preventDefault();
      }
    });
  });
}

function shouldBlockNavigation(url: string): boolean {
  const normalized = url.toLowerCase();
  return blockedProtocols.some((protocol) => normalized.startsWith(protocol));
}

async function openPlatformBrowserWindow(url: string, title: string, partition?: string): Promise<BrowserWindow> {
  const authWindow = new BrowserWindow({
    width: 1180,
    height: 820,
    title,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      ...(partition ? { partition } : {})
    }
  });
  if (partition) {
    authWindow.webContents.session.setUserAgent(getChromeUserAgent(), ACCEPT_LANGUAGE);
  }
  applyBrowserIdentity(authWindow.webContents);
  authWindow.webContents.setWindowOpenHandler(({ url: nextUrl }) => {
    if (!nextUrl.startsWith("http://") && !nextUrl.startsWith("https://")) {
      return { action: "deny" };
    }
    return { action: "allow" };
  });
  authWindow.webContents.on("will-navigate", (event, nextUrl) => {
    if (!nextUrl.startsWith("http://") && !nextUrl.startsWith("https://")) {
      event.preventDefault();
    }
  });
  await authWindow.loadURL(url, {
    userAgent: getChromeUserAgent(),
    extraHeaders: `Accept-Language: ${ACCEPT_LANGUAGE}`
  });
  return authWindow;
}

function getUsableProfileWindow(profileText: string): BrowserWindow | undefined {
  if (!lastProfileWindow || lastProfileWindow.isDestroyed()) {
    return undefined;
  }
  const [profileUrl] = extractShareUrls(profileText || "");
  if (!profileUrl || profileUrl !== lastProfileRequestUrl) {
    return undefined;
  }
  return lastProfileWindow;
}

function assertReady(): void {
  if (!downloadManager || !transcriptionManager) {
    throw new Error("应用尚未准备完成");
  }
}

function assertUpdaterReady(): void {
  if (!appUpdater) {
    throw new Error("更新模块尚未准备完成");
  }
}
