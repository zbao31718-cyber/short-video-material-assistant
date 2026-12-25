import { contextBridge, ipcRenderer } from "electron";
import type {
  AgentIntegrationApplyResult,
  AgentIntegrationInfo,
  AgentTarget,
  AppApi,
  AppMetaInfo,
  CloudAsrOptions,
  CopywritingEvent,
  CopywritingOptions,
  CopywritingResult,
  DownloadEvent,
  DownloadOptions,
  LibrarySettingsInfo,
  ProfileCollectEvent,
  CloudAsrKeyStatus,
  CloudAsrValidationResult,
  TranscriptionEvent,
  TranscriptionMode,
  TranscriptionResult,
  UpdateCheckResult,
  UpdateDownloadChannel,
  UpdateDownloadEvent,
  UpdateDownloadRequest,
  UpdatePackageKind,
  WeixinAuthStatus
} from "../shared/types.js";

const api: AppApi = {
  startBatch: (text: string, options: DownloadOptions, outputSubfolder?: string, fileNamePrefixes?: Record<string, string>) =>
    ipcRenderer.invoke("downloads:startBatch", text, options, outputSubfolder, fileNamePrefixes),
  collectProfile: (profileText: string) => ipcRenderer.invoke("profile:collect", profileText),
  pauseDownloads: () => ipcRenderer.invoke("downloads:pause"),
  resumeDownloads: () => ipcRenderer.invoke("downloads:resume"),
  openLibrary: () => ipcRenderer.invoke("library:open"),
  getLibrarySettings: () => ipcRenderer.invoke("library:getSettings") as Promise<LibrarySettingsInfo>,
  chooseLibraryRoot: () => ipcRenderer.invoke("library:chooseRoot") as Promise<LibrarySettingsInfo | undefined>,
  resetLibraryRoot: () => ipcRenderer.invoke("library:resetRoot") as Promise<LibrarySettingsInfo>,
  openDouyinAuth: () => ipcRenderer.invoke("auth:openDouyin"),
  openWeixinAuth: () => ipcRenderer.invoke("auth:openWeixin"),
  getWeixinAuthStatus: () => ipcRenderer.invoke("auth:getWeixinStatus") as Promise<WeixinAuthStatus>,
  openProfilePage: (profileText: string) => ipcRenderer.invoke("profile:openPage", profileText),
  openTextFile: (filePath: string) => ipcRenderer.invoke("file:openText", filePath),
  transcribeVideoFolder: (mode?: TranscriptionMode, options?: CloudAsrOptions) =>
    ipcRenderer.invoke("transcription:startFolder", mode, options) as Promise<TranscriptionResult | undefined>,
  transcribeVideoFiles: (mode?: TranscriptionMode, options?: CloudAsrOptions) =>
    ipcRenderer.invoke("transcription:startFiles", mode, options) as Promise<TranscriptionResult | undefined>,
  transcribeLibraryVideoFolder: (subfolderName: string, mode?: TranscriptionMode, options?: CloudAsrOptions) =>
    ipcRenderer.invoke("transcription:startLibraryFolder", subfolderName, mode, options) as Promise<TranscriptionResult>,
  retryFailedTranscriptions: (outputPath: string, options?: CloudAsrOptions) =>
    ipcRenderer.invoke("transcription:retryFailed", outputPath, options) as Promise<TranscriptionResult>,
  getCloudAsrKeyStatus: () => ipcRenderer.invoke("transcription:getCloudKeyStatus") as Promise<CloudAsrKeyStatus>,
  validateCloudAsr: (apiKey?: string) =>
    ipcRenderer.invoke("transcription:validateCloud", apiKey) as Promise<CloudAsrValidationResult>,
  clearCloudAsrKey: () => ipcRenderer.invoke("transcription:clearCloudKey"),
  extractCopywriting: (text: string, mode?: TranscriptionMode, options?: CopywritingOptions) =>
    ipcRenderer.invoke("copywriting:extract", text, mode, options) as Promise<CopywritingResult>,
  getAgentIntegrationInfo: (customPaths?: Partial<Record<AgentTarget, string>>) =>
    ipcRenderer.invoke("agent:getIntegrationInfo", customPaths) as Promise<AgentIntegrationInfo>,
  pickAgentConfigPath: (target: AgentTarget, currentPath?: string) =>
    ipcRenderer.invoke("agent:pickConfigPath", target, currentPath) as Promise<string | undefined>,
  applyAgentIntegration: (target: AgentTarget, customConfigPath?: string, installSkill?: boolean) =>
    ipcRenderer.invoke("agent:applyIntegration", target, customConfigPath, installSkill) as Promise<AgentIntegrationApplyResult>,
  getAppInfo: () => ipcRenderer.invoke("app:getInfo") as Promise<AppMetaInfo>,
  getUpdateDownloadChannel: () => ipcRenderer.invoke("update:getChannel") as Promise<UpdateDownloadChannel>,
  setUpdateDownloadChannel: (channel: UpdateDownloadChannel) =>
    ipcRenderer.invoke("update:setChannel", channel) as Promise<UpdateDownloadChannel>,
  checkForUpdates: () => ipcRenderer.invoke("update:check") as Promise<UpdateCheckResult>,
  downloadUpdate: (request: UpdateDownloadRequest) =>
    ipcRenderer.invoke("update:download", request) as Promise<string>,
  cancelUpdateDownload: () => ipcRenderer.invoke("update:cancelDownload"),
  openDownloadedUpdate: (
    filePath: string,
    targetVersion?: string,
    autoDeleteAfterInstall?: boolean,
    packageKind?: UpdatePackageKind
  ) => ipcRenderer.invoke("update:openInstaller", filePath, targetVersion, autoDeleteAfterInstall, packageKind),
  showUpdateInFolder: (filePath: string) => ipcRenderer.invoke("update:showInFolder", filePath),
  openUpdateReleasePage: (releaseUrl?: string) => ipcRenderer.invoke("update:openReleasePage", releaseUrl),
  onDownloadEvent: (callback: (event: DownloadEvent) => void) => {
    const listener = (_: Electron.IpcRendererEvent, event: DownloadEvent) => callback(event);
    ipcRenderer.on("downloads:event", listener);
    return () => ipcRenderer.removeListener("downloads:event", listener);
  },
  onProfileCollectEvent: (callback: (event: ProfileCollectEvent) => void) => {
    const listener = (_: Electron.IpcRendererEvent, event: ProfileCollectEvent) => callback(event);
    ipcRenderer.on("profile:collectEvent", listener);
    return () => ipcRenderer.removeListener("profile:collectEvent", listener);
  },
  onTranscriptionEvent: (callback: (event: TranscriptionEvent) => void) => {
    const listener = (_: Electron.IpcRendererEvent, event: TranscriptionEvent) => callback(event);
    ipcRenderer.on("transcription:event", listener);
    return () => ipcRenderer.removeListener("transcription:event", listener);
  },
  onCopywritingEvent: (callback: (event: CopywritingEvent) => void) => {
    const listener = (_: Electron.IpcRendererEvent, event: CopywritingEvent) => callback(event);
    ipcRenderer.on("copywriting:event", listener);
    return () => ipcRenderer.removeListener("copywriting:event", listener);
  },
  onUpdateDownloadEvent: (callback: (event: UpdateDownloadEvent) => void) => {
    const listener = (_: Electron.IpcRendererEvent, event: UpdateDownloadEvent) => callback(event);
    ipcRenderer.on("update:downloadEvent", listener);
    return () => ipcRenderer.removeListener("update:downloadEvent", listener);
  }
};

contextBridge.exposeInMainWorld("shortVideoAssistant", api);
