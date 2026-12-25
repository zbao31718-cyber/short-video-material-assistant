import fs from "node:fs";
import path from "node:path";
import { app, BrowserWindow } from "electron";
import type { Platform, ProfileCollectEvent, ProfileVideoItem } from "../shared/types.js";
import { ACCEPT_LANGUAGE, applyBrowserIdentity, getChromeUserAgent } from "./browser-env.js";

export interface ProfileCollectResult {
  profileUrl: string;
  profileName?: string;
  items: ProfileVideoItem[];
  totalCount?: number;
  filteredCount: number;
  warnings: string[];
}

type ProgressCallback = (event: ProfileCollectEvent) => void;

interface DomVideoItem {
  sourceUrl: string;
  title?: string;
}

interface ProfilePageState {
  profileName?: string;
  workCount?: number;
  scrollY: number;
  height: number;
  clientHeight: number;
  atBottom: boolean;
  noMoreText: boolean;
  domItems: DomVideoItem[];
}

interface XhsInitialProfileData {
  data?: unknown;
  hasMore?: boolean;
  error?: string;
}

interface ProfileCollectLogger {
  filePath: string;
  write: (event: string, details?: Record<string, unknown>) => void;
}

type MediaKind = "video" | "image" | "article" | "unknown";
type NetworkProfileItem = ProfileVideoItem & { mediaKind: MediaKind };

const MAX_SCROLLS = 360;
const MAX_STABLE_SCROLLS = 28;
const MAX_STABLE_SCROLLS_BELOW_TARGET = 36;
const MAX_COLLECT_MS = 300_000;
const MAX_LINKS = 500;
const MAX_PROFILE_LOGS = 20;

export async function collectProfileVideoLinks(
  inputText: string,
  onProgress?: ProgressCallback,
  existingWindow?: BrowserWindow
): Promise<ProfileCollectResult> {
  const profileUrl = extractFirstHttpUrl(inputText);
  if (!profileUrl) {
    throw new Error("没有识别到主页链接，请直接粘贴平台复制出来的整段主页分享文案也可以。");
  }
  const initialPlatform = detectPlatform(profileUrl);

  const logger = createProfileCollectLogger(profileUrl);
  const ownsWindow = !existingWindow || existingWindow.isDestroyed();
  const win =
    existingWindow && !existingWindow.isDestroyed()
      ? existingWindow
      : new BrowserWindow({
          width: 1180,
          height: 820,
          show: true,
          skipTaskbar: false,
          title: initialPlatform === "xiaohongshu" ? "小红书主页采集" : "抖音主页采集",
          webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
            backgroundThrottling: false
          }
        });
  applyBrowserIdentity(win.webContents);
  win.webContents.setAudioMuted(true);
  if (ownsWindow) {
    win.show();
    win.focus();
  }

  const warnings: string[] = [];
  const items = new Map<string, ProfileVideoItem>();
  const networkItems = new Map<string, NetworkProfileItem>();
  const filteredIds = new Set<string>();
  let inferredFilteredCount = 0;
  let stableScrolls = 0;
  let finalProfileUrl = profileUrl;
  let profileName = "";
  let targetWorkCount = 0;
  const targetProfileKeys = new Set<string>();
  let warnedAboutPartialCollection = false;
  const seenDomIds = new Set<string>();

  const report = (phase: ProfileCollectEvent["phase"], progress: number, message: string) => {
    onProgress?.({ phase, progress, message, collectedCount: items.size });
  };
  const getFilteredCount = () => filteredIds.size + inferredFilteredCount;
  const inferMissingFilteredCount = (reason: string, pageState?: ProfilePageState) => {
    if (targetWorkCount <= 0) {
      return getFilteredCount();
    }
    const missingCount = Math.max(0, targetWorkCount - items.size - filteredIds.size);
    if (missingCount > inferredFilteredCount) {
      inferredFilteredCount = missingCount;
      logger.write("infer-filtered-count", {
        reason,
        targetWorkCount,
        collectedCount: items.size,
        knownFilteredCount: filteredIds.size,
        inferredFilteredCount,
        atBottom: pageState?.atBottom,
        noMoreText: pageState?.noMoreText,
        scrollY: pageState?.scrollY,
        height: pageState?.height,
        clientHeight: pageState?.clientHeight
      });
    }
    return getFilteredCount();
  };
  logger.write("start", { profileUrl, reusedWindow: !ownsWindow });

  win.webContents.setWindowOpenHandler(({ url }) => {
    return isHttpUrl(url) ? { action: "allow" } : { action: "deny" };
  });
  win.webContents.on("will-navigate", (event, url) => {
    if (!isHttpUrl(url)) {
      event.preventDefault();
    }
  });
  win.webContents.on("will-frame-navigate" as "will-navigate", (event, url) => {
    if (!isHttpUrl(url)) {
      event.preventDefault();
    }
  });

  try {
    attachNetworkCollector(
      win,
      networkItems,
      (event) => onProgress?.(event),
      (name) => {
        if (!profileName && name) {
          profileName = name;
        }
      },
      () => targetProfileKeys,
      logger,
      filteredIds
    );
    report("opening", 5, "正在打开博主主页");
    const currentWindowUrl = win.webContents.getURL();
    if (isProfilePage(currentWindowUrl)) {
      finalProfileUrl = currentWindowUrl;
    } else {
      await win.loadURL(profileUrl, {
        userAgent: getChromeUserAgent(),
        extraHeaders: `Accept-Language: ${ACCEPT_LANGUAGE}`
      });
      finalProfileUrl = await waitForProfilePage(win, profileUrl);
    }
    addProfileKey(targetProfileKeys, extractProfileKey(finalProfileUrl));
    logger.write("profile-page", {
      finalProfileUrl,
      targetProfileKeys: [...targetProfileKeys]
    });

    if (!isProfilePage(finalProfileUrl)) {
      throw new Error("这个链接没有打开到博主主页，已停止采集，避免误下首页推荐视频。");
    }

    const activePlatform = detectPlatform(finalProfileUrl);
    if (activePlatform === "xiaohongshu") {
      const initialProfileData = await readXhsInitialProfileData(win);
      if (initialProfileData.data) {
        collectItemsFromJson(
          initialProfileData.data,
          networkItems,
          activePlatform,
          (name) => {
            if (!profileName && name) {
              profileName = name;
            }
          },
          targetProfileKeys,
          true,
          logger,
          "xiaohongshu-initial-state",
          filteredIds
        );
        appendVerifiedNetworkItems(items, networkItems, logger);
      }
      if (initialProfileData.hasMore === false && networkItems.size + filteredIds.size > 0) {
        targetWorkCount = networkItems.size + filteredIds.size;
      }
      logger.write("xiaohongshu-initial-state", {
        networkItems: networkItems.size,
        filteredCount: filteredIds.size,
        collectedCount: items.size,
        hasMore: initialProfileData.hasMore,
        error: initialProfileData.error
      });
    }
    if (activePlatform === "douyin") {
      const loggedIn = await hasDouyinLoginSession(win);
      logger.write("login-check", { platform: activePlatform, loggedIn });
      if (!loggedIn) {
        throw new Error("检测到当前抖音账号未登录。请先点击右上角「设置」→「平台授权」完成「抖音授权」后，再读取博主主页作品。");
      }
    } else {
      logger.write("login-check", { platform: activePlatform, skipped: true });
    }

    report("collecting", 15, "正在读取主页作品");
    const collectStartedAt = Date.now();
    for (let index = 0; index < MAX_SCROLLS && items.size < MAX_LINKS; index += 1) {
      const before = items.size;
      const pageState = await executeScrollStep(win);
      if (pageState.domItems.length > 0 || index % 10 === 0) {
        logger.write("dom-step", {
          index,
          domItems: pageState.domItems.length,
          collectedCount: items.size,
          scrollY: pageState.scrollY,
          height: pageState.height,
          clientHeight: pageState.clientHeight,
          atBottom: pageState.atBottom,
          noMoreText: pageState.noMoreText
        });
      }

      if (!profileName && pageState.profileName) {
        profileName = cleanTitle(pageState.profileName);
      }
      if (!targetWorkCount && pageState.workCount && pageState.workCount > 0) {
        targetWorkCount = pageState.workCount;
        logger.write("target-work-count", { targetWorkCount });
      }
      collectDomItems(pageState.domItems, items, networkItems, seenDomIds, filteredIds, logger);
      if (activePlatform === "xiaohongshu") {
        appendVerifiedNetworkItems(items, networkItems, logger);
      }

      stableScrolls = items.size === before ? stableScrolls + 1 : 0;
      const progress = getCollectProgress(index, items.size, targetWorkCount);
      if (targetWorkCount > 0 && (pageState.noMoreText || (pageState.atBottom && stableScrolls >= 1))) {
        const missingCount = Math.max(0, targetWorkCount - items.size - filteredIds.size);
        if (missingCount > 0 && (pageState.noMoreText || missingCount <= Math.max(3, Math.ceil(targetWorkCount * 0.03)))) {
          inferMissingFilteredCount(pageState.noMoreText ? "no-more-marker" : "bottom-reached", pageState);
        }
        logger.write("bottom-reached", {
          index,
          collectedCount: items.size,
          targetWorkCount,
          filteredCount: getFilteredCount(),
          atBottom: pageState.atBottom,
          noMoreText: pageState.noMoreText,
          scrollY: pageState.scrollY,
          height: pageState.height,
          clientHeight: pageState.clientHeight
        });
        if (pageState.noMoreText || items.size + getFilteredCount() >= targetWorkCount) {
          break;
        }
      }
      if (targetWorkCount > 0 && items.size + getFilteredCount() >= targetWorkCount) {
        break;
      }
      report("collecting", progress, formatCollectMessage(items.size, targetWorkCount, stableScrolls, getFilteredCount()));

      const stableLimit =
        targetWorkCount > 0 && items.size < Math.floor(targetWorkCount * 0.95) ? MAX_STABLE_SCROLLS_BELOW_TARGET : MAX_STABLE_SCROLLS;
      if (stableScrolls >= stableLimit) {
        if (targetWorkCount > 0 && items.size + getFilteredCount() < targetWorkCount && !warnedAboutPartialCollection) {
          warnedAboutPartialCollection = true;
          warnings.push(`页面暂时没有继续加载，已先读取 ${items.size} / ${targetWorkCount} 条作品。`);
        }
        break;
      }
      if (Date.now() - collectStartedAt >= MAX_COLLECT_MS) {
        if (targetWorkCount > 0 && items.size + getFilteredCount() < targetWorkCount && !warnedAboutPartialCollection) {
          warnedAboutPartialCollection = true;
          warnings.push(`读取时间较长，已先读取 ${items.size} / ${targetWorkCount} 条作品。`);
        }
        break;
      }
      await delay(stableScrolls > 0 ? 1800 : 1050);
    }

    removeFilteredItems(items, filteredIds, logger);

    if (activePlatform === "xiaohongshu") {
      appendVerifiedNetworkItems(items, networkItems, logger);
    }

    if (targetWorkCount > 0 && items.size + getFilteredCount() < targetWorkCount) {
      appendMissingNetworkItems(items, networkItems, targetWorkCount, getFilteredCount(), logger);
    }
    removeFilteredItems(items, filteredIds, logger);
    enrichItemsFromNetwork(items, networkItems);

    if (targetWorkCount > 0 && items.size + getFilteredCount() < targetWorkCount) {
      await waitForLateProfileItems(items, targetWorkCount, (event) => onProgress?.(event));
    }

    const filteredCount = getFilteredCount();
    const totalCount = targetWorkCount || items.size + filteredCount;
    const doneMessage =
      filteredCount > 0
        ? `读取完成，共 ${totalCount} 条作品，已过滤 ${filteredCount} 条非视频，视频 ${items.size} 条`
        : `读取完成，共 ${items.size} 条作品`;
    report("done", 100, warnings[0] || doneMessage);
    logger.write("done", {
      profileName,
      finalProfileUrl,
      targetWorkCount,
      collectedCount: items.size,
      filteredCount,
      inferredFilteredCount,
      warnings
    });
    if (targetWorkCount > 0 && items.size > Math.max(0, targetWorkCount - filteredCount)) {
      trimItems(items, Math.max(0, targetWorkCount - filteredCount));
      report("done", 100, doneMessage);
      logger.write("trimmed-to-target-count", { targetWorkCount, collectedCount: items.size });
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "博主主页采集失败";
    warnings.push(message);
    logger.write("failed", { message, collectedCount: items.size, finalProfileUrl, warnings });
    report("failed", 100, message);
  } finally {
    if (win.webContents.debugger.isAttached()) {
      win.webContents.debugger.detach();
    }
    if (ownsWindow && !win.isDestroyed()) {
      win.close();
    }
  }

  return {
    profileUrl: finalProfileUrl,
    profileName: profileName || undefined,
    items: targetWorkCount > 0 ? [...items.values()].slice(0, Math.max(0, targetWorkCount - getFilteredCount())) : [...items.values()],
    totalCount: targetWorkCount || items.size + getFilteredCount(),
    filteredCount: getFilteredCount(),
    warnings
  };
}

async function executeScrollStep(win: BrowserWindow): Promise<ProfilePageState> {
  return withTimeout(
    win.webContents.executeJavaScript(
      `(() => {
        const media = document.querySelector('video');
        if (media) {
          media.muted = true;
          media.pause();
        }
        const nameSelectors = ['[data-e2e="user-title"]', '[data-e2e="user-subtitle"]', 'h1', 'h2'];
        const profileName = nameSelectors
          .map(selector => document.querySelector(selector)?.textContent || '')
          .map(text => text.replace(/\\s+/g, ' ').trim())
          .find(Boolean) || (document.title || '').split('-')[0].trim();
        const pageText = (document.body?.innerText || '').replace(/\\s+/g, ' ');
        const noMoreText = /暂时没有更多了|没有更多了|已经到底了/.test(pageText);
        const workMatch = pageText.match(/作品\\s*(\\d{1,5})/);
        const workCount = workMatch ? Number(workMatch[1]) : 0;
        const isXhs = /xiaohongshu\\.com$/.test(location.hostname);
        const extractWorkId = url => isXhs
          ? (url.match(/\\/(?:explore|discovery\\/item)\\/([0-9a-f]{16,})/i)?.[1] ||
             url.match(/\\/user\\/profile\\/[0-9a-f]{16,}\\/([0-9a-f]{16,})/i)?.[1])
          : url.match(/\\/video\\/(\\d{8,})/)?.[1];
        const isWorkUrl = url => isXhs
          ? (/xiaohongshu\\.com\\/(?:explore|discovery\\/item)\\/[0-9a-f]{16,}/i.test(url) ||
             /xiaohongshu\\.com\\/user\\/profile\\/[0-9a-f]{16,}\\/[0-9a-f]{16,}/i.test(url))
          : /douyin\\.com\\/video\\/\\d{8,}/.test(url);
        const videoAnchors = [...document.querySelectorAll('a[href]')]
          .filter(anchor => {
            try {
              const url = new URL(anchor.getAttribute('href') || anchor.href || '', location.href).href;
              if (!isWorkUrl(url)) return false;
              const rect = anchor.getBoundingClientRect();
              if (rect.width < 90 || rect.height < 90) return false;
              const style = getComputedStyle(anchor);
              if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity || 1) === 0) return false;
              if (anchor.closest('[aria-hidden="true"], [hidden]')) return false;
              return true;
            } catch {
              return false;
            }
          });
        const containers = new Map();
        for (const anchor of videoAnchors) {
          let current = anchor.parentElement;
          let depth = 0;
          while (current && current !== document.body && depth < 8) {
            const rect = current.getBoundingClientRect();
            if (rect.width >= 280 && rect.height >= 120) {
              let bucket = containers.get(current);
              if (!bucket) {
                bucket = { element: current, ids: new Set(), area: Math.max(1, rect.width * rect.height), top: rect.top };
                containers.set(current, bucket);
              }
              const href = new URL(anchor.getAttribute('href') || anchor.href || '', location.href).href;
              const id = extractWorkId(href);
              if (id) bucket.ids.add(id);
            }
            current = current.parentElement;
            depth += 1;
          }
        }
        const containerList = [...containers.values()].filter(item => item.ids.size >= 4);
        const maxContainerCount = Math.max(0, ...containerList.map(item => item.ids.size));
        const workGrid = containerList
          .filter(item => item.ids.size >= Math.max(4, Math.floor(maxContainerCount * 0.85)))
          .sort((a, b) => a.area - b.area || b.ids.size - a.ids.size || a.top - b.top)[0]?.element || null;
        const anchorsToRead = isXhs
          ? [...videoAnchors].sort((a, b) => {
              const aProfile = /\\/user\\/profile\\//.test(a.href || '') ? 1 : 0;
              const bProfile = /\\/user\\/profile\\//.test(b.href || '') ? 1 : 0;
              return bProfile - aProfile;
            })
          : workGrid ? [...workGrid.querySelectorAll('a[href]')] : [];
        const seen = new Set();
        const domItems = anchorsToRead
          .map(anchor => {
            let sourceUrl = '';
            try { sourceUrl = new URL(anchor.getAttribute('href') || anchor.href || '', location.href).href; }
            catch { sourceUrl = ''; }
            const id = extractWorkId(sourceUrl);
            if (!id || seen.has(id)) return null;
            seen.add(id);
            const container = anchor.closest('li, article, [data-e2e], div') || anchor;
            const title = (anchor.getAttribute('title') || anchor.getAttribute('aria-label') || container.textContent || anchor.textContent || '')
              .replace(/\\s+/g, ' ')
              .replace(/^(已选择|播放|作品)/, '')
              .trim()
              .slice(0, 160);
            return { sourceUrl: isXhs ? sourceUrl : sourceUrl.split('?')[0], title };
          })
          .filter(Boolean);
        const distance = Math.max(520, Math.min(860, window.innerHeight * 0.78));
        const findScroller = (element) => {
          let current = element;
          while (current && current !== document.body && current !== document.documentElement) {
            if (current.scrollHeight > current.clientHeight + 120) {
              return current;
            }
            current = current.parentElement;
          }
          return document.scrollingElement || document.documentElement || document.body;
        };
        const scroller = findScroller(workGrid || document.body);
        const beforeTop = scroller.scrollTop || window.scrollY || 0;
        if (scroller === document.scrollingElement || scroller === document.documentElement || scroller === document.body) {
          window.scrollBy({ top: distance, left: 0, behavior: 'auto' });
          document.dispatchEvent(new WheelEvent('wheel', { deltaY: distance, bubbles: true, cancelable: true }));
          window.dispatchEvent(new Event('scroll'));
        } else {
          scroller.scrollTop = Math.min(scroller.scrollTop + distance, scroller.scrollHeight);
          scroller.dispatchEvent(new WheelEvent('wheel', { deltaY: distance, bubbles: true, cancelable: true }));
          scroller.dispatchEvent(new Event('scroll', { bubbles: true }));
        }
        const afterTop = scroller.scrollTop || window.scrollY || beforeTop;
        const height = scroller.scrollHeight || document.documentElement.scrollHeight || document.body?.scrollHeight || 0;
        const clientHeight = scroller.clientHeight || window.innerHeight || 0;
        const maxScrollTop = Math.max(0, height - clientHeight);
        const atBottom = noMoreText || maxScrollTop - afterTop <= 24;
        return {
          profileName,
          workCount,
          scrollY: afterTop,
          height,
          clientHeight,
          atBottom,
          noMoreText,
          domItems
        };
      })()`,
      true
    ),
    5000,
    { scrollY: 0, height: 0, clientHeight: 0, atBottom: false, noMoreText: false, domItems: [] }
  );
}

function getCollectProgress(scrollIndex: number, collectedCount: number, targetWorkCount: number): number {
  if (targetWorkCount > 0) {
    return Math.min(92, 15 + Math.round((collectedCount / targetWorkCount) * 75));
  }
  return Math.min(92, 15 + Math.round((scrollIndex / MAX_SCROLLS) * 77));
}

function createProfileCollectLogger(profileUrl: string): ProfileCollectLogger {
  const dir = path.join(app.getPath("userData"), "logs");
  fs.mkdirSync(dir, { recursive: true });
  removeOldProfileLogs(dir);
  const filePath = path.join(dir, `profile-collect-${formatLogTimestamp(new Date())}.jsonl`);
  const write = (event: string, details: Record<string, unknown> = {}) => {
    try {
      fs.appendFileSync(
        filePath,
        `${JSON.stringify({
          time: new Date().toISOString(),
          event,
          profileUrl,
          ...details
        })}\n`,
        "utf8"
      );
    } catch {
      // Logging should never interrupt collection.
    }
  };
  return { filePath, write };
}

function removeOldProfileLogs(logDirectory: string): void {
  try {
    const logs = fs
      .readdirSync(logDirectory, { withFileTypes: true })
      .filter((entry) => entry.isFile() && /^profile-collect-.*\.jsonl$/i.test(entry.name))
      .map((entry) => {
        const filePath = path.join(logDirectory, entry.name);
        return { filePath, modifiedAt: fs.statSync(filePath).mtimeMs };
      })
      .sort((a, b) => b.modifiedAt - a.modifiedAt);
    for (const log of logs.slice(MAX_PROFILE_LOGS - 1)) {
      fs.rmSync(log.filePath, { force: true });
    }
  } catch {
    // Log retention must never interrupt profile collection.
  }
}

async function hasDouyinLoginSession(win: BrowserWindow): Promise<boolean> {
  try {
    const cookies = await win.webContents.session.cookies.get({ url: "https://www.douyin.com" });
    const loginCookieNames = new Set(["sessionid", "sessionid_ss", "sid_guard", "sid_tt", "uid_tt", "uid_tt_ss"]);
    return cookies.some((cookie) => loginCookieNames.has(cookie.name) && Boolean(cookie.value));
  } catch {
    return false;
  }
}

async function readXhsInitialProfileData(win: BrowserWindow): Promise<XhsInitialProfileData> {
  try {
    const serialized = (await win.webContents.executeJavaScript(
      `(() => {
        const state = window.__INITIAL_STATE__ || {};
        const user = state.user || {};
        const unwrap = value => value && typeof value === 'object' && ('value' in value || '_value' in value)
          ? (value.value ?? value._value)
          : value;
        const noteQueries = unwrap(user.noteQueries);
        const queries = Array.isArray(noteQueries) ? noteQueries : [];
        const activeQuery = queries.find(query => query && typeof query.hasMore === 'boolean');
        const plainNotes = [];
        const visited = new WeakSet();
        const visitNotes = (value, depth = 0) => {
          if (!value || depth > 8) return;
          if (Array.isArray(value)) {
            value.forEach(item => visitNotes(item, depth + 1));
            return;
          }
          if (typeof value !== 'object') return;
          if (visited.has(value)) return;
          visited.add(value);
          const card = value.noteCard || value.note_card || value;
          const noteId = card.noteId || card.note_id || (value.noteCard || value.note_card ? value.id : '');
          const noteType = card.type || card.noteType || card.note_type || '';
          const title = card.displayTitle || card.display_title || card.title || card.desc || '';
          const cardUser = card.user || card.userInfo || card.user_info || value.user || {};
          if (noteId || (title && noteType)) {
            plainNotes.push({
              noteId: String(noteId || ''),
              type: String(noteType || ''),
              displayTitle: String(title || ''),
              xsecToken: String(card.xsecToken || card.xsec_token || value.xsecToken || value.xsec_token || ''),
              user: {
                userId: String(cardUser.userId || cardUser.user_id || cardUser.userid || cardUser.id || ''),
                nickname: String(cardUser.nickname || cardUser.nickName || cardUser.name || '')
              }
            });
          }
          Object.values(value)
            .filter(nested => nested && typeof nested === 'object' && nested !== card)
            .slice(0, 80)
            .forEach(nested => visitNotes(nested, depth + 1));
        };
        visitNotes(unwrap(user.notes) || []);
        return JSON.stringify({
          data: { notes: plainNotes },
          hasMore: activeQuery ? activeQuery.hasMore : undefined
        });
      })()`,
      true
    )) as string;
    const parsed = JSON.parse(serialized || "{}") as XhsInitialProfileData;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (error) {
    return {
      error: error instanceof Error ? error.message : String(error)
    };
  }
}

function formatCollectMessage(collectedCount: number, targetWorkCount: number, stableScrolls: number, filteredCount = 0): string {
  const countText = targetWorkCount > 0 ? `${collectedCount} / ${targetWorkCount}` : `${collectedCount}`;
  const filteredText = filteredCount > 0 ? `，已过滤 ${filteredCount} 条非视频` : "";
  if (stableScrolls >= 3) {
    return `已读取 ${countText} 条视频${filteredText}，正在尝试继续加载`;
  }
  return `已读取 ${countText} 条视频${filteredText}`;
}

function attachNetworkCollector(
  win: BrowserWindow,
  items: Map<string, NetworkProfileItem>,
  report: ProgressCallback,
  onProfileName: (name: string) => void,
  getTargetProfileKeys: () => Set<string>,
  logger: ProfileCollectLogger,
  filteredIds: Set<string>
): void {
  try {
    win.webContents.debugger.attach("1.3");
    win.webContents.debugger.sendCommand("Network.enable");
    win.webContents.debugger.on("message", (_event, method, params) => {
      if (method !== "Network.responseReceived") {
        return;
      }
      const responseUrl = String(params.response?.url || "");
      if (!/aweme\/v1\/web\/aweme\/post|aweme\/v1\/web\/post|\/api\/post\/item_list|\/api\/sns\/web\/v1\/user_posted/i.test(responseUrl)) {
        return;
      }

      void win.webContents.debugger
        .sendCommand("Network.getResponseBody", { requestId: params.requestId })
        .then((bodyResult) => {
          if (typeof bodyResult.body !== "string") {
            return;
          }
          const body = bodyResult.base64Encoded ? Buffer.from(bodyResult.body, "base64").toString("utf8") : bodyResult.body;
          const json = JSON.parse(body);
          const platform = detectPlatform(responseUrl);
          if (platform === "xiaohongshu") {
            try {
              const endpointProfileKey = new URL(responseUrl).searchParams.get("user_id") || "";
              addProfileKey(getTargetProfileKeys(), endpointProfileKey);
            } catch {
              // The final profile URL will provide the author key after navigation.
            }
          }
          collectItemsFromJson(json, items, platform, onProfileName, getTargetProfileKeys(), true, logger, responseUrl, filteredIds);
          report({
            phase: "collecting",
            progress: Math.min(92, 20 + items.size),
            message: `已读取 ${items.size} 条作品`,
            collectedCount: items.size
          });
        })
        .catch(() => undefined);
    });
  } catch {
    // Scrolling can still trigger later network responses when debugger attachment succeeds on retry.
  }
}

function collectItemsFromJson(
  value: unknown,
  items: Map<string, NetworkProfileItem>,
  platform: Platform,
  onProfileName: (name: string) => void,
  targetProfileKeys: Set<string>,
  strictAuthorMatch = false,
  logger?: ProfileCollectLogger,
  source = "unknown",
  filteredIds?: Set<string>
): void {
  if (platform === "xiaohongshu") {
    for (const list of findXhsNoteLists(value)) {
      for (const item of list) {
        collectXhsNoteRecord(item, items, onProfileName, targetProfileKeys, strictAuthorMatch, logger, source, filteredIds);
      }
    }
    return;
  }
  for (const list of findAwemeLists(value)) {
    for (const item of list) {
      collectAwemeRecord(item, items, platform, onProfileName, targetProfileKeys, strictAuthorMatch, logger, source, filteredIds);
    }
  }
}

function findXhsNoteLists(value: unknown): Array<Array<Record<string, unknown>>> {
  if (!value || typeof value !== "object") {
    return [];
  }
  if (Array.isArray(value)) {
    const isNoteList = value.some((item) => {
        if (!item || typeof item !== "object") {
          return false;
        }
        const record = item as Record<string, unknown>;
        const note = objectValue(record.noteCard) || record;
        return Boolean(stringValue(note.noteId) || stringValue(note.note_id) || (record.noteCard && stringValue(record.id)));
      });
    if (isNoteList) {
      return [value.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))];
    }
    return value.flatMap((item) => findXhsNoteLists(item));
  }

  const lists: Array<Array<Record<string, unknown>>> = [];
  for (const nested of Object.values(value)) {
    lists.push(...findXhsNoteLists(nested));
  }
  return lists;
}

function collectXhsNoteRecord(
  record: Record<string, unknown>,
  items: Map<string, NetworkProfileItem>,
  onProfileName: (name: string) => void,
  targetProfileKeys: Set<string>,
  strictAuthorMatch: boolean,
  logger?: ProfileCollectLogger,
  source = "unknown",
  filteredIds?: Set<string>
): void {
  const note = objectValue(record.noteCard) || record;
  const id = stringValue(note.noteId) || stringValue(note.note_id) || (record.noteCard ? stringValue(record.id) : undefined);
  if (!id || !/^[0-9a-f]{16,}$/i.test(id)) {
    return;
  }

  const author = objectValue(note.user) || objectValue(note.userInfo) || objectValue(record.user);
  const nickname = stringValue(author?.nickName) || stringValue(author?.nickname) || stringValue(author?.name);
  if (nickname) {
    onProfileName(cleanTitle(nickname));
  }
  const authorKeys = getXhsAuthorProfileKeys(author);
  const title =
    stringValue(note.displayTitle) ||
    stringValue(note.display_title) ||
    stringValue(note.title) ||
    stringValue(note.desc);
  const noteType = (stringValue(note.type) || stringValue(note.noteType) || stringValue(note.note_type) || "").toLowerCase();
  const mediaKind: MediaKind =
    noteType === "video" || Boolean(note.video || note.videoInfo || note.video_info)
      ? "video"
      : noteType === "normal" || noteType.includes("image")
        ? "image"
        : "unknown";

  if (strictAuthorMatch) {
    if (targetProfileKeys.size === 0 || authorKeys.length === 0 || !authorKeys.some((key) => targetProfileKeys.has(key))) {
      logger?.write("reject-item", {
        reason: targetProfileKeys.size === 0 ? "missing-target-profile-key" : authorKeys.length === 0 ? "missing-author-key" : "author-mismatch",
        source,
        platform: "xiaohongshu",
        id,
        title: cleanTitle(title),
        authorKeys,
        targetProfileKeys: [...targetProfileKeys]
      });
      return;
    }
  }

  for (const key of authorKeys) {
    targetProfileKeys.add(key);
  }
  if (mediaKind !== "video") {
    filteredIds?.add(id);
    logger?.write("filter-item", {
      reason: "non-video-work",
      source,
      platform: "xiaohongshu",
      id,
      title: cleanTitle(title),
      mediaKind,
      noteType
    });
    return;
  }

  const xsecToken =
    stringValue(note.xsecToken) ||
    stringValue(note.xsec_token) ||
    stringValue(record.xsecToken) ||
    stringValue(record.xsec_token);
  const sourceUrl =
    "https://www.xiaohongshu.com/explore/" +
    id +
    (xsecToken ? "?xsec_token=" + encodeURIComponent(xsecToken) + "&xsec_source=pc_user" : "");
  if (addNetworkVideoItem(items, sourceUrl, title, "xiaohongshu", mediaKind)) {
    logger?.write("accept-item", {
      source,
      platform: "xiaohongshu",
      id,
      title: cleanTitle(title),
      authorKeys,
      targetProfileKeys: [...targetProfileKeys]
    });
  }
}

function findAwemeLists(value: unknown, keyHint = ""): Array<Array<Record<string, unknown>>> {
  if (!value || typeof value !== "object") {
    return [];
  }

  if (Array.isArray(value)) {
    const isPostList =
      /aweme|item|post/i.test(keyHint) &&
      value.some((item) => item && typeof item === "object" && ("aweme_id" in item || "awemeId" in item || "item_id" in item));
    if (isPostList) {
      return [value.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))];
    }
    return value.flatMap((item) => findAwemeLists(item));
  }

  const lists: Array<Array<Record<string, unknown>>> = [];
  for (const [key, nested] of Object.entries(value)) {
    lists.push(...findAwemeLists(nested, key));
  }
  return lists;
}

function collectAwemeRecord(
  record: Record<string, unknown>,
  items: Map<string, NetworkProfileItem>,
  platform: Platform,
  onProfileName: (name: string) => void,
  targetProfileKeys: Set<string>,
  strictAuthorMatch: boolean,
  logger?: ProfileCollectLogger,
  source = "unknown",
  filteredIds?: Set<string>
): void {
  const author = record.author as Record<string, unknown> | undefined;
  const nickname = stringValue(author?.nickname) || stringValue(author?.unique_id) || stringValue(author?.short_id);
  if (nickname) {
    onProfileName(cleanTitle(nickname));
  }
  const authorKeys = getAuthorProfileKeys(author);
  const id = stringValue(record.aweme_id) || stringValue(record.awemeId) || stringValue(record.item_id);
  if (!id || !/^\d{8,}$/.test(id)) {
    return;
  }

  const title = stringValue(record.desc) || stringValue(record.title) || stringValue(record.share_title);
  const mediaKind = detectMediaKind(record);
  if (strictAuthorMatch) {
    if (targetProfileKeys.size === 0) {
      logger?.write("reject-item", {
        reason: "missing-target-profile-key",
        source,
        id,
        title: cleanTitle(title),
        authorKeys
      });
      return;
    }
    if (authorKeys.length === 0) {
      logger?.write("reject-item", {
        reason: "missing-author-key",
        source,
        id,
        title: cleanTitle(title),
        targetProfileKeys: [...targetProfileKeys]
      });
      return;
    }
    if (!authorKeys.some((key) => targetProfileKeys.has(key))) {
      logger?.write("reject-item", {
        reason: "author-mismatch",
        source,
        id,
        title: cleanTitle(title),
        authorKeys,
        targetProfileKeys: [...targetProfileKeys]
      });
      return;
    }
  }

  for (const key of authorKeys) {
    targetProfileKeys.add(key);
  }

  if (mediaKind !== "video") {
    filteredIds?.add(id);
    logger?.write("filter-item", {
      reason: "non-video-work",
      source,
      id,
      title: cleanTitle(title),
      mediaKind,
      awemeType: primitiveToString(record.aweme_type) || primitiveToString(record.awemeType)
    });
    return;
  }

  const sourceUrl = platform === "tiktok" ? `https://www.tiktok.com/@user/video/${id}` : `https://www.douyin.com/video/${id}`;
  if (addNetworkVideoItem(items, sourceUrl, title, platform, mediaKind)) {
    logger?.write("accept-item", {
      source,
      id,
      title: cleanTitle(title),
      authorKeys,
      targetProfileKeys: [...targetProfileKeys]
    });
  }
}

function collectDomItems(
  domItems: DomVideoItem[],
  items: Map<string, ProfileVideoItem>,
  networkItems: Map<string, NetworkProfileItem>,
  seenDomIds: Set<string>,
  filteredIds: Set<string>,
  logger: ProfileCollectLogger
): void {
  for (const item of domItems) {
    const platform = detectPlatform(item.sourceUrl);
    if (platform !== "douyin" && platform !== "xiaohongshu") {
      continue;
    }
    const id = extractContentId(item.sourceUrl);
    if (!id || seenDomIds.has(id)) {
      continue;
    }
    if (filteredIds.has(id)) {
      seenDomIds.add(id);
      logger.write("reject-dom-item", {
        reason: "already-filtered-non-video",
        id,
        title: cleanTitle(item.title),
        sourceUrl: item.sourceUrl
      });
      continue;
    }
    const networkItem = networkItems.get(id);
    if (platform === "xiaohongshu" && !networkItem) {
      logger.write("skip-dom-item", {
        reason: "waiting-for-xhs-network-metadata",
        id,
        title: cleanTitle(item.title),
        sourceUrl: item.sourceUrl
      });
      continue;
    }
    seenDomIds.add(id);
    if (networkItem && networkItem.mediaKind !== "video") {
      logger.write("reject-dom-item", {
        reason: "non-video-work",
        id,
        title: cleanTitle(networkItem.title || item.title),
        sourceUrl: item.sourceUrl,
        mediaKind: networkItem.mediaKind
      });
      continue;
    }
    const title = networkItem?.title || item.title;
    if (!networkItem && isSuspiciousDomTitle(title)) {
      logger.write("reject-dom-item", {
        reason: "suspicious-dom-title",
        id,
        title: cleanTitle(title),
        sourceUrl: item.sourceUrl
      });
      continue;
    }
    if (addVideoItem(items, networkItem?.sourceUrl || item.sourceUrl, title, platform)) {
      logger.write("accept-dom-item", {
        reason: "logged-in-profile-dom-order",
        id,
        title: cleanTitle(title),
        sourceUrl: item.sourceUrl,
        hasNetworkTitle: Boolean(networkItem?.title)
      });
      continue;
    }
    logger.write("skip-dom-item", {
      reason: "duplicate-or-invalid",
      id,
      title: cleanTitle(item.title),
      sourceUrl: item.sourceUrl
    });
  }
}

function trimItems(items: Map<string, ProfileVideoItem>, limit: number): void {
  for (const id of [...items.keys()].slice(limit)) {
    items.delete(id);
  }
}

function removeFilteredItems(items: Map<string, ProfileVideoItem>, filteredIds: Set<string>, logger: ProfileCollectLogger): void {
  for (const id of filteredIds) {
    const item = items.get(id);
    if (!item) {
      continue;
    }
    items.delete(id);
    logger.write("remove-filtered-item", {
      reason: "non-video-work",
      id,
      title: item.title,
      sourceUrl: item.sourceUrl,
      collectedCount: items.size
    });
  }
}

function appendMissingNetworkItems(
  items: Map<string, ProfileVideoItem>,
  networkItems: Map<string, NetworkProfileItem>,
  targetWorkCount: number,
  filteredCount: number,
  logger: ProfileCollectLogger
): void {
  const targetVideoCount = Math.max(0, targetWorkCount - filteredCount);
  for (const [id, item] of networkItems) {
    if (items.size >= targetVideoCount) {
      break;
    }
    if (items.has(id)) {
      continue;
    }
    if (item.mediaKind !== "video") {
      logger.write("skip-network-item", {
        reason: "non-video-work",
        id,
        title: item.title,
        mediaKind: item.mediaKind
      });
      continue;
    }
    items.set(id, item);
    logger.write("append-network-item", {
      reason: "dom-missing-author-verified-network-item",
      id,
      title: item.title,
      sourceUrl: item.sourceUrl,
      collectedCount: items.size
    });
  }
}

function appendVerifiedNetworkItems(
  items: Map<string, ProfileVideoItem>,
  networkItems: Map<string, NetworkProfileItem>,
  logger: ProfileCollectLogger
): void {
  for (const [id, item] of networkItems) {
    if (item.mediaKind !== "video" || items.has(id)) {
      continue;
    }
    items.set(id, item);
    logger.write("append-network-item", {
      reason: "author-verified-profile-order",
      id,
      title: item.title,
      sourceUrl: item.sourceUrl,
      collectedCount: items.size
    });
  }
}

function enrichItemsFromNetwork(items: Map<string, ProfileVideoItem>, networkItems: Map<string, NetworkProfileItem>): void {
  for (const [id, item] of items) {
    const networkItem = networkItems.get(id);
    if (!networkItem?.title) {
      continue;
    }
    item.title = networkItem.title;
    item.description = networkItem.description || networkItem.title;
  }
}

async function waitForLateProfileItems(
  items: Map<string, ProfileVideoItem>,
  targetWorkCount: number,
  report: ProgressCallback
): Promise<void> {
  let stableRounds = 0;
  let previousCount = items.size;
  for (let round = 0; round < 12 && items.size < targetWorkCount; round += 1) {
    await delay(900);
    if (items.size === previousCount) {
      stableRounds += 1;
    } else {
      stableRounds = 0;
      previousCount = items.size;
      report({
        phase: "collecting",
        progress: Math.min(96, 90 + round),
        message: `继续等待作品加载，已读取 ${items.size} / ${targetWorkCount} 条`,
        collectedCount: items.size
      });
    }
    if (stableRounds >= 5) {
      break;
    }
  }
}

async function waitForProfilePage(win: BrowserWindow, originalUrl: string): Promise<string> {
  let latestUrl = win.webContents.getURL() || originalUrl;
  for (let index = 0; index < 20; index += 1) {
    latestUrl = win.webContents.getURL() || latestUrl;
    if (isProfilePage(latestUrl)) {
      return latestUrl;
    }

    const userLink = (await win.webContents
      .executeJavaScript(
        `(() => {
          const links = [...document.querySelectorAll('a[href]')]
            .map(anchor => {
              try { return new URL(anchor.getAttribute('href') || anchor.href || '', location.href).href; }
              catch { return ''; }
            })
            .filter(url => /douyin\\.com\\/user\\//.test(url) || /douyin\\.com\\/share\\/user\\//.test(url) || /tiktok\\.com\\/@/.test(url) || /xiaohongshu\\.com\\/user\\/profile\\//.test(url));
          return links[0] || '';
        })()`,
        true
      )
      .catch(() => "")) as string;

    if (userLink && isHttpUrl(userLink)) {
      await win.loadURL(userLink);
      latestUrl = win.webContents.getURL() || userLink;
      if (isProfilePage(latestUrl)) {
        return latestUrl;
      }
    }

    await delay(500);
  }
  return latestUrl;
}

function addVideoItem(items: Map<string, ProfileVideoItem>, sourceUrl: string, title: string | undefined, platform: Platform): boolean {
  if (!isHttpUrl(sourceUrl)) {
    return false;
  }
  const id = extractContentId(sourceUrl);
  if (!id || items.has(id)) {
    return false;
  }

  items.set(id, {
    id,
    sourceUrl: normalizeProfileSourceUrl(sourceUrl, platform),
    title: cleanTitle(title) || `作品 ${items.size + 1}`,
    description: cleanTitle(title),
    platform
  });
  return true;
}

function addNetworkVideoItem(
  items: Map<string, NetworkProfileItem>,
  sourceUrl: string,
  title: string | undefined,
  platform: Platform,
  mediaKind: MediaKind
): boolean {
  if (!isHttpUrl(sourceUrl)) {
    return false;
  }
  const id = extractContentId(sourceUrl);
  if (!id || items.has(id)) {
    return false;
  }

  items.set(id, {
    id,
    sourceUrl: normalizeProfileSourceUrl(sourceUrl, platform),
    title: cleanTitle(title) || `作品 ${items.size + 1}`,
    description: cleanTitle(title),
    platform,
    mediaKind
  });
  return true;
}

function extractContentId(sourceUrl: string): string | undefined {
  return (
    sourceUrl.match(/\/video\/(\d{8,})/)?.[1] ||
    sourceUrl.match(/\/(?:explore|discovery\/item)\/([0-9a-f]{16,})/i)?.[1] ||
    sourceUrl.match(/\/user\/profile\/[0-9a-f]{16,}\/([0-9a-f]{16,})/i)?.[1]
  );
}

function normalizeProfileSourceUrl(sourceUrl: string, platform: Platform): string {
  if (platform !== "xiaohongshu") {
    return sourceUrl.split("?")[0];
  }
  try {
    const parsed = new URL(sourceUrl);
    parsed.hash = "";
    return parsed.toString();
  } catch {
    return sourceUrl;
  }
}

function extractFirstHttpUrl(input: string): string | undefined {
  const match = input.match(/https?:\/\/[^\s"'<>，。；！？）】]+/i);
  return match?.[0]?.replace(/[.,;!?，。；！？]+$/, "");
}

function extractProfileKey(url: string): string {
  try {
    const parsed = new URL(url);
    const path = decodeURIComponent(parsed.pathname);
    const xhsMatch = path.match(/\/user\/profile\/([^/?#]+)/i);
    if (xhsMatch?.[1]) {
      return normalizeProfileKey(xhsMatch[1]);
    }
    const douyinMatch = path.match(/\/(?:share\/)?user\/([^/?#]+)/i);
    if (douyinMatch?.[1]) {
      return normalizeProfileKey(douyinMatch[1]);
    }
    const tiktokMatch = path.match(/^\/@([^/?#]+)/i);
    if (tiktokMatch?.[1]) {
      return normalizeProfileKey(tiktokMatch[1]);
    }
    return normalizeProfileKey(parsed.searchParams.get("sec_user_id") || parsed.searchParams.get("user_id") || "");
  } catch {
    return "";
  }
}

function getAuthorProfileKeys(author: Record<string, unknown> | undefined): string[] {
  if (!author) {
    return [];
  }
  return [
    stringValue(author.sec_uid),
    stringValue(author.secUid),
    stringValue(author.uid),
    stringValue(author.user_id),
    stringValue(author.unique_id),
    stringValue(author.short_id)
  ]
    .map((value) => normalizeProfileKey(value || ""))
    .filter(Boolean);
}

function getXhsAuthorProfileKeys(author: Record<string, unknown> | undefined): string[] {
  if (!author) {
    return [];
  }
  return [stringValue(author.userId), stringValue(author.user_id), stringValue(author.userid), stringValue(author.id)]
    .map((value) => normalizeProfileKey(value || ""))
    .filter(Boolean);
}

function addProfileKey(keys: Set<string>, value: string): void {
  const normalized = normalizeProfileKey(value);
  if (normalized) {
    keys.add(normalized);
  }
}

function isProfilePage(url: string): boolean {
  return (
    /douyin\.com\/user\//i.test(url) ||
    /douyin\.com\/share\/user\//i.test(url) ||
    /iesdouyin\.com\/share\/user\//i.test(url) ||
    /tiktok\.com\/@[^/]+\/?$/i.test(url.split("?")[0]) ||
    /xiaohongshu\.com\/user\/profile\/[^/?#]+/i.test(url)
  );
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
  return "unknown";
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function objectValue(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

function primitiveToString(value: unknown): string | undefined {
  if (typeof value === "string" && value.trim()) {
    return value.trim();
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  return undefined;
}

function cleanTitle(value?: string): string {
  return (value || "").replace(/\s+/g, " ").trim().slice(0, 120);
}

function isSuspiciousDomTitle(value?: string): boolean {
  const title = cleanTitle(value);
  return /^热门[:：]/.test(title) || title.includes("抖音官网") || title.includes("视频大全");
}

function detectMediaKind(record: Record<string, unknown>): MediaKind {
  const awemeType = Number(primitiveToString(record.aweme_type) || primitiveToString(record.awemeType) || NaN);
  if ([68, 150].includes(awemeType)) {
    return "article";
  }

  const hasImages =
    nonEmptyArray(record.images) ||
    nonEmptyArray(record.image_infos) ||
    nonEmptyArray(record.imageInfos) ||
    nonEmptyArray(record.img_bitrate) ||
    Boolean(record.image_post_info || record.imagePostInfo);
  const hasVideo = hasUsableVideo(record.video);

  if (hasImages && !hasVideo) {
    return "article";
  }
  return hasVideo ? "video" : "unknown";
}

function hasUsableVideo(value: unknown): boolean {
  if (!value || typeof value !== "object") {
    return false;
  }
  const video = value as Record<string, unknown>;
  const addressKeys = ["play_addr", "playAddr", "download_addr", "downloadAddr", "playApi", "bit_rate", "bitRate"];
  return addressKeys.some((key) => {
    const nested = video[key];
    if (Array.isArray(nested)) {
      return nested.length > 0;
    }
    if (!nested || typeof nested !== "object") {
      return false;
    }
    const record = nested as Record<string, unknown>;
    return nonEmptyArray(record.url_list) || nonEmptyArray(record.urlList) || typeof record.uri === "string";
  });
}

function nonEmptyArray(value: unknown): boolean {
  return Array.isArray(value) && value.length > 0;
}

function normalizeProfileKey(value: string): string {
  return decodeURIComponent(value).replace(/^@/, "").trim().toLowerCase();
}

function formatLogTimestamp(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

function isHttpUrl(url: string): boolean {
  return url.startsWith("http://") || url.startsWith("https://");
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, fallback: T): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((resolve) => {
        timer = setTimeout(() => resolve(fallback), timeoutMs);
      })
    ]);
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
