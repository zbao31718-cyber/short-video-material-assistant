import { session } from "electron";
import type { ParsedShare } from "../shared/types.js";
import { ACCEPT_LANGUAGE, getChromeUserAgent } from "./browser-env.js";

export const YUANBAO_AUTH_PARTITION = "persist:yuanbao-auth";
export const YUANBAO_LOGIN_URL = "https://yuanbao.tencent.com/";

const PREVIEW_HOST = "https://channels.weixin.qq.com";
const PREVIEW_FEED_API = `${PREVIEW_HOST}/finder-preview/api/feed/get_feed_info`;
const YUANBAO_HOST = "https://yuanbao.tencent.com";
const YUANBAO_PARSE_API = `${YUANBAO_HOST}/api/weixin/get_parse_result`;
const REQUEST_TIMEOUT_MS = 20_000;
const AUTH_ERROR_CODES = new Set(["20000", "401", "1001", "20036"]);

interface WeixinFeedApiResponse {
  errCode?: number;
  errMsg?: string;
  data?: {
    authorInfo?: {
      nickname?: string;
    };
    feedInfo?: {
      description?: string;
      coverUrl?: string;
      videoUrl?: string;
      h264VideoInfo?: { videoUrl?: string };
      h265VideoInfo?: { videoUrl?: string };
      picInfo?: Array<{ url?: string }>;
    };
    errMsg?: {
      type?: number;
      title?: string;
      content?: string;
    };
  };
}

interface YuanbaoParseResponse {
  code?: string | number;
  msg?: string;
  error?: {
    code?: string | number;
    message?: string;
  };
  data?: {
    playable_url?: string;
    wx_export_id?: string;
  };
}

export function isWeixinSphUrl(url: string): boolean {
  const normalized = url.toLowerCase();
  return (
    normalized.includes("weixin.qq.com/sph/") ||
    normalized.includes("channels.weixin.qq.com/finder-preview/pages/sph") ||
    normalized.includes("channels.weixin.qq.com/finder-preview/pages/feed")
  );
}

export function extractWeixinSphId(input: string): string | undefined {
  const text = (input || "").trim();
  const directMatch =
    text.match(/weixin\.qq\.com\/sph\/([A-Za-z0-9_-]+)/i) ||
    text.match(/channels\.weixin\.qq\.com\/finder-preview\/pages\/sph\?[^#\s]*?\bid=([A-Za-z0-9_-]+)/i);
  if (directMatch?.[1]) {
    return directMatch[1];
  }

  try {
    const parsed = new URL(text);
    if (parsed.hostname.toLowerCase().includes("channels.weixin.qq.com")) {
      const id = parsed.searchParams.get("id")?.trim();
      if (id && /^[A-Za-z0-9_-]{4,64}$/.test(id)) {
        return id;
      }
    }
  } catch {
    // Ignore non-URL inputs.
  }

  return undefined;
}

export async function getWeixinAuthStatus(): Promise<{ loggedIn: boolean }> {
  const { hyUser, hyToken } = await readYuanbaoAuthCookies();
  return { loggedIn: Boolean(hyUser && hyToken) };
}

export async function parseWeixinSphShare(sourceUrl: string, resolvedUrl?: string): Promise<ParsedShare> {
  const shortId = extractWeixinSphId(resolvedUrl || "") || extractWeixinSphId(sourceUrl);
  if (!shortId) {
    throw new Error("未能识别视频号分享链接，请复制完整的视频号链接（如 https://weixin.qq.com/sph/...）");
  }

  const shareUrl = `https://weixin.qq.com/sph/${shortId}`;
  const { cookieHeader, hyUser, hyToken } = await readYuanbaoAuthCookies();
  if (!hyUser || !hyToken) {
    throw new Error("下载视频号视频需要先点击右上角「设置」→「平台授权」完成「视频号授权」（登录腾讯元宝）后再试");
  }

  const publicFeed = await fetchPublicFeed(shortId).catch(() => undefined);
  const { exportId, generalToken } = await fetchYuanbaoCredentials(shareUrl, cookieHeader, hyUser);
  const feedResponse = await fetchAuthenticatedFeed(exportId, generalToken);

  const feedData = feedResponse.data;
  const feedErr = feedData?.errMsg;
  const errTitle = stripHtml(feedErr?.title);
  const errContent = stripHtml(feedErr?.content);
  if ((feedErr?.type && feedErr.type !== 0) || errTitle) {
    const detail = [errTitle, errContent].filter(Boolean).join(" ");
    throw new Error(detail ? `视频号内容暂无法播放：${detail}` : "该视频号内容暂时无法播放（可能已删除或作者设置了限制）");
  }

  const feedInfo = feedData?.feedInfo;
  const publicFeedInfo = publicFeed?.data?.feedInfo;
  const videoUrl = selectWeixinVideoUrl(feedInfo);
  if (!videoUrl) {
    const picCount = (feedInfo?.picInfo || publicFeedInfo?.picInfo || []).length;
    if (picCount > 0) {
      throw new Error("该视频号链接是图文动态，没有可下载的视频");
    }
    throw new Error("视频号解析成功，但未返回可下载的视频地址");
  }

  const author =
    stripHtml(feedData?.authorInfo?.nickname) || stripHtml(publicFeed?.data?.authorInfo?.nickname) || undefined;
  const description = stripHtml(feedInfo?.description) || stripHtml(publicFeedInfo?.description) || "";
  const title = buildTitle(description, author, shortId);
  const coverUrl =
    feedInfo?.coverUrl ||
    publicFeedInfo?.coverUrl ||
    feedInfo?.picInfo?.find((item) => item.url)?.url ||
    publicFeedInfo?.picInfo?.find((item) => item.url)?.url;

  return {
    id: shortId,
    platform: "weixin",
    sourceUrl,
    resolvedUrl: shareUrl,
    title,
    description: description || title,
    author,
    coverUrl,
    videoUrl,
    downloadHeaders: {
      "User-Agent": getChromeUserAgent(),
      Referer: `${PREVIEW_HOST}/`
    },
    warnings: []
  };
}

export function selectWeixinVideoUrl(
  feedInfo?: {
    videoUrl?: string;
    h264VideoInfo?: { videoUrl?: string };
    h265VideoInfo?: { videoUrl?: string };
  }
): string | undefined {
  // Prefer H.264 for best compatibility with Windows default players and FFmpeg, then H.265, then default.
  const candidates = [feedInfo?.h264VideoInfo?.videoUrl, feedInfo?.h265VideoInfo?.videoUrl, feedInfo?.videoUrl];
  return candidates.find((url) => typeof url === "string" && /^https?:\/\//i.test(url.trim()))?.trim();
}

export function extractPreviewCredentials(
  playableUrl: string,
  fallbackExportId?: string
): { exportId: string; generalToken: string } | undefined {
  try {
    const parsed = new URL(playableUrl);
    const generalToken = parsed.searchParams.get("token")?.trim() || "";
    const exportId = parsed.searchParams.get("eid")?.trim() || (fallbackExportId || "").trim();
    if (!generalToken || !exportId) {
      return undefined;
    }
    return { exportId, generalToken };
  } catch {
    return undefined;
  }
}

async function readYuanbaoAuthCookies(): Promise<{ cookieHeader: string; hyUser: string; hyToken: string }> {
  const authSession = session.fromPartition(YUANBAO_AUTH_PARTITION);
  const [urlCookies, domainCookies] = await Promise.all([
    authSession.cookies.get({ url: YUANBAO_LOGIN_URL }).catch(() => []),
    authSession.cookies.get({ domain: "yuanbao.tencent.com" }).catch(() => [])
  ]);

  const cookieMap = new Map<string, string>();
  for (const cookie of [...urlCookies, ...domainCookies]) {
    if (cookie.name && cookie.value) {
      cookieMap.set(cookie.name, cookie.value);
    }
  }

  const hyUser = (cookieMap.get("hy_user") || "").trim();
  const hyToken = (cookieMap.get("hy_token") || "").trim();
  const cookieHeader = [...cookieMap.entries()].map(([name, value]) => `${name}=${value}`).join("; ");
  return { cookieHeader, hyUser, hyToken };
}

async function fetchPublicFeed(shortId: string): Promise<WeixinFeedApiResponse> {
  const response = await postJson<WeixinFeedApiResponse>(
    PREVIEW_FEED_API,
    {
      Accept: "application/json, text/plain, */*",
      "Accept-Language": ACCEPT_LANGUAGE,
      "Content-Type": "application/json",
      Origin: PREVIEW_HOST,
      Referer: `${PREVIEW_HOST}/finder-preview/pages/sph?id=${encodeURIComponent(shortId)}`,
      "User-Agent": getChromeUserAgent()
    },
    {
      baseReq: { generalToken: "" },
      shortUri: shortId
    },
    "视频号公开信息查询"
  );
  return response.body;
}

async function fetchYuanbaoCredentials(
  shareUrl: string,
  cookieHeader: string,
  hyUser: string
): Promise<{ exportId: string; generalToken: string }> {
  const response = await postJson<YuanbaoParseResponse>(
    YUANBAO_PARSE_API,
    {
      Accept: "application/json, text/plain, */*",
      "Accept-Language": ACCEPT_LANGUAGE,
      "Content-Type": "application/json",
      Origin: YUANBAO_HOST,
      Referer: `${YUANBAO_HOST}/`,
      "User-Agent": getChromeUserAgent(),
      "X-Requested-With": "XMLHttpRequest",
      "X-Source": "web",
      "X-Platform": "mac",
      "X-Language": "zh-CN",
      "X-Id": hyUser,
      "T-Userid": hyUser,
      Cookie: cookieHeader
    },
    {
      type: "video_channel_url",
      url: shareUrl,
      scene: 1
    },
    "腾讯元宝视频号解析",
    true
  );

  if (response.status === 401 || response.status === 403) {
    throw new Error("视频号授权已失效或过期，请点击右上角「设置」→「平台授权」重新完成「视频号授权」（登录腾讯元宝）后再试");
  }

  const parsed = response.body;
  const errCode = String(parsed?.error?.code ?? parsed?.code ?? "");
  if (AUTH_ERROR_CODES.has(errCode)) {
    throw new Error("视频号授权已失效或过期，请点击右上角「设置」→「平台授权」重新完成「视频号授权」（登录腾讯元宝）后再试");
  }

  if (response.status < 200 || response.status >= 300) {
    throw new Error(`腾讯元宝解析视频号失败（HTTP ${response.status}），请稍后重试`);
  }

  const playableUrl = parsed?.data?.playable_url || "";
  const credentials = extractPreviewCredentials(playableUrl, parsed?.data?.wx_export_id);
  if (!credentials) {
    const detail = parsed?.error?.message || parsed?.msg || "";
    throw new Error(
      detail
        ? `腾讯元宝未能解析出视频号播放凭证：${detail}`
        : "腾讯元宝未能解析出视频号播放凭证，该链接可能不是视频、已删除或授权已过期"
    );
  }

  return credentials;
}

async function fetchAuthenticatedFeed(exportId: string, generalToken: string): Promise<WeixinFeedApiResponse> {
  const rid = createRequestId();
  const pageUrl = `${PREVIEW_HOST}/finder-preview/pages/feed`;
  const encodedPageUrl = encodeURIComponent(pageUrl).replace("%3A", ":");
  const apiUrl = `${PREVIEW_FEED_API}?_rid=${rid}&_pageUrl=${encodedPageUrl}`;
  const referer =
    `${pageUrl}?entry_card_type=48&comment_scene=39&appid=0` +
    `&token=${encodeURIComponent(generalToken)}` +
    `&entry_scene=0&eid=${encodeURIComponent(exportId)}`;

  const response = await postJson<WeixinFeedApiResponse>(
    apiUrl,
    {
      Accept: "application/json, text/plain, */*",
      "Accept-Language": ACCEPT_LANGUAGE,
      "Content-Type": "application/json",
      Origin: PREVIEW_HOST,
      Referer: referer,
      "User-Agent": getChromeUserAgent()
    },
    {
      baseReq: { generalToken },
      exportId
    },
    "视频号详情查询"
  );

  if (response.body?.errCode && response.body.errCode !== 0) {
    throw new Error(`视频号详情接口返回错误（${response.body.errCode}）：${response.body.errMsg || "请稍后重试"}`);
  }

  return response.body;
}

async function postJson<T>(
  url: string,
  headers: Record<string, string>,
  payload: unknown,
  label: string,
  allowNonOk = false
): Promise<{ status: number; body: T }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      signal: controller.signal
    });
    const text = await response.text();
    if (!allowNonOk && !response.ok) {
      throw new Error(`${label}失败（HTTP ${response.status}）`);
    }
    let body: T;
    try {
      body = (text.trim() ? JSON.parse(text) : {}) as T;
    } catch {
      if (allowNonOk) {
        return { status: response.status, body: {} as T };
      }
      throw new Error(`${label}返回了无法识别的数据格式`);
    }
    return { status: response.status, body };
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new Error(`${label}超时，请检查网络连接后重试`);
    }
    throw error instanceof Error ? error : new Error(`${label}失败`);
  } finally {
    clearTimeout(timer);
  }
}

function createRequestId(): string {
  const timestampHex = Math.floor(Date.now() / 1000).toString(16);
  const randomHex = Math.floor(Math.random() * 0xffffffff)
    .toString(16)
    .padStart(8, "0");
  return `${timestampHex}-${randomHex}`;
}

function buildTitle(description: string, author: string | undefined, shortId: string): string {
  if (description) {
    return description.slice(0, 80);
  }
  if (author) {
    return `${author}-视频号作品`;
  }
  return `视频号作品-${shortId}`;
}

function stripHtml(value?: string): string {
  if (!value) {
    return "";
  }
  return value
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
