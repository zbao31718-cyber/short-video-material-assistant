export type Platform = "douyin" | "tiktok" | "xiaohongshu" | "weixin" | "unknown";

export type AssetType = "video" | "cover" | "music";
export type TranscriptionMode = "local" | "cloud";

export interface CloudAsrOptions {
  apiKey?: string;
  exportTimeline?: boolean;
}

export interface CopywritingOptions extends CloudAsrOptions {
  keepSourceVideo?: boolean;
}

export interface CloudAsrValidationResult {
  ok: boolean;
  message: string;
}

export interface CloudAsrKeyStatus {
  saved: boolean;
}

export interface WeixinAuthStatus {
  loggedIn: boolean;
}

export type AgentTarget = "codex" | "antigravity";
export type AgentRuntimeMode = "node" | "bundled-electron";

export interface AgentTargetInfo {
  target: AgentTarget;
  label: string;
  configPath: string;
  configExists: boolean;
  configured: boolean;
  skillPath: string;
  skillInstalled: boolean;
  snippet: string;
}

export interface AgentIntegrationInfo {
  runtimeMode: AgentRuntimeMode;
  runtimeCommand: string;
  mcpServerPath: string;
  executablePath?: string;
  targets: Record<AgentTarget, AgentTargetInfo>;
}

export interface AgentIntegrationApplyResult {
  ok: boolean;
  target: AgentTarget;
  configPath: string;
  backupPath?: string;
  skillPath?: string;
  skillInstalled: boolean;
  message: string;
}

export interface AppMetaInfo {
  version: string;
  startupNotice?: string;
}

export type UpdateDownloadChannel = "mirror" | "github";
export type UpdatePackageKind = "patch" | "full";

export interface UpdateCheckResult {
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  releaseName?: string;
  releaseNotes?: string;
  publishedAt?: string;
  releaseUrl: string;
  assetName?: string;
  assetSize?: number;
  downloadUrl?: string;
  assetSha256?: string;
  patchAssetName?: string;
  patchAssetSize?: number;
  patchDownloadUrl?: string;
  patchSha256?: string;
  recommendedKind?: UpdatePackageKind;
  downloadChannel: UpdateDownloadChannel;
}

export interface UpdateDownloadRequest {
  downloadUrl: string;
  suggestedFileName?: string;
  expectedSha256?: string;
  channel?: UpdateDownloadChannel;
  packageKind?: UpdatePackageKind;
}

export interface UpdateDownloadEvent {
  phase: "idle" | "downloading" | "verifying" | "done" | "cancelled" | "failed";
  progress: number;
  downloadedBytes: number;
  totalBytes: number;
  speedBytesPerSec?: number;
  etaSeconds?: number;
  threads?: number;
  channelLabel?: string;
  packageKind?: UpdatePackageKind;
  filePath?: string;
  message: string;
}

export interface ParsedShare {
  id: string;
  platform: Platform;
  sourceUrl: string;
  resolvedUrl: string;
  awemeId?: string;
  title: string;
  description: string;
  author?: string;
  coverUrl?: string;
  musicUrl?: string;
  videoUrl?: string;
  downloadHeaders?: Record<string, string>;
  rawText?: string;
  warnings: string[];
}

export interface DownloadOptions {
  video: boolean;
  cover: boolean;
  music: boolean;
}

export interface DownloadTask {
  id: string;
  sourceUrl: string;
  platform: Platform;
  title: string;
  status: "queued" | "parsing" | "downloading" | "done" | "failed";
  progress: number;
  message?: string;
  files: Partial<Record<AssetType, string>>;
  createdAt: string;
}

export interface DownloadEvent {
  task: DownloadTask;
}

export interface ProfileVideoItem {
  id: string;
  sourceUrl: string;
  title: string;
  description?: string;
  platform: Platform;
}

export interface ProfileCollectEvent {
  phase: "opening" | "collecting" | "parsing" | "done" | "failed";
  progress: number;
  message: string;
  collectedCount: number;
}

export interface ProfileBatchResult {
  profileUrl: string;
  profileName?: string;
  items: ProfileVideoItem[];
  collectedCount: number;
  totalCount?: number;
  filteredCount?: number;
  tasks: DownloadTask[];
  warnings: string[];
}

export interface TranscriptionEvent {
  phase: "idle" | "scanning" | "transcribing" | "done" | "failed";
  progress: number;
  message: string;
  currentIndex: number;
  total: number;
  outputPath?: string;
}

export interface TranscriptionResult {
  outputPath: string;
  timelineOutputPath?: string;
  total: number;
  completed: number;
  failed: number;
}

export interface CopywritingEvent {
  phase: "idle" | "downloading" | "transcribing" | "done" | "failed";
  progress: number;
  message: string;
  currentIndex: number;
  total: number;
  outputPath?: string;
  folderPath?: string;
}

export interface CopywritingResult {
  outputPath: string;
  timelineOutputPath?: string;
  folderPath: string;
  total: number;
  completed: number;
  failed: number;
}

export interface LibraryInfo {
  root: string;
  videos: string;
  covers: string;
  music: string;
}

export interface LibrarySettingsInfo {
  activeRoot: string;
  videosDir: string;
  defaultRoot: string;
  customRoot?: string;
  isCustom: boolean;
  fallbackWarning?: string;
}

export interface AppApi {
  startBatch: (
    text: string,
    options: DownloadOptions,
    outputSubfolder?: string,
    fileNamePrefixes?: Record<string, string>
  ) => Promise<DownloadTask[]>;
  collectProfile: (profileText: string) => Promise<ProfileBatchResult>;
  pauseDownloads: () => Promise<void>;
  resumeDownloads: () => Promise<void>;
  openLibrary: () => Promise<void>;
  getLibrarySettings: () => Promise<LibrarySettingsInfo>;
  chooseLibraryRoot: () => Promise<LibrarySettingsInfo | undefined>;
  resetLibraryRoot: () => Promise<LibrarySettingsInfo>;
  openDouyinAuth: () => Promise<void>;
  openWeixinAuth: () => Promise<void>;
  getWeixinAuthStatus: () => Promise<WeixinAuthStatus>;
  openProfilePage: (profileText: string) => Promise<void>;
  openTextFile: (filePath: string) => Promise<void>;
  transcribeVideoFolder: (mode?: TranscriptionMode, options?: CloudAsrOptions) => Promise<TranscriptionResult | undefined>;
  transcribeVideoFiles: (mode?: TranscriptionMode, options?: CloudAsrOptions) => Promise<TranscriptionResult | undefined>;
  transcribeLibraryVideoFolder: (subfolderName: string, mode?: TranscriptionMode, options?: CloudAsrOptions) => Promise<TranscriptionResult>;
  retryFailedTranscriptions: (outputPath: string, options?: CloudAsrOptions) => Promise<TranscriptionResult>;
  getCloudAsrKeyStatus: () => Promise<CloudAsrKeyStatus>;
  validateCloudAsr: (apiKey?: string) => Promise<CloudAsrValidationResult>;
  clearCloudAsrKey: () => Promise<void>;
  extractCopywriting: (text: string, mode?: TranscriptionMode, options?: CopywritingOptions) => Promise<CopywritingResult>;
  getAgentIntegrationInfo: (customPaths?: Partial<Record<AgentTarget, string>>) => Promise<AgentIntegrationInfo>;
  pickAgentConfigPath: (target: AgentTarget, currentPath?: string) => Promise<string | undefined>;
  applyAgentIntegration: (
    target: AgentTarget,
    customConfigPath?: string,
    installSkill?: boolean
  ) => Promise<AgentIntegrationApplyResult>;
  getAppInfo: () => Promise<AppMetaInfo>;
  getUpdateDownloadChannel: () => Promise<UpdateDownloadChannel>;
  setUpdateDownloadChannel: (channel: UpdateDownloadChannel) => Promise<UpdateDownloadChannel>;
  checkForUpdates: () => Promise<UpdateCheckResult>;
  downloadUpdate: (request: UpdateDownloadRequest) => Promise<string>;
  cancelUpdateDownload: () => Promise<void>;
  openDownloadedUpdate: (
    filePath: string,
    targetVersion?: string,
    autoDeleteAfterInstall?: boolean,
    packageKind?: UpdatePackageKind
  ) => Promise<void>;
  showUpdateInFolder: (filePath: string) => Promise<void>;
  openUpdateReleasePage: (releaseUrl?: string) => Promise<void>;
  onDownloadEvent: (callback: (event: DownloadEvent) => void) => () => void;
  onProfileCollectEvent: (callback: (event: ProfileCollectEvent) => void) => () => void;
  onTranscriptionEvent: (callback: (event: TranscriptionEvent) => void) => () => void;
  onCopywritingEvent: (callback: (event: CopywritingEvent) => void) => () => void;
  onUpdateDownloadEvent: (callback: (event: UpdateDownloadEvent) => void) => () => void;
}
