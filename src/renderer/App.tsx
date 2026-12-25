import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowUpCircle,
  CheckCircle2,
  Cloud,
  Copy,
  Download,
  ExternalLink,
  FileText,
  FileVideo2,
  FolderOpen,
  HardDrive,
  KeyRound,
  PauseCircle,
  PlayCircle,
  Plug,
  RefreshCw,
  RotateCcw,
  Search,
  Settings2,
  ShieldCheck,
  Trash2,
  UserRound,
  X,
  XCircle
} from "lucide-react";
import type {
  AgentIntegrationInfo,
  AgentTarget,
  CopywritingEvent,
  DownloadOptions,
  DownloadTask,
  LibrarySettingsInfo,
  ProfileCollectEvent,
  ProfileVideoItem,
  TranscriptionEvent,
  TranscriptionMode,
  TranscriptionResult,
  UpdateCheckResult,
  UpdateDownloadChannel,
  UpdateDownloadEvent,
  UpdatePackageKind
} from "../shared/types";

const sampleText = "粘贴短视频平台分享文案或链接（可一次粘贴多条，每行一个），例如：https://v.douyin.com/xxxx/";
const profileSample = "粘贴抖音或小红书复制的整段博主主页分享文案，例如：https://v.douyin.com/xxxx/";
const copywritingSample = "粘贴短视频平台分享文案或链接（可一次粘贴多条，每行一个），例如：https://v.douyin.com/xxxx/";
const videoOnlyOptions: DownloadOptions = { video: true, cover: false, music: false };
type CloudConnectionState = "idle" | "checking" | "connected" | "failed";
type SettingsTab = "library" | "auth" | "agent" | "about";

export default function App() {
  const [input, setInput] = useState("");
  const [batchTaskIds, setBatchTaskIds] = useState<string[]>([]);
  const [copywritingInput, setCopywritingInput] = useState("");
  const [copywritingBusy, setCopywritingBusy] = useState(false);
  const [copywritingKeepSourceVideo, setCopywritingKeepSourceVideo] = useState(false);
  const [copywritingDone, setCopywritingDone] = useState<{ outputPath: string; message: string } | undefined>();
  const [copywritingProgress, setCopywritingProgress] = useState<CopywritingEvent>({
    phase: "idle",
    progress: 0,
    message: "粘贴分享文案后可自动下载并提取文字",
    currentIndex: 0,
    total: 0
  });
  const [profileText, setProfileText] = useState("");
  const [profileName, setProfileName] = useState("");
  const [profileItems, setProfileItems] = useState<ProfileVideoItem[]>([]);
  const [selectedProfileItemIds, setSelectedProfileItemIds] = useState<Set<string>>(new Set());
  const [profileWorkTotal, setProfileWorkTotal] = useState(0);
  const [profileFilteredCount, setProfileFilteredCount] = useState(0);
  const [profileTaskIds, setProfileTaskIds] = useState<string[]>([]);
  const [profileAutoDownload, setProfileAutoDownload] = useState(false);
  const [profileAutoTranscribe, setProfileAutoTranscribe] = useState(false);
  const [profileAutoTranscribeBatchKey, setProfileAutoTranscribeBatchKey] = useState("");
  const [profileListOpen, setProfileListOpen] = useState(false);
  const [profileProgress, setProfileProgress] = useState<ProfileCollectEvent>({
    phase: "done",
    progress: 0,
    message: "等待读取主页作品",
    collectedCount: 0
  });
  const [tasks, setTasks] = useState<Record<string, DownloadTask>>({});
  const [busy, setBusy] = useState(false);
  const [profileBusy, setProfileBusy] = useState(false);
  const [downloadsPaused, setDownloadsPaused] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [transcriptionMode, setTranscriptionMode] = useState<TranscriptionMode>("local");
  const [cloudExportTimeline, setCloudExportTimeline] = useState(false);
  const [cloudSettingsOpen, setCloudSettingsOpen] = useState(false);
  const [cloudApiKey, setCloudApiKey] = useState("");
  const [cloudKeySaved, setCloudKeySaved] = useState(false);
  const [cloudConnection, setCloudConnection] = useState<{ state: CloudConnectionState; message: string }>({
    state: "idle",
    message: "请输入 API Key 后验证连接"
  });
  const [transcriptionProgress, setTranscriptionProgress] = useState<TranscriptionEvent>({
    phase: "idle",
    progress: 0,
    message: "选择视频或文件夹后会生成一个 txt 文本",
    currentIndex: 0,
    total: 0
  });
  const [lastTranscriptionRun, setLastTranscriptionRun] = useState<
    (TranscriptionResult & { mode: TranscriptionMode }) | undefined
  >();
  const [notice, setNotice] = useState("");
  const [weixinAuthLoggedIn, setWeixinAuthLoggedIn] = useState(false);
  const [weixinAuthOpening, setWeixinAuthOpening] = useState(false);
  const weixinAuthLoggedInRef = useRef(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>("library");
  const [librarySettings, setLibrarySettings] = useState<LibrarySettingsInfo | undefined>();
  const [libraryLoading, setLibraryLoading] = useState(false);
  const [libraryBusy, setLibraryBusy] = useState(false);
  const [libraryFeedback, setLibraryFeedback] = useState<{ tone: "idle" | "success" | "error"; message: string }>({
    tone: "idle",
    message: ""
  });
  const [agentTarget, setAgentTarget] = useState<AgentTarget>("codex");
  const [agentInfo, setAgentInfo] = useState<AgentIntegrationInfo | undefined>();
  const [agentCustomPaths, setAgentCustomPaths] = useState<Partial<Record<AgentTarget, string>>>({});
  const [agentInstallSkill, setAgentInstallSkill] = useState(true);
  const [agentLoading, setAgentLoading] = useState(false);
  const [agentApplying, setAgentApplying] = useState(false);
  const [agentFeedback, setAgentFeedback] = useState<{ tone: "idle" | "success" | "error"; message: string }>({
    tone: "idle",
    message: ""
  });
  const [appVersion, setAppVersion] = useState("");
  const [updateChannel, setUpdateChannel] = useState<UpdateDownloadChannel>("mirror");
  const [updateChecking, setUpdateChecking] = useState(false);
  const [updateCheckResult, setUpdateCheckResult] = useState<UpdateCheckResult | undefined>();
  const [updateCheckError, setUpdateCheckError] = useState("");
  const [updateAutoDeleteInstaller, setUpdateAutoDeleteInstaller] = useState(true);
  const [updateInstalling, setUpdateInstalling] = useState(false);
  const [updateDownload, setUpdateDownload] = useState<UpdateDownloadEvent>({
    phase: "idle",
    progress: 0,
    downloadedBytes: 0,
    totalBytes: 0,
    message: ""
  });
  const isUpdateActive = updateDownload.phase === "downloading" || updateDownload.phase === "verifying";

  const allTasks = Object.values(tasks);
  const batchTasks = batchTaskIds.map((id) => tasks[id]).filter(Boolean);
  const batchDoneCount = batchTasks.filter((task) => task.status === "done").length;
  const batchFailedCount = batchTasks.filter((task) => task.status === "failed").length;
  const firstBatchFailure = batchTasks.find((task) => task.status === "failed");
  const batchFinishedCount = batchDoneCount + batchFailedCount;
  const batchTotalCount = batchTaskIds.length;
  const isBatchComplete = batchTotalCount > 0 && batchFinishedCount >= batchTotalCount;
  const activeBatchTask =
    batchTasks.find((task) => task.status === "parsing") ||
    batchTasks.find((task) => task.status === "downloading") ||
    batchTasks.find((task) => task.status === "queued");
  const activeBatchIndex = activeBatchTask ? batchTaskIds.indexOf(activeBatchTask.id) + 1 : Math.min(batchFinishedCount + 1, batchTotalCount);
  const batchDownloadProgress = calculateTaskProgress(batchTasks);
  const batchProgressLabel = isBatchComplete ? "下载完成" : activeBatchTask?.status === "parsing" ? "正在解析第" : "正在下载第";
  const batchStatusMessage = isBatchComplete
    ? `下载完成：成功 ${batchDoneCount} 个，失败/停止 ${batchFailedCount} 个`
    : batchTotalCount > 0
      ? activeBatchTask?.message || "下载任务处理中"
      : "素材库已准备好";
  const profileTasks = profileTaskIds.map((id) => tasks[id]).filter(Boolean);
  const profileDoneCount = profileTasks.filter((task) => task.status === "done").length;
  const profileFailedCount = profileTasks.filter((task) => task.status === "failed").length;
  const failedProfileTasks = profileTasks.filter((task) => task.status === "failed");
  const profileFinishedCount = profileDoneCount + profileFailedCount;
  const profileTotalCount = profileTaskIds.length;
  const isProfileDownloadComplete = profileTotalCount > 0 && profileFinishedCount >= profileTotalCount;
  const profileDownloadProgress = calculateTaskProgress(profileTasks);
  const activeProfileTask =
    profileTasks.find((task) => task.status === "parsing") ||
    profileTasks.find((task) => task.status === "downloading") ||
    profileTasks.find((task) => task.status === "queued");
  const activeProfileIndex = activeProfileTask ? profileTaskIds.indexOf(activeProfileTask.id) + 1 : Math.min(profileFinishedCount + 1, profileTotalCount);
  const profileDownloadLabel = isProfileDownloadComplete
    ? "下载完成"
    : activeProfileTask?.status === "parsing"
      ? `正在解析第 ${activeProfileIndex} / ${profileTotalCount} 个`
      : activeProfileTask?.status === "queued"
        ? `等待下载第 ${activeProfileIndex} / ${profileTotalCount} 个`
        : `正在下载第 ${activeProfileIndex || profileFinishedCount} / ${profileTotalCount} 个`;
  const profileBatchKey = profileTaskIds.length > 0 ? `${profileName || "未命名博主"}::${profileTaskIds.join("|")}` : "";
  const selectedProfileItems = profileItems.filter((item) => selectedProfileItemIds.has(item.id));
  const selectedProfileCount = selectedProfileItems.length;
  const allProfileItemsSelected = profileItems.length > 0 && selectedProfileCount === profileItems.length;

  useEffect(() => {
    const offDownloads = window.shortVideoAssistant.onDownloadEvent((event) => {
      setTasks((current) => ({ ...current, [event.task.id]: event.task }));
    });
    const offProfile = window.shortVideoAssistant.onProfileCollectEvent((event) => {
      setProfileProgress(event);
    });
    const offTranscription = window.shortVideoAssistant.onTranscriptionEvent((event) => {
      setTranscriptionProgress(event);
      setTranscribing(event.phase === "scanning" || event.phase === "transcribing");
    });
    const offCopywriting = window.shortVideoAssistant.onCopywritingEvent((event) => {
      setCopywritingProgress(event);
      setCopywritingBusy(event.phase === "downloading" || event.phase === "transcribing");
    });
    const offUpdateDownload = window.shortVideoAssistant.onUpdateDownloadEvent((event) => {
      setUpdateDownload(event);
    });
    return () => {
      offDownloads();
      offProfile();
      offTranscription();
      offCopywriting();
      offUpdateDownload();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      window.shortVideoAssistant.getAppInfo().catch(() => undefined),
      window.shortVideoAssistant.getLibrarySettings().catch(() => undefined),
      window.shortVideoAssistant.getUpdateDownloadChannel().catch(() => undefined)
    ]).then(([info, library, channel]) => {
      if (cancelled) {
        return;
      }
      if (info?.version) {
        setAppVersion(info.version);
      }
      if (library) {
        setLibrarySettings(library);
      }
      if (channel) {
        setUpdateChannel(channel);
      }
      if (info?.startupNotice) {
        setNotice(info.startupNotice);
      } else if (library?.fallbackWarning) {
        setNotice(library.fallbackWarning);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!notice) {
      return;
    }
    const timer = window.setTimeout(() => setNotice(""), 6000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") {
        return;
      }
      if (settingsOpen) {
        if (!isUpdateActive && !agentApplying && !libraryBusy) {
          setSettingsOpen(false);
        }
      } else if (cloudSettingsOpen) {
        handleCloseCloudSettings();
      } else if (copywritingDone) {
        setCopywritingDone(undefined);
      } else if (profileListOpen) {
        setProfileListOpen(false);
      }
    };
    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, [
    settingsOpen,
    updateDownload.phase,
    agentApplying,
    libraryBusy,
    cloudSettingsOpen,
    copywritingDone,
    profileListOpen,
    cloudApiKey,
    cloudKeySaved,
    cloudConnection.state
  ]);

  useEffect(() => {
    let cancelled = false;
    const syncWeixinAuthStatus = async (notifyOnLogin: boolean) => {
      try {
        const status = await window.shortVideoAssistant.getWeixinAuthStatus();
        if (cancelled) {
          return;
        }
        const wasLoggedIn = weixinAuthLoggedInRef.current;
        weixinAuthLoggedInRef.current = status.loggedIn;
        setWeixinAuthLoggedIn(status.loggedIn);
        if (notifyOnLogin && !wasLoggedIn && status.loggedIn) {
          setNotice("视频号授权成功，现在可以粘贴视频号链接下载或提取文案了");
        }
      } catch {
        // Ignore transient status check failures.
      }
    };

    void syncWeixinAuthStatus(false);
    const handleFocus = () => {
      void syncWeixinAuthStatus(true);
    };
    window.addEventListener("focus", handleFocus);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", handleFocus);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const restoreCloudConnection = async () => {
      try {
        const status = await window.shortVideoAssistant.getCloudAsrKeyStatus();
        if (cancelled || !status.saved) {
          return;
        }
        setCloudKeySaved(true);
        setCloudConnection({ state: "checking", message: "正在验证已安全保存的 API Key..." });
        const result = await window.shortVideoAssistant.validateCloudAsr();
        if (!cancelled) {
          setCloudConnection({
            state: result.ok ? "connected" : "failed",
            message: result.ok ? "已连接，API Key 已由系统安全保存" : result.message || "已保存的 API Key 连接失败"
          });
        }
      } catch (error) {
        if (!cancelled) {
          setCloudConnection({
            state: "failed",
            message: error instanceof Error ? error.message : "读取已保存的 API Key 失败"
          });
        }
      }
    };
    void restoreCloudConnection();
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleDownload() {
    setBusy(true);
    setBatchTaskIds([]);
    setNotice("已开始下载");
    try {
      const started = await window.shortVideoAssistant.startBatch(input, videoOnlyOptions);
      setBatchTaskIds(started.map((task) => task.id));
      mergeTasks(started);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "下载启动失败");
    } finally {
      setBusy(false);
    }
  }

  async function handleProfileCollect() {
    setProfileBusy(true);
    setProfileItems([]);
    setSelectedProfileItemIds(new Set());
    setProfileWorkTotal(0);
    setProfileFilteredCount(0);
    setProfileTaskIds([]);
    setProfileName("");
    setProfileListOpen(false);
    setProfileAutoTranscribeBatchKey("");
    setProfileProgress({ phase: "opening", progress: 3, message: "准备打开博主主页", collectedCount: 0 });
    setNotice("正在读取博主主页作品");
    try {
      const result = await window.shortVideoAssistant.collectProfile(profileText);
      const totalCount = result.totalCount || result.items.length;
      const filteredCount = result.filteredCount || 0;
      const doneMessage =
        result.items.length && result.warnings.length > 0
          ? result.warnings[0]
          : filteredCount > 0
            ? `读取完成，共 ${totalCount} 条作品，已过滤 ${filteredCount} 条非视频，视频 ${result.items.length} 条`
            : `读取完成，共 ${result.items.length} 条作品`;
      setProfileItems(result.items);
      setSelectedProfileItemIds(new Set(result.items.map((item) => item.id)));
      setProfileWorkTotal(totalCount);
      setProfileFilteredCount(filteredCount);
      setProfileName(result.profileName || "未命名博主");
      setProfileProgress({
        phase: result.items.length ? "done" : "failed",
        progress: 100,
        message: result.items.length ? doneMessage : result.warnings[0] || "没有读取到作品",
        collectedCount: result.items.length
      });
      if (result.items.length > 0) {
        const nextProfileName = result.profileName || "未命名博主";
        setProfileListOpen(!profileAutoDownload);
        setNotice(profileAutoDownload ? `${doneMessage}，已按设置自动开始下载` : `${doneMessage}，可在弹窗确认后下载全部`);
        if (profileAutoDownload) {
          try {
            await startProfileDownload(result.items, nextProfileName);
          } catch (error) {
            setNotice(error instanceof Error ? error.message : "下载启动失败");
          }
        }
      } else {
        setNotice("没有读取到作品");
      }
    } catch (error) {
      const text = error instanceof Error ? error.message : "主页读取失败";
      setProfileProgress({ phase: "failed", progress: 100, message: text, collectedCount: 0 });
      setNotice(text);
    } finally {
      setProfileBusy(false);
    }
  }

  async function handleProfileDownload() {
    if (selectedProfileItems.length === 0) {
      setNotice(profileItems.length === 0 ? "请先读取博主主页作品" : "请至少选择一条要下载的作品");
      return;
    }

    setProfileBusy(true);
    try {
      await startProfileDownload(selectedProfileItems, profileName || "未命名博主");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "下载启动失败");
    } finally {
      setProfileBusy(false);
    }
  }

  async function startProfileDownload(items: ProfileVideoItem[], folderName: string) {
    if (items.length === 0) {
      setNotice("请先读取博主主页作品");
      return;
    }
    if (profileAutoTranscribe && transcriptionMode === "cloud" && cloudConnection.state !== "connected") {
      setCloudSettingsOpen(true);
      setNotice("请先输入 API Key 并验证云端连接，再开始下载后批量转文本");
      return;
    }

    setProfileAutoTranscribeBatchKey("");
    setNotice("主页作品已开始下载");
    const fileNamePrefixes = createProfileFileNamePrefixes(items);
    const started = await window.shortVideoAssistant.startBatch(
      items.map((item) => item.sourceUrl).join("\n"),
      videoOnlyOptions,
      folderName,
      fileNamePrefixes
    );
    setProfileTaskIds(started.map((task) => task.id));
    mergeTasks(started);
    setNotice(`开始下载 ${started.length} 条作品，保存到博主文件夹：${folderName}`);
  }

  async function handleTranscribeProfileDownloads() {
    const folderName = profileName || "未命名博主";
    setTranscribing(true);
    setTranscriptionProgress({
      phase: "scanning",
      progress: 1,
      message: `正在准备转换「${folderName}」文件夹里的视频`,
      currentIndex: 0,
      total: 0
    });
    setNotice(`主页视频已下载完成，正在使用${transcriptionMode === "cloud" ? "云端算力" : "本地模式"}批量转文本`);
    try {
      const result = await window.shortVideoAssistant.transcribeLibraryVideoFolder(
        folderName,
        transcriptionMode,
        transcriptionMode === "cloud" ? { apiKey: cloudApiKey.trim(), exportTimeline: cloudExportTimeline } : undefined
      );
      setLastTranscriptionRun({ ...result, mode: transcriptionMode });
      setNotice(
        `主页视频转文本完成：成功 ${result.completed} 个，失败 ${result.failed} 个，结果已保存：${result.outputPath}${result.timelineOutputPath ? `，时间轴文案：${result.timelineOutputPath}` : ""}`
      );
    } catch (error) {
      const text = error instanceof Error ? error.message : "主页视频转文本失败";
      setTranscriptionProgress({
        phase: "failed",
        progress: 100,
        message: text,
        currentIndex: 0,
        total: 0
      });
      setNotice(text);
    } finally {
      setTranscribing(false);
    }
  }

  async function handleRetryFailedProfileDownloads() {
    if (failedProfileTasks.length === 0) {
      setNotice("当前没有失败的视频需要重试");
      return;
    }

    setProfileBusy(true);
    setNotice(`正在重试 ${failedProfileTasks.length} 个失败视频`);
    try {
      const folderName = profileName || "未命名博主";
      const failedIds = new Set(failedProfileTasks.map((task) => task.id));
      const failedItems = failedProfileTasks.map((task) => {
        return profileItems.find((item) => item.sourceUrl === task.sourceUrl) || {
          id: task.id,
          sourceUrl: task.sourceUrl,
          title: task.title,
          platform: task.platform
        };
      });
      const started = await window.shortVideoAssistant.startBatch(
        failedProfileTasks.map((task) => task.sourceUrl).join("\n"),
        videoOnlyOptions,
        folderName,
        createProfileFileNamePrefixes(failedItems)
      );
      setProfileTaskIds((current) => [...current.filter((taskId) => !failedIds.has(taskId)), ...started.map((task) => task.id)]);
      mergeTasks(started);
      setNotice(`已重新下载 ${started.length} 个失败视频，保存到博主文件夹：${folderName}`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "重试下载失败");
    } finally {
      setProfileBusy(false);
    }
  }

  async function handlePauseDownloads() {
    await window.shortVideoAssistant.pauseDownloads();
    setDownloadsPaused(true);
    setNotice("已暂停后续下载，当前正在下载的任务完成后会停住");
  }

  async function handleResumeDownloads() {
    await window.shortVideoAssistant.resumeDownloads();
    setDownloadsPaused(false);
    setNotice("已继续下载");
  }

  async function handleOpenProfilePage() {
    if (!profileText.trim()) {
      setNotice("请先粘贴博主主页分享链接");
      return;
    }
    try {
      await window.shortVideoAssistant.openProfilePage(profileText);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "打开博主主页失败");
    }
  }

  async function handleOpenDouyinAuth() {
    try {
      await window.shortVideoAssistant.openDouyinAuth();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "打开抖音授权页面失败");
    }
  }

  async function handleOpenWeixinAuth() {
    setWeixinAuthOpening(true);
    try {
      await window.shortVideoAssistant.openWeixinAuth();
      setNotice("请在弹出的腾讯元宝窗口完成登录，登录成功后关闭窗口即可下载视频号视频");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "打开视频号授权页面失败");
    } finally {
      setWeixinAuthOpening(false);
    }
  }

  async function handleOpenLibrary() {
    try {
      await window.shortVideoAssistant.openLibrary();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "打开素材库失败");
    }
  }

  async function refreshLibrarySettings() {
    setLibraryLoading(true);
    try {
      const info = await window.shortVideoAssistant.getLibrarySettings();
      setLibrarySettings(info);
    } catch (error) {
      setLibraryFeedback({
        tone: "error",
        message: error instanceof Error ? error.message : "读取素材库位置失败"
      });
    } finally {
      setLibraryLoading(false);
    }
  }

  async function handleChooseLibraryRoot() {
    setLibraryBusy(true);
    setLibraryFeedback({ tone: "idle", message: "" });
    try {
      const updated = await window.shortVideoAssistant.chooseLibraryRoot();
      if (!updated) {
        return;
      }
      setLibrarySettings(updated);
      const message = updated.isCustom
        ? "已更新素材库默认位置，立即生效（原文件夹内已有素材不受影响）。"
        : "已设置为系统默认素材库位置。";
      setLibraryFeedback({ tone: "success", message });
      setNotice(message);
    } catch (error) {
      const message = error instanceof Error ? error.message : "更改素材库位置失败";
      setLibraryFeedback({ tone: "error", message });
    } finally {
      setLibraryBusy(false);
    }
  }

  async function handleResetLibraryRoot() {
    setLibraryBusy(true);
    setLibraryFeedback({ tone: "idle", message: "" });
    try {
      const updated = await window.shortVideoAssistant.resetLibraryRoot();
      setLibrarySettings(updated);
      const message = "已恢复为系统默认素材库位置，原自定义文件夹里的已有素材不会被删除。";
      setLibraryFeedback({ tone: "success", message });
      setNotice(message);
    } catch (error) {
      const message = error instanceof Error ? error.message : "恢复默认位置失败";
      setLibraryFeedback({ tone: "error", message });
    } finally {
      setLibraryBusy(false);
    }
  }

  async function refreshAgentIntegration(customPaths?: Partial<Record<AgentTarget, string>>) {
    setAgentLoading(true);
    try {
      const info = await window.shortVideoAssistant.getAgentIntegrationInfo(customPaths ?? agentCustomPaths);
      setAgentInfo(info);
    } catch (error) {
      setAgentFeedback({
        tone: "error",
        message: error instanceof Error ? error.message : "探测智能体配置路径失败"
      });
    } finally {
      setAgentLoading(false);
    }
  }

  async function handleOpenSettings(initialTab?: SettingsTab) {
    const targetTab: SettingsTab = initialTab ?? (isUpdateActive ? "about" : "library");
    setSettingsTab(targetTab);
    setSettingsOpen(true);
    setLibraryFeedback({ tone: "idle", message: "" });
    setAgentFeedback({ tone: "idle", message: "" });
    if (targetTab === "library") {
      await refreshLibrarySettings();
    } else if (targetTab === "agent") {
      await refreshAgentIntegration(agentCustomPaths);
    } else if (targetTab === "about" && !updateCheckResult && !updateChecking && !isUpdateActive) {
      await runUpdateCheck();
    }
  }

  async function handleSelectSettingsTab(tab: SettingsTab) {
    setSettingsTab(tab);
    if (tab === "library") {
      setLibraryFeedback({ tone: "idle", message: "" });
      await refreshLibrarySettings();
    } else if (tab === "agent") {
      setAgentFeedback({ tone: "idle", message: "" });
      await refreshAgentIntegration(agentCustomPaths);
    } else if (tab === "about") {
      if (!updateCheckResult && !updateChecking && !isUpdateActive) {
        await runUpdateCheck();
      }
    }
  }

  async function handlePickAgentConfigPath() {
    const currentPath = agentCustomPaths[agentTarget] || agentInfo?.targets[agentTarget]?.configPath;
    try {
      const picked = await window.shortVideoAssistant.pickAgentConfigPath(agentTarget, currentPath);
      if (!picked) {
        return;
      }
      const nextPaths = { ...agentCustomPaths, [agentTarget]: picked };
      setAgentCustomPaths(nextPaths);
      setAgentFeedback({ tone: "idle", message: "" });
      await refreshAgentIntegration(nextPaths);
    } catch (error) {
      setAgentFeedback({
        tone: "error",
        message: error instanceof Error ? error.message : "选择配置文件路径失败"
      });
    }
  }

  async function handleApplyAgentIntegration() {
    const customPath = agentCustomPaths[agentTarget] || agentInfo?.targets[agentTarget]?.configPath;
    setAgentApplying(true);
    setAgentFeedback({ tone: "idle", message: "" });
    try {
      const result = await window.shortVideoAssistant.applyAgentIntegration(agentTarget, customPath, agentInstallSkill);
      await refreshAgentIntegration(agentCustomPaths);
      setAgentFeedback({ tone: "success", message: result.message });
      setNotice(result.message);
    } catch (error) {
      const message = error instanceof Error ? error.message : "写入智能体配置失败";
      setAgentFeedback({ tone: "error", message });
    } finally {
      setAgentApplying(false);
    }
  }

  async function handleCopyAgentSnippet() {
    const snippet = agentInfo?.targets[agentTarget]?.snippet;
    if (!snippet) {
      return;
    }
    try {
      await navigator.clipboard.writeText(snippet);
      const label = agentTarget === "codex" ? "Codex" : "Antigravity";
      setAgentFeedback({ tone: "success", message: `已复制 ${label} 配置代码，可直接粘贴到你的智能体配置文件中。` });
    } catch {
      setAgentFeedback({ tone: "error", message: "复制失败，请手动选中下方代码复制。" });
    }
  }

  async function runUpdateCheck() {
    setUpdateChecking(true);
    setUpdateCheckError("");
    try {
      const result = await window.shortVideoAssistant.checkForUpdates();
      setUpdateCheckResult(result);
      if (result.currentVersion) {
        setAppVersion(result.currentVersion);
      }
      if (result.downloadChannel) {
        setUpdateChannel(result.downloadChannel);
      }
    } catch (error) {
      setUpdateCheckError(error instanceof Error ? error.message : "检查更新失败，请检查网络后重试");
    } finally {
      setUpdateChecking(false);
    }
  }

  async function handleChangeUpdateChannel(channel: UpdateDownloadChannel) {
    if (isUpdateActive || updateInstalling || channel === updateChannel) {
      return;
    }
    setUpdateChannel(channel);
    try {
      const saved = await window.shortVideoAssistant.setUpdateDownloadChannel(channel);
      setUpdateChannel(saved);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "保存下载通道设置失败");
    }
  }

  async function handleDownloadUpdate(kind?: UpdatePackageKind) {
    if (!updateCheckResult) {
      return;
    }
    const targetKind: UpdatePackageKind =
      kind ?? (updateCheckResult.recommendedKind === "patch" && updateCheckResult.patchDownloadUrl ? "patch" : "full");
    const downloadUrl =
      targetKind === "patch" ? updateCheckResult.patchDownloadUrl : updateCheckResult.downloadUrl;
    const suggestedFileName =
      targetKind === "patch" ? updateCheckResult.patchAssetName : updateCheckResult.assetName;
    const expectedSha256 =
      targetKind === "patch" ? updateCheckResult.patchSha256 : updateCheckResult.assetSha256;
    const totalBytes =
      (targetKind === "patch" ? updateCheckResult.patchAssetSize : updateCheckResult.assetSize) || 0;

    if (!downloadUrl) {
      return;
    }

    setUpdateCheckError("");
    setUpdateDownload({
      phase: "downloading",
      progress: 0,
      downloadedBytes: 0,
      totalBytes,
      packageKind: targetKind,
      message: `正在准备下载${targetKind === "patch" ? "增量更新包" : "完整安装包"}...`
    });
    try {
      const filePath = await window.shortVideoAssistant.downloadUpdate({
        downloadUrl,
        suggestedFileName,
        expectedSha256,
        channel: updateChannel,
        packageKind: targetKind
      });
      setNotice(`${targetKind === "patch" ? "增量更新包" : "新版安装包"}已下载并校验完成：${filePath}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : "下载更新包失败";
      if (!message.includes("已取消")) {
        setNotice(message);
      }
    }
  }

  async function handleCancelUpdateDownload() {
    try {
      await window.shortVideoAssistant.cancelUpdateDownload();
    } catch {
      // Cancel always unlocks local UI cleanly even if IPC fails.
      setUpdateDownload({
        phase: "cancelled",
        progress: 0,
        downloadedBytes: 0,
        totalBytes: 0,
        message: "已取消下载更新包"
      });
    }
  }

  async function handleInstallDownloadedUpdate() {
    if (!updateDownload.filePath) {
      return;
    }
    setUpdateInstalling(true);
    setUpdateCheckError("");
    try {
      await window.shortVideoAssistant.openDownloadedUpdate(
        updateDownload.filePath,
        updateCheckResult?.latestVersion,
        updateAutoDeleteInstaller,
        updateDownload.packageKind
      );
      setNotice(
        updateDownload.packageKind === "patch"
          ? "正在应用增量更新，软件将自动重启进入新版本"
          : "正在启动新版安装程序，当前软件即将退出以便完成覆盖安装"
      );
    } catch (error) {
      setUpdateCheckError(error instanceof Error ? error.message : "启动更新失败");
      setUpdateInstalling(false);
    }
  }

  async function handleShowUpdateInFolder() {
    if (!updateDownload.filePath) {
      return;
    }
    try {
      await window.shortVideoAssistant.showUpdateInFolder(updateDownload.filePath);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "打开文件夹失败");
    }
  }

  async function handleOpenUpdateReleasePage() {
    try {
      await window.shortVideoAssistant.openUpdateReleasePage(updateCheckResult?.releaseUrl);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "打开 GitHub 发布页失败");
    }
  }

  function handleSelectCloudMode() {
    setTranscriptionMode("cloud");
    if (cloudConnection.state !== "connected") {
      setCloudSettingsOpen(true);
    }
  }

  function handleCloseCloudSettings() {
    if (!cloudApiKey.trim() && !cloudKeySaved && cloudConnection.state !== "connected") {
      setTranscriptionMode("local");
    }
    setCloudSettingsOpen(false);
  }

  async function handleValidateCloudAsr() {
    if (!cloudApiKey.trim() && !cloudKeySaved) {
      setCloudConnection({ state: "failed", message: "请先输入 API Key" });
      return;
    }
    setCloudConnection({ state: "checking", message: "正在连接云端算力..." });
    try {
      const result = await window.shortVideoAssistant.validateCloudAsr(cloudApiKey.trim() || undefined);
      if (result.ok) {
        setCloudKeySaved(true);
        setCloudApiKey("");
      }
      setCloudConnection({
        state: result.ok ? "connected" : "failed",
        message: result.ok ? "已连接，API Key 已由系统安全保存" : result.message || "连接失败"
      });
    } catch (error) {
      setCloudConnection({
        state: "failed",
        message: error instanceof Error ? error.message : "连接失败"
      });
    }
  }

  async function handleClearCloudApiKey() {
    try {
      await window.shortVideoAssistant.clearCloudAsrKey();
      setCloudApiKey("");
      setCloudKeySaved(false);
      setCloudConnection({ state: "idle", message: "已清除保存的 API Key" });
      setTranscriptionMode("local");
    } catch (error) {
      setCloudConnection({
        state: "failed",
        message: error instanceof Error ? error.message : "清除 API Key 失败"
      });
    }
  }

  async function handleTranscribeSelection(selection: "files" | "folder") {
    if (transcriptionMode === "cloud" && cloudConnection.state !== "connected") {
      setCloudSettingsOpen(true);
      setNotice("请先输入 API Key 并验证云端连接");
      return;
    }

    setTranscribing(true);
    const previousProgress = transcriptionProgress;
    setTranscriptionProgress({
      phase: "scanning",
      progress: 1,
      message: selection === "files" ? "请选择一个或多个视频" : "请选择视频文件夹",
      currentIndex: 0,
      total: 0
    });
    try {
      const options =
        transcriptionMode === "cloud"
          ? { apiKey: cloudApiKey.trim(), exportTimeline: cloudExportTimeline }
          : undefined;
      const result =
        selection === "files"
          ? await window.shortVideoAssistant.transcribeVideoFiles(transcriptionMode, options)
          : await window.shortVideoAssistant.transcribeVideoFolder(transcriptionMode, options);
      if (!result) {
        setTranscriptionProgress(previousProgress);
        setNotice("已取消转换，没有消耗云端 API 额度");
        return;
      }
      setLastTranscriptionRun({ ...result, mode: transcriptionMode });
      setNotice(
        `视频转文字完成：成功 ${result.completed} 个，失败 ${result.failed} 个，结果已保存：${result.outputPath}${result.timelineOutputPath ? `，时间轴文案：${result.timelineOutputPath}` : ""}`
      );
    } catch (error) {
      const text = error instanceof Error ? error.message : "视频转文字失败";
      setTranscriptionProgress({
        phase: "failed",
        progress: 100,
        message: text,
        currentIndex: 0,
        total: 0
      });
      setNotice(text);
    } finally {
      setTranscribing(false);
    }
  }

  async function handleRetryFailedTranscriptions() {
    if (!lastTranscriptionRun || lastTranscriptionRun.mode !== "cloud" || lastTranscriptionRun.failed === 0) {
      setNotice("当前没有可重试的云端失败任务");
      return;
    }
    if (cloudConnection.state !== "connected") {
      setCloudSettingsOpen(true);
      setNotice("请先连接云端算力，再重试失败任务");
      return;
    }

    setTranscribing(true);
    setTranscriptionProgress({
      phase: "scanning",
      progress: 1,
      message: `准备重试 ${lastTranscriptionRun.failed} 个失败任务`,
      currentIndex: 0,
      total: lastTranscriptionRun.failed,
      outputPath: lastTranscriptionRun.outputPath
    });
    try {
      const result = await window.shortVideoAssistant.retryFailedTranscriptions(lastTranscriptionRun.outputPath, {
        apiKey: cloudApiKey.trim(),
        exportTimeline: cloudExportTimeline
      });
      setLastTranscriptionRun({ ...result, mode: "cloud" });
      setNotice(`失败任务重试完成：当前成功 ${result.completed} 个，仍失败 ${result.failed} 个，原 TXT 已更新`);
    } catch (error) {
      const text = error instanceof Error ? error.message : "重试失败任务时发生错误";
      setTranscriptionProgress({
        phase: "failed",
        progress: 100,
        message: text,
        currentIndex: 0,
        total: lastTranscriptionRun.failed,
        outputPath: lastTranscriptionRun.outputPath
      });
      setNotice(text);
    } finally {
      setTranscribing(false);
    }
  }

  async function handleExtractCopywriting() {
    if (!copywritingInput.trim()) {
      setNotice("请先粘贴需要提取文案的分享链接或文案");
      return;
    }
    if (transcriptionMode === "cloud" && cloudConnection.state !== "connected") {
      setCloudSettingsOpen(true);
      setNotice("请先输入 API Key 并验证云端连接");
      return;
    }

    setCopywritingBusy(true);
    setCopywritingDone(undefined);
    setCopywritingProgress({
      phase: "downloading",
      progress: 1,
      message: "准备解析并下载视频",
      currentIndex: 0,
      total: 0
    });
    try {
      const result = await window.shortVideoAssistant.extractCopywriting(
        copywritingInput,
        transcriptionMode,
        {
          apiKey: transcriptionMode === "cloud" ? cloudApiKey.trim() : undefined,
          exportTimeline: transcriptionMode === "cloud" ? cloudExportTimeline : undefined,
          keepSourceVideo: copywritingKeepSourceVideo
        }
      );
      const doneMessage = `文案提取完成：成功 ${result.completed} 个，失败 ${result.failed} 个，${copywritingKeepSourceVideo ? "已保存原视频" : "已清理原视频"}${result.timelineOutputPath ? "，已同时导出时间轴文案" : ""}`;
      setCopywritingDone({ outputPath: result.outputPath, message: doneMessage });
      setNotice(`${doneMessage}，结果已保存：${result.outputPath}`);
    } catch (error) {
      const text = error instanceof Error ? error.message : "文案提取失败";
      setCopywritingProgress({
        phase: "failed",
        progress: 100,
        message: text,
        currentIndex: 0,
        total: 0
      });
      setNotice(text);
    } finally {
      setCopywritingBusy(false);
    }
  }

  async function handleOpenCopywritingOutput() {
    if (!copywritingDone?.outputPath) {
      return;
    }
    try {
      await window.shortVideoAssistant.openTextFile(copywritingDone.outputPath);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "打开文本文件失败");
    }
  }

  async function handleOpenTranscriptionOutput() {
    if (!transcriptionProgress.outputPath) {
      setNotice("请先完成一次视频转文本，生成 txt 文件后就可以打开");
      return;
    }
    try {
      await window.shortVideoAssistant.openTextFile(transcriptionProgress.outputPath);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "打开文本文件失败");
    }
  }

  function mergeTasks(started: DownloadTask[]) {
    setTasks((current) => {
      const next = { ...current };
      for (const task of started) {
        next[task.id] = task;
      }
      return next;
    });
  }

  function createProfileFileNamePrefixes(items: ProfileVideoItem[]): Record<string, string> {
    const orderedItems = profileItems.length > 0 ? profileItems : items;
    const publishOrders = new Map(orderedItems.map((item, index) => [item.id, orderedItems.length - index]));
    return Object.fromEntries(
      items.map((item, index) => [item.sourceUrl, `第${publishOrders.get(item.id) ?? items.length - index}条`])
    );
  }

  function toggleProfileItemSelection(itemId: string) {
    setSelectedProfileItemIds((current) => {
      const next = new Set(current);
      if (next.has(itemId)) {
        next.delete(itemId);
      } else {
        next.add(itemId);
      }
      return next;
    });
  }

  function toggleAllProfileItems() {
    setSelectedProfileItemIds(allProfileItemsSelected ? new Set() : new Set(profileItems.map((item) => item.id)));
  }

  function handleClearProfileList() {
    const clearedTaskIds = new Set(profileTaskIds);
    setTasks((current) => {
      const next = { ...current };
      for (const taskId of clearedTaskIds) {
        delete next[taskId];
      }
      return next;
    });
    setProfileItems([]);
    setSelectedProfileItemIds(new Set());
    setProfileWorkTotal(0);
    setProfileFilteredCount(0);
    setProfileTaskIds([]);
    setProfileName("");
    setProfileText("");
    setProfileListOpen(false);
    setProfileAutoTranscribeBatchKey("");
    setDownloadsPaused(false);
    setProfileProgress({
      phase: "done",
      progress: 0,
      message: "等待读取主页作品",
      collectedCount: 0
    });
    setNotice("主页列表已清空");
  }

  const canRun = input.trim().length > 0 && !busy;
  const canExtractCopywriting = copywritingInput.trim().length > 0 && !copywritingBusy && !transcribing;
  const canProfileCollect = profileText.trim().length > 0 && !profileBusy;
  const hasActiveDownloads = allTasks.some((task) => task.status === "queued" || task.status === "parsing" || task.status === "downloading");
  const hasActiveProfileDownloads = profileTasks.some(
    (task) => task.status === "queued" || task.status === "parsing" || task.status === "downloading"
  );
  const hasProfileListState =
    profileItems.length > 0 || profileTaskIds.length > 0 || profileProgress.progress > 0 || profileProgress.phase === "failed";
  const canClearProfileList = hasProfileListState && !profileBusy && !hasActiveProfileDownloads;
  const canProfileDownload = selectedProfileCount > 0 && !profileBusy && !copywritingBusy && !transcribing && !hasActiveDownloads;

  useEffect(() => {
    if (downloadsPaused && !hasActiveDownloads) {
      setDownloadsPaused(false);
    }
  }, [downloadsPaused, hasActiveDownloads]);

  useEffect(() => {
    if (!profileAutoTranscribe || !profileBatchKey || !isProfileDownloadComplete || profileDoneCount === 0) {
      return;
    }
    if (profileAutoTranscribeBatchKey === profileBatchKey || transcribing || copywritingBusy) {
      return;
    }
    if (transcriptionMode === "cloud" && cloudConnection.state !== "connected") {
      setCloudSettingsOpen(true);
      setNotice("主页视频已下载完成，请先连接云端算力后再自动转文本");
      return;
    }

    setProfileAutoTranscribeBatchKey(profileBatchKey);
    void handleTranscribeProfileDownloads();
  }, [
    profileAutoTranscribe,
    profileBatchKey,
    isProfileDownloadComplete,
    profileDoneCount,
    profileAutoTranscribeBatchKey,
    transcribing,
    copywritingBusy,
    transcriptionMode,
    cloudConnection.state,
    cloudExportTimeline
  ]);

  return (
    <div className="min-h-screen bg-[#f5f6f7] text-ink">
      <header className="border-b border-black/5 bg-white">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="grid h-10 w-10 place-items-center rounded-lg bg-wechat-500 text-white">
              <Download size={22} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-xl font-semibold">短视频采集助手</h1>
                {appVersion && (
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-500">
                    v{appVersion}
                  </span>
                )}
              </div>
              <p className="text-sm text-slate-500">短视频素材采集与转文字工具</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              className="btn-secondary px-3.5"
              title={librarySettings?.activeRoot ? `打开素材库：${librarySettings.activeRoot}` : "打开素材库"}
              onClick={handleOpenLibrary}
            >
              <FolderOpen size={16} />
              打开素材库
            </button>
            <button
              className="btn-secondary px-3.5"
              title="素材库位置、平台授权、智能体接入与版本更新"
              onClick={() => void handleOpenSettings()}
            >
              {updateChecking || isUpdateActive ? (
                <RefreshCw className="animate-spin" size={16} />
              ) : (
                <Settings2 size={16} />
              )}
              <span>设置</span>
              {updateCheckResult?.hasUpdate ? (
                <span className="h-2 w-2 rounded-full bg-wechat-500" aria-label="发现新版本" />
              ) : librarySettings?.fallbackWarning ? (
                <span className="h-2 w-2 rounded-full bg-amber-500" aria-label="自定义素材库暂不可用" />
              ) : null}
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto grid max-w-7xl grid-cols-2 gap-4 px-6 py-4">
          <section className="panel">
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h2 className="text-lg font-semibold">视频下载（支持多链接批量）</h2>
                <p className="text-sm text-slate-500">请粘贴完整分享文案，支持一次粘贴多条链接批量下载。</p>
              </div>
              <div className="inline-flex items-center gap-2 rounded-full bg-wechat-50 px-3 py-1 text-sm text-wechat-700">
                <ShieldCheck size={15} />
                浏览器授权解析
              </div>
            </div>

            <textarea
              className="text-area h-36"
              aria-label="视频分享文案或链接（支持多链接批量）"
              placeholder={sampleText}
              value={input}
              onChange={(event) => setInput(event.target.value)}
            />

            <div className="mt-5 flex items-center justify-between">
              <p className="min-w-0 line-clamp-2 text-sm leading-5 text-slate-500" aria-live="polite">{batchStatusMessage}</p>
              <div className="flex gap-3">
                <button className="btn-primary" disabled={!canRun} onClick={handleDownload}>
                  {busy ? <RefreshCw className="animate-spin" size={16} /> : <Download size={16} />}
                  下载
                </button>
              </div>
            </div>
            {busy && <ProgressPulse />}
            {batchTotalCount > 0 && (
              <div className="mt-4 rounded-md border border-black/10 bg-slate-50 p-3.5">
                <ProgressBar progress={batchDownloadProgress} tone={isBatchComplete && batchFailedCount > 0 ? "warning" : "normal"} />
                <div className="mt-3 flex items-center justify-between gap-3 text-sm text-slate-600">
                  <span className="font-medium text-slate-700">
                    {isBatchComplete ? batchProgressLabel : `${batchProgressLabel} ${activeBatchIndex || batchFinishedCount} / ${batchTotalCount} 个`}
                  </span>
                  <span className="shrink-0 rounded-full bg-white px-2.5 py-1 text-xs text-slate-500">
                    完成 {batchDoneCount}，失败/停止 {batchFailedCount}
                  </span>
                </div>
                {!isBatchComplete && activeBatchTask && (
                  <p className="mt-2 line-clamp-2 break-words text-sm leading-5 text-slate-500">{activeBatchTask.message || activeBatchTask.title}</p>
                )}
                {isBatchComplete && batchFailedCount === 0 && (
                  <p className="mt-2 text-sm leading-5 text-slate-500">全部任务已处理完成。</p>
                )}
                {isBatchComplete && firstBatchFailure && (
                  <p className="mt-2 line-clamp-2 break-words text-sm leading-5 text-red-600">
                    失败原因：{firstBatchFailure.message || "下载失败"}
                  </p>
                )}
              </div>
            )}
          </section>

          <section className="panel">
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h2 className="text-lg font-semibold">文案提取（支持多链接批量）</h2>
                <p className="text-sm text-slate-500">支持一次粘贴多条链接，自动下载视频并批量提取成 txt。</p>
              </div>
              <div className="inline-flex items-center gap-2 rounded-full bg-slate-50 px-3 py-1 text-sm text-slate-500">
                <FileText size={15} />
                {transcriptionMode === "local" ? "本地模式" : "云端算力"}
              </div>
            </div>
            <textarea
              className="text-area h-36"
              aria-label="需要提取文案的视频分享文案或链接（支持多链接批量）"
              placeholder={copywritingSample}
              value={copywritingInput}
              onChange={(event) => setCopywritingInput(event.target.value)}
            />
            <div className="mt-5 flex items-center justify-between gap-4">
              <label className="flex min-w-0 items-center gap-2 text-sm text-slate-500">
                <input
                  type="checkbox"
                  className="h-4 w-4 rounded border-slate-300 accent-wechat-500"
                  checked={copywritingKeepSourceVideo}
                  disabled={copywritingBusy}
                  onChange={(event) => setCopywritingKeepSourceVideo(event.target.checked)}
                />
                保存原视频
              </label>
              <div className="flex items-center gap-3">
                <p className="hidden max-w-52 truncate text-sm text-slate-500 xl:block">{copywritingProgress.message}</p>
                <button className="btn-primary shrink-0" disabled={!canExtractCopywriting} onClick={handleExtractCopywriting}>
                  {copywritingBusy ? <RefreshCw className="animate-spin" size={16} /> : <FileText size={16} />}
                  开始提取
                </button>
              </div>
            </div>
            {(copywritingBusy || copywritingProgress.phase === "done" || copywritingProgress.phase === "failed") && (
              <div className="mt-4 rounded-md border border-black/10 bg-slate-50 p-3.5">
                <ProgressBar
                  progress={copywritingProgress.progress}
                  tone={copywritingProgress.phase === "failed" ? "error" : "normal"}
                />
                <div className="mt-3 flex items-center justify-between gap-3 text-sm text-slate-600">
                  <span className="font-medium text-slate-700">
                    {copywritingProgress.phase === "done"
                      ? "提取完成"
                      : copywritingProgress.phase === "failed"
                        ? "提取失败"
                        : copywritingProgress.phase === "downloading"
                          ? "正在下载视频"
                          : "正在转换文本"}
                  </span>
                  <span className="shrink-0 rounded-full bg-white px-2.5 py-1 text-xs text-slate-500">
                    {copywritingProgress.total > 0 ? `${copywritingProgress.currentIndex}/${copywritingProgress.total}` : "准备中"}
                  </span>
                </div>
                {copywritingProgress.outputPath && (
                  <p className="mt-2 break-all text-xs leading-5 text-slate-400">{copywritingProgress.outputPath}</p>
                )}
              </div>
            )}
          </section>

          <section className="panel">
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h2 className="text-lg font-semibold">博主主页批量</h2>
                <label className="mt-1 flex items-center gap-2 text-sm leading-5 text-slate-500">
                  <input
                    type="checkbox"
                    className="h-4 w-4 rounded border-slate-300 accent-wechat-500"
                    checked={profileAutoDownload}
                    disabled={profileBusy}
                    onChange={(event) => setProfileAutoDownload(event.target.checked)}
                  />
                  读取完后直接下载
                </label>
              </div>
              <button
                className="icon-button"
                disabled={!profileText.trim()}
                title={profileText.trim() ? "打开博主主页" : "粘贴主页链接后可打开"}
                onClick={handleOpenProfilePage}
              >
                <UserRound size={18} />
              </button>
            </div>
            <textarea
              className="text-area h-24"
              aria-label="博主主页分享文案或链接"
              placeholder={profileSample}
              value={profileText}
              onChange={(event) => setProfileText(event.target.value)}
            />
            <div className="mt-4">
              <ProgressBar progress={profileProgress.progress} tone={profileProgress.phase === "failed" ? "error" : "normal"} />
              <div className="mt-2 flex items-start justify-between gap-4 text-sm text-slate-500">
                <span className="min-w-0 leading-5">{profileProgress.message}</span>
                <span>{profileProgress.collectedCount} 条</span>
              </div>
            </div>
            <div className="mt-3 flex items-center justify-between gap-3 rounded-md border border-black/10 px-3 py-2">
              <label className="flex min-w-0 items-center gap-2 text-sm text-slate-700">
                <input
                  type="checkbox"
                  className="h-4 w-4 rounded border-slate-300 accent-wechat-500"
                  checked={profileAutoTranscribe}
                  disabled={copywritingBusy || transcribing}
                  onChange={(event) => setProfileAutoTranscribe(event.target.checked)}
                />
                下载完成后批量转文本
              </label>
              <span className="shrink-0 text-xs text-slate-400">
                使用{transcriptionMode === "cloud" ? "云端算力" : "本地模式"}
              </span>
            </div>
            {profileTotalCount > 0 && (
              <div className="mt-4 rounded-md border border-black/10 bg-slate-50 p-3.5">
                <ProgressBar progress={profileDownloadProgress} />
                <div className="mt-3 flex items-center justify-between gap-3 text-sm text-slate-600">
                  <span className="font-medium text-slate-700">{profileDownloadLabel}</span>
                  <span className="shrink-0 rounded-full bg-white px-2.5 py-1 text-xs text-slate-500">
                    完成 {profileDoneCount}，失败/停止 {profileFailedCount}
                  </span>
                </div>
                {!isProfileDownloadComplete && activeProfileTask && (
                  <p className="mt-2 line-clamp-2 break-words text-sm leading-5 text-slate-500">{activeProfileTask.title}</p>
                )}
                {isProfileDownloadComplete && <p className="mt-2 text-sm leading-5 text-slate-500">全部任务已处理完成。</p>}
              </div>
            )}
            <div className="mt-4 grid grid-cols-3 gap-2">
              <button className="btn-secondary px-3" disabled={!canProfileCollect} onClick={handleProfileCollect}>
                {profileBusy ? <RefreshCw className="animate-spin" size={16} /> : <Search size={16} />}
                读取作品
              </button>
              <button className="btn-primary px-3" disabled={!canProfileDownload} onClick={handleProfileDownload}>
                <Download size={16} />
                下载已选
              </button>
              <button className="btn-secondary px-3" disabled={profileBusy || failedProfileTasks.length === 0} onClick={handleRetryFailedProfileDownloads}>
                <RefreshCw size={16} />
                重试失败
              </button>
              <button className="btn-secondary px-3" disabled={!hasActiveDownloads || downloadsPaused} onClick={handlePauseDownloads}>
                <PauseCircle size={16} />
                暂停下载
              </button>
              <button className="btn-primary px-3" disabled={!downloadsPaused} onClick={handleResumeDownloads}>
                <PlayCircle size={16} />
                继续下载
              </button>
              <button className="btn-secondary px-3" disabled={!canClearProfileList} onClick={handleClearProfileList}>
                <Trash2 size={16} />
                清空列表
              </button>
            </div>
            {profileItems.length > 0 && (
              <div className="mt-4 flex items-center justify-between gap-3 rounded-md bg-wechat-50 px-3 py-2 text-sm text-wechat-700">
                <span className="min-w-0 truncate">
                  已读取 {profileItems.length} 条视频
                  {profileFilteredCount > 0 ? `，已过滤 ${profileFilteredCount} 条非视频` : ""}，保存到「{profileName || "未命名博主"}」文件夹。
                </span>
                <button className="shrink-0 font-medium hover:text-wechat-800" onClick={() => setProfileListOpen(true)}>
                  查看作品
                </button>
              </div>
            )}
          </section>

          <section className="panel">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-lg font-semibold">视频转文本</h2>
              <button
                className="icon-button"
                disabled={!transcriptionProgress.outputPath}
                title={transcriptionProgress.outputPath ? "打开导出的 txt 文件" : "生成 txt 后可打开"}
                onClick={handleOpenTranscriptionOutput}
              >
                <FileText size={18} />
              </button>
            </div>
            <p className="mb-4 text-sm leading-5 text-slate-500">可选择单个或多个视频，也可以选择文件夹批量转换。</p>
            <div className="mb-4 grid grid-cols-2 rounded-md bg-slate-100 p-1 text-sm">
              <button
                className={`flex items-center justify-center gap-2 rounded px-3 py-2 font-medium transition ${transcriptionMode === "local" ? "bg-white text-wechat-700 shadow-sm" : "text-slate-500 hover:text-slate-700"}`}
                disabled={transcribing || copywritingBusy}
                onClick={() => setTranscriptionMode("local")}
              >
                <FolderOpen size={15} />
                本地模式
              </button>
              <button
                className={`flex items-center justify-center gap-2 rounded px-3 py-2 font-medium transition ${transcriptionMode === "cloud" ? "bg-white text-wechat-700 shadow-sm" : "text-slate-500 hover:text-slate-700"}`}
                disabled={transcribing || copywritingBusy}
                onClick={handleSelectCloudMode}
              >
                <Cloud size={15} />
                云端算力
              </button>
            </div>
            <div className="mb-4 flex items-center justify-between gap-3 text-xs leading-5 text-slate-400">
              <span>{transcriptionMode === "local" ? "本地模式使用当前 SenseVoiceSmall 速度优先方案。" : "云端算力会上传提取后的音频，减少本地识别压力。"}</span>
              {transcriptionMode === "cloud" && (
                <div className="flex shrink-0 items-center gap-2">
                  <span
                    className={
                      cloudConnection.state === "connected"
                        ? "text-wechat-700"
                        : cloudConnection.state === "failed"
                          ? "text-red-600"
                          : "text-slate-500"
                    }
                  >
                    {cloudConnection.state === "connected"
                      ? "已连接"
                      : cloudConnection.state === "checking"
                        ? "连接中"
                        : cloudConnection.state === "failed"
                          ? "连接失败"
                          : "未连接"}
                  </span>
                  <button
                    className="inline-flex items-center gap-1.5 rounded border border-slate-200 bg-white px-2.5 py-1 font-medium text-slate-600 transition hover:border-wechat-300 hover:text-wechat-700 disabled:cursor-not-allowed disabled:opacity-50"
                    disabled={transcribing || copywritingBusy}
                    onClick={() => setCloudSettingsOpen(true)}
                  >
                    <Settings2 size={14} />
                    算力设置
                  </button>
                </div>
              )}
            </div>
            {transcriptionMode === "cloud" && (
              <label className="mb-4 flex cursor-pointer items-start gap-2.5 rounded-md border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-600 transition hover:border-wechat-300">
                <input
                  className="mt-0.5 h-4 w-4 shrink-0 accent-[#07c160]"
                  type="checkbox"
                  checked={cloudExportTimeline}
                  disabled={transcribing || copywritingBusy}
                  onChange={(event) => setCloudExportTimeline(event.target.checked)}
                />
                <span>
                  <span className="font-medium text-slate-700">同时导出时间轴文案</span>
                  <span className="mt-0.5 block text-xs leading-5 text-slate-400">额外生成一份带分句开始和结束时间的 TXT，默认不勾选。</span>
                </span>
              </label>
            )}
            <ProgressBar progress={transcriptionProgress.progress} tone={transcriptionProgress.phase === "failed" ? "error" : "normal"} />
            <div className="mt-2 flex items-start justify-between gap-3 text-sm text-slate-500">
              <span className="min-w-0 line-clamp-2 leading-5">{transcriptionProgress.message}</span>
              <span className="shrink-0">
                {transcriptionProgress.total > 0 ? `${transcriptionProgress.currentIndex}/${transcriptionProgress.total}` : ""}
              </span>
            </div>
            {transcriptionProgress.outputPath && (
              <p className="mt-2 break-all text-xs leading-5 text-slate-400">{transcriptionProgress.outputPath}</p>
            )}
            <div className="mt-4 grid grid-cols-2 gap-3">
              <button
                className="btn-secondary w-full"
                disabled={transcribing || copywritingBusy}
                onClick={() => handleTranscribeSelection("files")}
              >
                {transcribing ? <RefreshCw className="animate-spin" size={16} /> : <FileVideo2 size={16} />}
                选择视频
              </button>
              <button
                className="btn-primary w-full"
                disabled={transcribing || copywritingBusy}
                onClick={() => handleTranscribeSelection("folder")}
              >
                {transcribing ? <RefreshCw className="animate-spin" size={16} /> : <FolderOpen size={16} />}
                选择文件夹
              </button>
            </div>
            {lastTranscriptionRun?.mode === "cloud" && lastTranscriptionRun.failed > 0 && (
              <button
                className="btn-secondary mt-3 w-full border-amber-200 text-amber-700 hover:border-amber-300 hover:text-amber-800"
                disabled={transcribing || copywritingBusy}
                onClick={handleRetryFailedTranscriptions}
              >
                <RefreshCw size={16} />
                重试失败任务（{lastTranscriptionRun.failed}）
              </button>
            )}
          </section>
      </main>
      {profileListOpen && (
        <div
          className="modal-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setProfileListOpen(false);
          }}
        >
          <div className="flex max-h-[86vh] w-full max-w-3xl flex-col rounded-lg border border-black/5 bg-white p-5 shadow-2xl" role="dialog" aria-modal="true" aria-labelledby="profile-list-title">
            <div className="mb-4 flex items-start justify-between gap-4">
              <div>
                <h3 id="profile-list-title" className="text-lg font-semibold">采集到的作品</h3>
                <p className="mt-1 text-sm leading-5 text-slate-500">
                  博主：{profileName || "未命名博主"}，共 {profileWorkTotal || profileItems.length} 条作品
                  {profileFilteredCount > 0 ? `，已过滤 ${profileFilteredCount} 条非视频` : ""}，待下载视频 {profileItems.length} 条。
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-3">
                <label className="flex cursor-pointer items-center gap-2 text-sm text-slate-600">
                  <input
                    type="checkbox"
                    className="h-4 w-4 rounded border-slate-300 accent-wechat-500"
                    checked={allProfileItemsSelected}
                    onChange={toggleAllProfileItems}
                  />
                  {allProfileItemsSelected ? "取消全选" : "全选"}
                </label>
                <button className="icon-button" title="关闭" aria-label="关闭作品列表" onClick={() => setProfileListOpen(false)}>
                  <X size={18} />
                </button>
              </div>
            </div>
            <div className="min-h-0 flex-1 space-y-2 overflow-auto rounded-md border border-black/10 bg-slate-50 p-3">
              {profileItems.map((item, index) => {
                const publishOrder = profileItems.length - index;
                return (
                <label
                  key={item.id}
                  className={`block cursor-pointer rounded-md border p-3 transition ${
                    selectedProfileItemIds.has(item.id)
                      ? "border-wechat-200 bg-wechat-50/50 hover:border-wechat-300"
                      : "border-black/10 bg-white hover:border-slate-300"
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <p className="line-clamp-2 text-sm font-medium leading-5">
                      <span className="mr-1.5 text-wechat-700">第{publishOrder}条</span>
                      {item.title}
                    </p>
                    <input
                      type="checkbox"
                      className="mt-0.5 h-5 w-5 shrink-0 cursor-pointer rounded border-slate-300 accent-wechat-500"
                      checked={selectedProfileItemIds.has(item.id)}
                      aria-label={`选择第${publishOrder}条作品`}
                      onChange={() => toggleProfileItemSelection(item.id)}
                    />
                  </div>
                  <p className="mt-1 break-all text-xs leading-5 text-slate-400">{item.sourceUrl}</p>
                </label>
                );
              })}
            </div>
            <div className="mt-5 flex items-center justify-between gap-3">
              <span className="text-xs text-slate-400">已选 {selectedProfileCount} 条，共 {profileItems.length} 条视频</span>
              <div className="flex gap-3">
                <button className="btn-secondary" onClick={() => setProfileListOpen(false)}>
                  关闭
                </button>
                <button
                  className="btn-primary"
                  disabled={!canProfileDownload}
                  onClick={() => {
                    setProfileListOpen(false);
                    void handleProfileDownload();
                  }}
                >
                  <Download size={16} />
                  下载已选
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {settingsOpen && (() => {
        const activeTargetInfo = agentInfo?.targets[agentTarget];
        const canCloseSettings = !isUpdateActive && !agentApplying && !libraryBusy;
        const canResetLibrary = Boolean(librarySettings?.isCustom || librarySettings?.customRoot);
        const navItems: Array<{
          id: SettingsTab;
          label: string;
          icon: typeof HardDrive;
          dotTone?: "green" | "amber";
        }> = [
          {
            id: "library",
            label: "存储与素材库",
            icon: HardDrive,
            dotTone: librarySettings?.fallbackWarning ? "amber" : undefined
          },
          {
            id: "auth",
            label: "平台授权",
            icon: KeyRound
          },
          {
            id: "agent",
            label: "智能体接入",
            icon: Plug
          },
          {
            id: "about",
            label: "关于与更新",
            icon: ArrowUpCircle,
            dotTone: updateCheckResult?.hasUpdate ? "green" : undefined
          }
        ];

        return (
          <div
            className="modal-backdrop"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget && canCloseSettings) {
                setSettingsOpen(false);
              }
            }}
          >
            <div
              className="flex max-h-[86vh] w-full max-w-3xl flex-col overflow-hidden rounded-lg border border-black/5 bg-white shadow-2xl"
              role="dialog"
              aria-modal="true"
              aria-labelledby="settings-modal-title"
            >
              <div className="flex items-start justify-between gap-4 border-b border-black/5 px-5 py-4">
                <div>
                  <h3 id="settings-modal-title" className="text-lg font-semibold">设置</h3>
                  <p className="mt-0.5 text-xs leading-5 text-slate-500">
                    管理素材库保存位置、平台账号授权、智能体接入与软件更新
                  </p>
                </div>
                <button
                  type="button"
                  className="icon-button shrink-0"
                  aria-label="关闭设置窗口"
                  disabled={!canCloseSettings}
                  onClick={() => setSettingsOpen(false)}
                >
                  <X size={16} />
                </button>
              </div>

              <div className="flex min-h-[450px] flex-1 overflow-hidden">
                <nav
                  className="w-44 shrink-0 space-y-1 border-r border-black/5 bg-[#fafafa] p-3"
                  role="tablist"
                  aria-orientation="vertical"
                  aria-label="设置分类"
                >
                  {navItems.map((item) => {
                    const Icon = item.icon;
                    const active = settingsTab === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        className={`flex w-full items-center justify-between gap-2 rounded-md px-3 py-2.5 text-left text-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-wechat-200 ${
                          active
                            ? "bg-wechat-50 font-semibold text-wechat-700"
                            : "font-medium text-slate-600 hover:bg-white hover:text-slate-900"
                        }`}
                        onClick={() => void handleSelectSettingsTab(item.id)}
                      >
                        <span className="inline-flex min-w-0 items-center gap-2">
                          <Icon size={16} className="shrink-0" />
                          <span className="truncate">{item.label}</span>
                        </span>
                        {item.dotTone && (
                          <span
                            className={`h-2 w-2 shrink-0 rounded-full ${
                              item.dotTone === "amber" ? "bg-amber-500" : "bg-wechat-500"
                            }`}
                          />
                        )}
                      </button>
                    );
                  })}
                </nav>

                <div className="min-w-0 flex-1 overflow-y-auto p-5" role="tabpanel">
                  {settingsTab === "library" && (
                    <div className="space-y-4">
                      <div>
                        <h4 className="text-base font-semibold text-slate-900">素材库默认位置</h4>
                        <p className="mt-1 text-sm leading-5 text-slate-500">
                          下载的视频、博主主页作品文件夹及文案提取结果都会保存到这里，修改后立即生效，无需重启软件。
                        </p>
                      </div>

                      <div className="space-y-3 rounded-md border border-black/10 bg-slate-50 p-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-medium text-slate-700">当前生效位置</span>
                          <span
                            className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                              librarySettings?.isCustom
                                ? "bg-wechat-50 text-wechat-700"
                                : "border border-black/10 bg-white text-slate-500"
                            }`}
                          >
                            {librarySettings?.isCustom ? "自定义位置" : "默认位置"}
                          </span>
                        </div>

                        <div className="break-all rounded-md border border-black/10 bg-white px-3 py-2 font-mono text-xs leading-5 text-slate-700">
                          {libraryLoading ? "正在读取素材库位置..." : librarySettings?.activeRoot || "-"}
                        </div>

                        {librarySettings?.videosDir && (
                          <p className="break-all text-xs leading-5 text-slate-500">
                            视频与文案保存目录：<span className="font-mono text-slate-600">{librarySettings.videosDir}</span>
                          </p>
                        )}
                      </div>

                      {librarySettings?.fallbackWarning && (
                        <div className="flex items-start gap-2.5 rounded-md border border-amber-200 bg-amber-50 px-3.5 py-3 text-xs leading-5 text-amber-800">
                          <AlertCircle size={16} className="mt-0.5 shrink-0 text-amber-600" />
                          <span className="min-w-0 break-words">{librarySettings.fallbackWarning}</span>
                        </div>
                      )}

                      <div className="flex flex-wrap items-center gap-2.5">
                        <button
                          type="button"
                          className="btn-primary"
                          disabled={libraryLoading || libraryBusy}
                          onClick={handleChooseLibraryRoot}
                        >
                          {libraryBusy ? <RefreshCw className="animate-spin" size={15} /> : <FolderOpen size={15} />}
                          更改位置
                        </button>
                        <button
                          type="button"
                          className="btn-secondary"
                          disabled={libraryLoading || libraryBusy || !canResetLibrary}
                          onClick={handleResetLibraryRoot}
                        >
                          <RotateCcw size={15} />
                          恢复默认
                        </button>
                        <button
                          type="button"
                          className="btn-secondary"
                          disabled={libraryLoading || libraryBusy}
                          onClick={handleOpenLibrary}
                        >
                          <ExternalLink size={15} />
                          打开当前目录
                        </button>
                      </div>

                      {libraryFeedback.message && (
                        <div
                          aria-live="polite"
                          className={`rounded-md px-3.5 py-2.5 text-xs leading-5 ${
                            libraryFeedback.tone === "success"
                              ? "bg-wechat-50 text-wechat-700"
                              : libraryFeedback.tone === "error"
                                ? "border border-red-200 bg-red-50 text-red-700"
                                : "bg-slate-50 text-slate-600"
                          }`}
                        >
                          {libraryFeedback.message}
                        </div>
                      )}

                      <div className="space-y-1.5 rounded-md border border-black/5 bg-[#fafafa] px-3.5 py-3 text-xs leading-5 text-slate-500">
                        <p>• 更改位置仅作用于后续新下载和提取的内容，原文件夹里已有的视频和文本不会被移动或删除。</p>
                        <p className="break-all">
                          • 系统默认位置：<span className="font-mono text-slate-600">{librarySettings?.defaultRoot || "-"}</span>
                        </p>
                      </div>
                    </div>
                  )}

                  {settingsTab === "auth" && (
                    <div className="space-y-4">
                      <div>
                        <h4 className="text-base font-semibold text-slate-900">平台账号授权</h4>
                        <p className="mt-1 text-sm leading-5 text-slate-500">
                          登录会话仅保存在本机软件独立目录，用于读取抖音博主主页与解析微信视频号视频。
                        </p>
                      </div>

                      <div className="space-y-3">
                        <div className="flex items-start justify-between gap-4 rounded-md border border-black/10 bg-slate-50 p-4">
                          <div className="min-w-0">
                            <div className="text-sm font-semibold text-slate-800">抖音授权</div>
                            <p className="mt-1 text-xs leading-5 text-slate-500">
                              打开内置浏览器登录抖音网页版，用于读取博主主页全部作品以及提升受限作品解析成功率。
                            </p>
                          </div>
                          <button
                            type="button"
                            className="btn-secondary shrink-0 px-3.5"
                            onClick={handleOpenDouyinAuth}
                          >
                            <KeyRound size={15} />
                            打开抖音授权
                          </button>
                        </div>

                        <div className="flex items-start justify-between gap-4 rounded-md border border-black/10 bg-slate-50 p-4">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-semibold text-slate-800">微信视频号授权（腾讯元宝）</span>
                              <span
                                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ${
                                  weixinAuthLoggedIn
                                    ? "bg-wechat-50 text-wechat-700"
                                    : "border border-black/10 bg-white text-slate-500"
                                }`}
                              >
                                <span
                                  className={`h-1.5 w-1.5 rounded-full ${
                                    weixinAuthLoggedIn ? "bg-wechat-500" : "bg-slate-300"
                                  }`}
                                />
                                {weixinAuthLoggedIn ? "已授权" : "未授权"}
                              </span>
                            </div>
                            <p className="mt-1 text-xs leading-5 text-slate-500">
                              下载微信视频号链接前，请先在弹出的腾讯元宝网页版完成微信登录；登录成功后关闭窗口即可使用。
                            </p>
                          </div>
                          <button
                            type="button"
                            className={`${weixinAuthLoggedIn ? "btn-secondary" : "btn-primary"} shrink-0 px-3.5`}
                            disabled={weixinAuthOpening}
                            onClick={handleOpenWeixinAuth}
                          >
                            {weixinAuthOpening ? <RefreshCw className="animate-spin" size={15} /> : <KeyRound size={15} />}
                            {weixinAuthLoggedIn ? "管理授权" : "去授权登录"}
                          </button>
                        </div>
                      </div>

                      <div className="rounded-md border border-black/5 bg-[#fafafa] px-3.5 py-3 text-xs leading-5 text-slate-500">
                        小红书与 TikTok 默认可直接粘贴公开链接下载；如遇到平台访问验证，建议先在本机常用浏览器正常访问后再试。
                      </div>
                    </div>
                  )}

                  {settingsTab === "agent" && (
                    <div>
                      <div className="mb-4">
                        <h4 className="text-base font-semibold text-slate-900">桌面智能体接入（MCP）</h4>
                        <p className="mt-1 text-sm leading-5 text-slate-500">
                          自动识别本机安装路径，无损写入配置（保留原有其他 MCP 并生成 .bak 备份），重启智能体后即可发链接调用。
                        </p>
                      </div>

                      <div className="mb-3 grid grid-cols-2 gap-1 rounded-md bg-slate-100 p-1">
                        <button
                          type="button"
                          className={`rounded px-3 py-2 text-sm font-medium transition ${
                            agentTarget === "codex"
                              ? "bg-white text-wechat-700 shadow-sm"
                              : "text-slate-600 hover:text-slate-900"
                          }`}
                          onClick={() => {
                            setAgentTarget("codex");
                            setAgentFeedback({ tone: "idle", message: "" });
                          }}
                        >
                          Codex
                        </button>
                        <button
                          type="button"
                          className={`rounded px-3 py-2 text-sm font-medium transition ${
                            agentTarget === "antigravity"
                              ? "bg-white text-wechat-700 shadow-sm"
                              : "text-slate-600 hover:text-slate-900"
                          }`}
                          onClick={() => {
                            setAgentTarget("antigravity");
                            setAgentFeedback({ tone: "idle", message: "" });
                          }}
                        >
                          Antigravity
                        </button>
                      </div>

                      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-md border border-black/10 bg-slate-50 px-3 py-2 text-xs text-slate-600">
                        <span className="inline-flex items-center gap-1.5 font-medium">
                          {activeTargetInfo?.configured ? (
                            <>
                              <CheckCircle2 size={14} className="text-wechat-600" />
                              <span className="text-wechat-700">当前配置已接入</span>
                            </>
                          ) : (
                            <>
                              <AlertCircle size={14} className="text-slate-400" />
                              <span>尚未写入配置</span>
                            </>
                          )}
                        </span>
                        <span className="text-slate-500">
                          运行内核：
                          {agentInfo?.runtimeMode === "bundled-electron" ? "内置免 Node 模式" : "本机 Node.js"}
                        </span>
                      </div>

                      <div className="mb-3">
                        <div className="mb-1.5 flex items-center justify-between gap-2">
                          <label className="text-xs font-medium text-slate-700">
                            目标配置文件（如放在自定义位置可手动修改）
                          </label>
                          <button
                            type="button"
                            className="text-xs font-medium text-wechat-600 transition hover:text-wechat-700 disabled:text-slate-300"
                            disabled={agentLoading || agentApplying}
                            onClick={handlePickAgentConfigPath}
                          >
                            选择其他路径
                          </button>
                        </div>
                        <div className="break-all rounded-md border border-black/10 bg-[#fafafa] px-3 py-2 font-mono text-xs leading-5 text-slate-700">
                          {agentLoading ? "正在探测本机路径..." : activeTargetInfo?.configPath || "-"}
                        </div>
                      </div>

                      <label className="mb-3 flex cursor-pointer items-start gap-2 rounded-md border border-black/10 bg-slate-50 px-3 py-2.5 text-xs text-slate-600">
                        <input
                          type="checkbox"
                          className="mt-0.5 h-4 w-4 shrink-0 rounded border-slate-300 accent-wechat-500"
                          checked={agentInstallSkill}
                          disabled={agentApplying}
                          onChange={(event) => setAgentInstallSkill(event.target.checked)}
                        />
                        <span className="min-w-0 leading-5">
                          <span className="font-medium text-slate-700">同步写入智能体使用说明（SKILL.md）</span>
                          <span className="mt-0.5 block break-all text-slate-500">
                            将额外写入：{activeTargetInfo?.skillPath || "-"}
                          </span>
                        </span>
                      </label>

                      <div className="mb-3">
                        <div className="mb-1 text-xs font-medium text-slate-700">
                          将写入的本机配置片段（其他工具如 Cursor / Claude Desktop 也可复制参考）
                        </div>
                        <pre className="max-h-36 overflow-auto whitespace-pre-wrap break-all rounded-md border border-black/10 bg-slate-900 p-3 font-mono text-xs leading-5 text-slate-100">
                          {activeTargetInfo?.snippet || ""}
                        </pre>
                      </div>

                      {agentFeedback.message && (
                        <div
                          aria-live="polite"
                          className={`mb-3 rounded-md px-3 py-2 text-xs leading-5 ${
                            agentFeedback.tone === "success"
                              ? "bg-wechat-50 text-wechat-700"
                              : agentFeedback.tone === "error"
                                ? "bg-red-50 text-red-600"
                                : "bg-slate-50 text-slate-600"
                          }`}
                        >
                          {agentFeedback.message}
                        </div>
                      )}

                      <div className="flex items-center justify-end gap-2.5">
                        <button
                          type="button"
                          className="btn-secondary"
                          disabled={agentLoading || agentApplying || !activeTargetInfo?.snippet}
                          onClick={handleCopyAgentSnippet}
                        >
                          <Copy size={15} />
                          复制配置
                        </button>
                        <button
                          type="button"
                          className="btn-primary"
                          disabled={agentLoading || agentApplying || !activeTargetInfo}
                          onClick={handleApplyAgentIntegration}
                        >
                          {agentApplying ? <RefreshCw className="animate-spin" size={16} /> : <Plug size={16} />}
                          {activeTargetInfo?.configured ? "更新配置" : "一键写入配置"}
                        </button>
                      </div>
                    </div>
                  )}

                  {settingsTab === "about" && (
                    <div className="space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-black/10 bg-slate-50 p-3.5">
                        <div className="flex items-center gap-3">
                          <div className="grid h-9 w-9 shrink-0 place-items-center rounded-md bg-wechat-500 text-white">
                            <Download size={18} />
                          </div>
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="text-sm font-semibold text-slate-900">短视频采集助手</span>
                              {appVersion && (
                                <span className="rounded-full bg-white px-2 py-0.5 text-xs font-medium text-slate-600 ring-1 ring-black/5">
                                  v{appVersion}
                                </span>
                              )}
                            </div>
                            <p className="mt-0.5 text-xs text-slate-500">GNU GPL-3.0 开源协议 · GitHub 官方版本检测</p>
                          </div>
                        </div>
                        <button
                          type="button"
                          className="btn-secondary h-9 px-3 text-xs"
                          disabled={updateInstalling}
                          onClick={handleOpenUpdateReleasePage}
                        >
                          <ExternalLink size={14} />
                          GitHub 发布页
                        </button>
                      </div>

                      <div className="rounded-md border border-black/10 bg-slate-50 p-3">
                        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-medium text-slate-700">更新下载通道</span>
                          <span className="text-[11px] text-slate-400">支持 4 线程分片加速与官方 SHA-256 校验</span>
                        </div>
                        <div className="grid grid-cols-2 gap-1 rounded-md bg-slate-200/70 p-1 text-xs">
                          <button
                            type="button"
                            disabled={isUpdateActive || updateInstalling}
                            className={`rounded px-3 py-1.5 font-medium transition disabled:cursor-not-allowed disabled:opacity-60 ${
                              updateChannel === "mirror"
                                ? "bg-white text-wechat-700 shadow-sm"
                                : "text-slate-600 hover:text-slate-900"
                            }`}
                            onClick={() => void handleChangeUpdateChannel("mirror")}
                          >
                            国内加速通道（推荐）
                          </button>
                          <button
                            type="button"
                            disabled={isUpdateActive || updateInstalling}
                            className={`rounded px-3 py-1.5 font-medium transition disabled:cursor-not-allowed disabled:opacity-60 ${
                              updateChannel === "github"
                                ? "bg-white text-wechat-700 shadow-sm"
                                : "text-slate-600 hover:text-slate-900"
                            }`}
                            onClick={() => void handleChangeUpdateChannel("github")}
                          >
                            GitHub 官方直连
                          </button>
                        </div>
                      </div>

                      {updateChecking && (
                        <div className="flex items-center gap-3 rounded-md border border-black/10 bg-slate-50 px-4 py-4 text-sm text-slate-600">
                          <RefreshCw className="shrink-0 animate-spin text-wechat-600" size={18} />
                          <span>正在连接 GitHub 检查最新版本...</span>
                        </div>
                      )}

                      {!updateChecking && updateCheckError && (
                        <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm leading-6 text-red-700">
                          {updateCheckError}
                        </div>
                      )}

                      {!updateChecking && !updateCheckError && updateCheckResult && !updateCheckResult.hasUpdate && (
                        <div className="flex items-start gap-3 rounded-md border border-wechat-200 bg-wechat-50 px-4 py-3.5 text-sm text-wechat-800">
                          <CheckCircle2 className="mt-0.5 shrink-0 text-wechat-600" size={18} />
                          <div>
                            <p className="font-medium">当前已是最新版本（v{updateCheckResult.currentVersion}）</p>
                            <p className="mt-0.5 text-xs text-wechat-700">
                              GitHub 最新发布版本为 v{updateCheckResult.latestVersion}，无需更新。
                            </p>
                          </div>
                        </div>
                      )}

                      {!updateChecking && updateCheckResult?.hasUpdate && (
                        <div className="space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-wechat-200 bg-wechat-50 px-3.5 py-2.5 text-sm">
                            <span className="font-semibold text-wechat-800">
                              发现新版本：v{updateCheckResult.currentVersion} → v{updateCheckResult.latestVersion}
                            </span>
                            {updateCheckResult.recommendedKind === "patch" && updateCheckResult.patchAssetSize ? (
                              <span className="text-xs font-medium text-wechat-700">
                                增量包约 {(updateCheckResult.patchAssetSize / (1024 * 1024)).toFixed(1)} MB
                                {updateCheckResult.assetSize
                                  ? `（完整包 ${(updateCheckResult.assetSize / (1024 * 1024)).toFixed(1)} MB）`
                                  : ""}
                              </span>
                            ) : updateCheckResult.assetSize ? (
                              <span className="text-xs text-wechat-700">
                                安装包约 {(updateCheckResult.assetSize / (1024 * 1024)).toFixed(1)} MB
                              </span>
                            ) : null}
                          </div>

                          {updateCheckResult.releaseNotes && (
                            <div>
                              <div className="mb-1 text-xs font-medium text-slate-600">更新说明</div>
                              <div className="max-h-32 overflow-y-auto whitespace-pre-wrap break-words rounded-md border border-black/10 bg-[#fafafa] p-3 text-xs leading-5 text-slate-700">
                                {updateCheckResult.releaseNotes}
                              </div>
                            </div>
                          )}

                          <label className="flex cursor-pointer items-start gap-2 rounded-md border border-black/10 bg-slate-50 px-3 py-2.5 text-xs text-slate-600">
                            <input
                              type="checkbox"
                              className="mt-0.5 h-4 w-4 shrink-0 rounded border-slate-300 accent-wechat-500"
                              checked={updateAutoDeleteInstaller}
                              disabled={updateInstalling}
                              onChange={(event) => setUpdateAutoDeleteInstaller(event.target.checked)}
                            />
                            <span className="min-w-0 leading-5">
                              <span className="font-medium text-slate-700">安装完成后自动删除更新包</span>
                              <span className="mt-0.5 block text-slate-500">
                                新版启动确认升级成功后自动清理本地更新包文件；中途取消则保留。
                              </span>
                            </span>
                          </label>

                          {updateDownload.phase !== "idle" && (
                            <div className="rounded-md border border-black/10 bg-slate-50 p-3">
                              {updateDownload.phase !== "cancelled" && (
                                <ProgressBar
                                  progress={updateDownload.progress}
                                  tone={updateDownload.phase === "failed" ? "error" : "normal"}
                                />
                              )}
                              <div className={`${updateDownload.phase !== "cancelled" ? "mt-2" : ""} flex flex-wrap items-center justify-between gap-2 text-xs leading-5`}>
                                <span
                                  className={`min-w-0 break-words ${
                                    updateDownload.phase === "failed"
                                      ? "text-red-600"
                                      : updateDownload.phase === "done"
                                        ? "font-medium text-wechat-700"
                                        : "text-slate-600"
                                  }`}
                                >
                                  {updateDownload.message}
                                </span>
                                {updateDownload.phase === "downloading" &&
                                  typeof updateDownload.speedBytesPerSec === "number" &&
                                  updateDownload.speedBytesPerSec > 0 && (
                                    <span className="shrink-0 font-mono font-medium text-wechat-700">
                                      {formatSpeed(updateDownload.speedBytesPerSec)}
                                      {updateDownload.etaSeconds ? ` · ${formatEta(updateDownload.etaSeconds)}` : ""}
                                    </span>
                                  )}
                              </div>
                              {(updateDownload.phase === "downloading" || updateDownload.phase === "verifying") &&
                                updateDownload.channelLabel && (
                                  <p className="mt-1 text-[11px] text-slate-400">
                                    当前通道：{updateDownload.channelLabel}
                                  </p>
                                )}
                              {updateDownload.phase === "done" && updateDownload.filePath && (
                                <p className="mt-1 break-all font-mono text-xs leading-5 text-slate-500">
                                  {updateDownload.filePath}
                                </p>
                              )}
                            </div>
                          )}
                        </div>
                      )}

                      <div className="flex flex-wrap items-center justify-end gap-2.5 pt-1">
                        {!updateChecking && (!updateCheckResult || !updateCheckResult.hasUpdate) && (
                          <button type="button" className="btn-primary" onClick={runUpdateCheck}>
                            <RefreshCw size={15} />
                            {updateCheckResult ? "重新检查" : "检查更新"}
                          </button>
                        )}

                        {!updateChecking && updateCheckResult?.hasUpdate && !isUpdateActive && (
                          <button
                            type="button"
                            className="btn-secondary"
                            disabled={updateInstalling}
                            onClick={runUpdateCheck}
                          >
                            <RefreshCw size={15} />
                            重新检查
                          </button>
                        )}

                        {!updateChecking && updateCheckResult?.hasUpdate && updateDownload.phase === "downloading" && (
                          <button type="button" className="btn-danger" onClick={handleCancelUpdateDownload}>
                            <XCircle size={15} />
                            取消下载
                          </button>
                        )}

                        {!updateChecking && updateCheckResult?.hasUpdate && updateDownload.phase === "verifying" && (
                          <button type="button" className="btn-secondary" disabled>
                            <RefreshCw className="animate-spin" size={15} />
                            正在校验完整性...
                          </button>
                        )}

                        {!updateChecking &&
                          updateCheckResult?.hasUpdate &&
                          !isUpdateActive &&
                          updateDownload.phase !== "done" && (
                            <>
                              {updateCheckResult.patchDownloadUrl && updateCheckResult.downloadUrl && (
                                <button
                                  type="button"
                                  className="btn-secondary"
                                  onClick={() => void handleDownloadUpdate("full")}
                                >
                                  <Download size={15} />
                                  下载完整包
                                </button>
                              )}
                              {updateCheckResult.patchDownloadUrl ? (
                                <button
                                  type="button"
                                  className="btn-primary"
                                  onClick={() => void handleDownloadUpdate("patch")}
                                >
                                  <Download size={15} />
                                  极速增量更新
                                  {updateCheckResult.patchAssetSize
                                    ? `（${(updateCheckResult.patchAssetSize / (1024 * 1024)).toFixed(1)} MB）`
                                    : ""}
                                </button>
                              ) : updateCheckResult.downloadUrl ? (
                                <button
                                  type="button"
                                  className="btn-primary"
                                  onClick={() => void handleDownloadUpdate("full")}
                                >
                                  <Download size={15} />
                                  下载新版安装包
                                </button>
                              ) : null}
                            </>
                          )}

                        {!updateChecking && updateDownload.phase === "done" && updateDownload.filePath && (
                          <>
                            <button
                              type="button"
                              className="btn-secondary"
                              disabled={updateInstalling}
                              onClick={handleShowUpdateInFolder}
                            >
                              <FolderOpen size={15} />
                              打开文件夹
                            </button>
                            <button
                              type="button"
                              className="btn-primary"
                              disabled={updateInstalling}
                              onClick={handleInstallDownloadedUpdate}
                            >
                              {updateInstalling ? (
                                <RefreshCw className="animate-spin" size={15} />
                              ) : (
                                <ArrowUpCircle size={15} />
                              )}
                              {updateDownload.packageKind === "patch" ? "立即应用更新并重启" : "立即运行安装"}
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        );
      })()}
      {cloudSettingsOpen && (
        <div
          className="modal-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) handleCloseCloudSettings();
          }}
        >
          <div className="w-full max-w-md rounded-lg border border-black/5 bg-white p-5 shadow-2xl" role="dialog" aria-modal="true" aria-labelledby="cloud-settings-title">
            <div className="mb-4 flex items-start justify-between gap-4">
              <div>
                <h3 id="cloud-settings-title" className="text-lg font-semibold">云端算力设置</h3>
                <p className="mt-1 text-sm leading-5 text-slate-500">输入豆包语音 API Key，验证成功后可使用云端识别。</p>
              </div>
              {cloudConnection.state === "connected" ? (
                <CheckCircle2 className="mt-1 text-wechat-600" size={20} />
              ) : cloudConnection.state === "failed" ? (
                <XCircle className="mt-1 text-red-500" size={20} />
              ) : (
                <Cloud className="mt-1 text-slate-400" size={20} />
              )}
            </div>
            <label className="mb-2 block text-sm font-medium text-slate-700">API Key</label>
            <input
              className="w-full rounded-md border border-black/10 bg-[#fafafa] px-3 py-2 text-sm outline-none transition focus:border-wechat-500 focus:bg-white focus:ring-4 focus:ring-wechat-100"
              type="password"
              autoComplete="off"
              aria-describedby="cloud-connection-message"
              value={cloudApiKey}
              placeholder={cloudKeySaved ? "API Key 已安全保存，输入新 Key 可替换" : "粘贴火山引擎豆包语音 API Key"}
              onChange={(event) => {
                setCloudApiKey(event.target.value);
                setCloudConnection({ state: "idle", message: "API Key 已更新，请重新验证连接" });
              }}
            />
            <div
              id="cloud-connection-message"
              aria-live="polite"
              className={`mt-3 px-1 text-sm ${
                cloudConnection.state === "connected"
                  ? "text-wechat-700"
                  : cloudConnection.state === "failed"
                    ? "text-red-600"
                    : "text-slate-500"
              }`}
            >
              {cloudConnection.message}
            </div>
            <div className="mt-5 grid grid-cols-2 gap-3">
              <button
                className="btn-secondary w-full px-3"
                disabled={!cloudKeySaved || cloudConnection.state === "checking" || transcribing || copywritingBusy}
                onClick={handleClearCloudApiKey}
              >
                <Trash2 size={16} />
                清除 Key
              </button>
              <button className="btn-secondary w-full" disabled={cloudConnection.state === "checking"} onClick={handleCloseCloudSettings}>
                取消
              </button>
              <button className="btn-secondary w-full" disabled={cloudConnection.state === "checking"} onClick={handleValidateCloudAsr}>
                {cloudConnection.state === "checking" ? <RefreshCw className="animate-spin" size={16} /> : <ShieldCheck size={16} />}
                验证连接
              </button>
              <button className="btn-primary w-full" disabled={cloudConnection.state !== "connected"} onClick={() => setCloudSettingsOpen(false)}>
                使用云端算力
              </button>
            </div>
          </div>
        </div>
      )}
      {copywritingDone && (
        <div
          className="modal-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setCopywritingDone(undefined);
          }}
        >
          <div className="w-full max-w-md rounded-lg border border-black/5 bg-white p-5 shadow-2xl" role="dialog" aria-modal="true" aria-labelledby="copywriting-done-title">
            <div className="mb-4 flex items-start gap-3">
              <CheckCircle2 className="mt-0.5 shrink-0 text-wechat-600" size={22} />
              <div>
                <h3 id="copywriting-done-title" className="text-lg font-semibold">文案提取已完成</h3>
                <p className="mt-1 text-sm leading-5 text-slate-500">{copywritingDone.message}</p>
              </div>
            </div>
            <p className="break-all rounded-md bg-slate-50 px-3 py-2 text-xs leading-5 text-slate-500">{copywritingDone.outputPath}</p>
            <div className="mt-5 flex justify-end gap-3">
              <button className="btn-secondary" onClick={() => setCopywritingDone(undefined)}>
                关闭
              </button>
              <button className="btn-primary" onClick={handleOpenCopywritingOutput}>
                <FileText size={16} />
                打开 txt 文件
              </button>
            </div>
          </div>
        </div>
      )}
      {notice && (
        <div className="fixed bottom-5 right-5 z-40 flex max-w-md items-start gap-3 rounded-md border border-slate-200 bg-white px-4 py-3 text-sm text-slate-700 shadow-xl" role="status" aria-live="polite">
          <AlertCircle className="mt-0.5 shrink-0 text-wechat-600" size={17} />
          <span className="min-w-0 break-words leading-5">{notice}</span>
          <button className="ml-1 shrink-0 text-slate-400 transition hover:text-slate-700" title="关闭提示" aria-label="关闭提示" onClick={() => setNotice("")}>
            <X size={16} />
          </button>
        </div>
      )}
    </div>
  );
}

function ProgressBar({ progress, tone = "normal" }: { progress: number; tone?: "normal" | "warning" | "error" }) {
  const fillColor = tone === "error" ? "bg-red-500" : tone === "warning" ? "bg-amber-500" : "bg-wechat-500";
  return (
    <div
      className="h-2 overflow-hidden rounded-full bg-wechat-100"
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(Math.max(0, Math.min(100, progress)))}
    >
      <div className={`h-full rounded-full transition-all ${fillColor}`} style={{ width: `${Math.max(0, Math.min(100, progress))}%` }} />
    </div>
  );
}

function ProgressPulse() {
  return (
    <div className="mt-3 h-2 overflow-hidden rounded-full bg-wechat-100">
      <div className="h-full w-full animate-pulse rounded-full bg-wechat-500" />
    </div>
  );
}

function calculateTaskProgress(tasks: DownloadTask[]): number {
  if (tasks.length === 0) {
    return 0;
  }
  const progress = tasks.reduce((total, task) => {
    if (task.status === "done" || task.status === "failed") {
      return total + 1;
    }
    if (task.status === "parsing" || task.status === "downloading") {
      return total + Math.max(0, Math.min(100, task.progress)) / 100;
    }
    return total;
  }, 0);
  return Math.round((progress / tasks.length) * 100);
}

function formatSpeed(bytesPerSec: number): string {
  if (bytesPerSec >= 1024 * 1024) {
    return `${(bytesPerSec / (1024 * 1024)).toFixed(2)} MB/s`;
  }
  return `${Math.max(1, Math.round(bytesPerSec / 1024))} KB/s`;
}

function formatEta(seconds: number): string {
  if (seconds < 60) {
    return `剩余约 ${seconds} 秒`;
  }
  const minutes = Math.floor(seconds / 60);
  const remain = seconds % 60;
  if (minutes >= 60) {
    const hours = Math.floor(minutes / 60);
    const remMin = minutes % 60;
    return `剩余约 ${hours} 小时 ${remMin} 分`;
  }
  return remain > 0 ? `剩余约 ${minutes} 分 ${remain} 秒` : `剩余约 ${minutes} 分钟`;
}
