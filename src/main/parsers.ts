import crypto from "node:crypto";
import type { ParsedShare, Platform } from "../shared/types.js";
import { parseWithBrowserWindow } from "./browser-parser.js";
import { parseWithYtDlp } from "./yt-dlp.js";
import { isWeixinSphUrl, parseWeixinSphShare } from "./weixin-sph.js";

const URL_PATTERN = /https?:\/\/[^\s"'<>，。)）]+/gi;

export function extractShareUrls(text: string): string[] {
  const matches = text.match(URL_PATTERN) ?? [];
  return [...new Set(matches.map((url) => url.replace(/[.,;!?，。；！？]+$/, "")))];
}

export async function parseShareLink(sourceUrl: string): Promise<ParsedShare> {
  return parseSingleShare(sourceUrl);
}

async function parseSingleShare(sourceUrl: string): Promise<ParsedShare> {
  if (isWeixinSphUrl(sourceUrl)) {
    return parseWeixinSphShare(sourceUrl, sourceUrl);
  }

  const warnings: string[] = [];
  const resolvedUrl = await resolveRedirect(sourceUrl).catch(() => {
    warnings.push("短链接跳转解析失败，已使用原始链接继续。");
    return sourceUrl;
  });
  const platformHint = detectPlatform(resolvedUrl || sourceUrl);

  if (platformHint === "weixin") {
    return parseWeixinSphShare(sourceUrl, resolvedUrl);
  }

  const parseWithBrowser = () =>
    parseWithBrowserWindow(sourceUrl, resolvedUrl).catch((error: Error) => {
      warnings.push(`浏览器辅助解析失败：${error.message}`);
      return undefined;
    });

  if (platformHint === "douyin") {
    const browserParsed = await parseWithBrowser();
    if (browserParsed?.videoUrl || browserParsed?.coverUrl) {
      return {
        ...browserParsed,
        warnings: [...warnings, ...browserParsed.warnings]
      };
    }
  }

  const engineParsed = await parseWithYtDlp(resolvedUrl || sourceUrl).catch((error: Error) => {
    warnings.push(`内置解析引擎失败：${error.message}`);
    return undefined;
  });

  if (engineParsed?.videoUrl || engineParsed?.coverUrl) {
    return {
      ...engineParsed,
      sourceUrl,
      resolvedUrl: engineParsed.resolvedUrl || resolvedUrl,
      warnings: [...warnings, ...engineParsed.warnings]
    };
  }

  const browserParsed = platformHint === "douyin" ? undefined : await parseWithBrowser();
  if (browserParsed?.videoUrl || browserParsed?.coverUrl) {
    return {
      ...browserParsed,
      warnings: [...warnings, ...browserParsed.warnings]
    };
  }

  const platform = detectPlatform(resolvedUrl || sourceUrl);
  const pageText = await fetchPage(resolvedUrl).catch((error: Error) => {
    warnings.push(`页面读取失败：${error.message}`);
    return "";
  });

  const data = parsePageData(pageText);
  const title = cleanText(data.title || "未命名作品");
  const description = cleanText(data.description || title);
  const id = createTaskId(resolvedUrl);

  return {
    id,
    platform,
    sourceUrl,
    resolvedUrl,
    awemeId: data.awemeId,
    title,
    description,
    author: data.author,
    coverUrl: data.coverUrl,
    musicUrl: data.musicUrl,
    videoUrl: data.videoUrl,
    rawText: pageText ? undefined : "",
    warnings: [...warnings, ...(engineParsed?.warnings || [])]
  };
}

function detectPlatform(url: string): Platform {
  const normalized = url.toLowerCase();
  if (normalized.includes("douyin.com") || normalized.includes("iesdouyin.com")) {
    return "douyin";
  }
  if (normalized.includes("tiktok.com") || normalized.includes("tiktokv.com")) {
    return "tiktok";
  }
  if (normalized.includes("xiaohongshu.com") || normalized.includes("xhslink.com")) {
    return "xiaohongshu";
  }
  if (isWeixinSphUrl(normalized)) {
    return "weixin";
  }
  return "unknown";
}

async function resolveRedirect(url: string): Promise<string> {
  const response = await fetch(url, {
    method: "HEAD",
    redirect: "follow",
    headers: defaultHeaders(url)
  });
  return response.url || url;
}

async function fetchPage(url: string): Promise<string> {
  const response = await fetch(url, {
    redirect: "follow",
    headers: defaultHeaders(url)
  });

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }

  return response.text();
}

function defaultHeaders(url: string): Record<string, string> {
  return {
    "User-Agent":
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36",
    Accept: "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8",
    Referer: new URL(url).origin
  };
}

interface PageData {
  title?: string;
  description?: string;
  author?: string;
  coverUrl?: string;
  musicUrl?: string;
  videoUrl?: string;
  awemeId?: string;
}

function parsePageData(html: string): PageData {
  if (!html) {
    return {};
  }

  const metaTitle = readMeta(html, "og:title") || readTag(html, "title");
  const metaDescription = readMeta(html, "description") || readMeta(html, "og:description");
  const coverUrl = readMeta(html, "og:image") || findFirstUrl(html, ["cover", "originCover", "dynamicCover"]);
  const videoUrl = findBestVideoUrl(html);
  const musicUrl = findFirstUrl(html, ["playUrl", "music", "musicUrl", "audio"]);
  const awemeId = matchFirst(html, [/aweme_id["':\s]+(\d+)/, /itemId["':\s]+["']?(\d+)/, /video\/(\d+)/]);
  const author = matchFirst(html, [
    /"nickname"\s*:\s*"([^"]+)"/,
    /"authorName"\s*:\s*"([^"]+)"/,
    /"uniqueId"\s*:\s*"([^"]+)"/
  ]);

  return {
    title: decodeHtml(metaTitle || matchFirst(html, [/"desc"\s*:\s*"([^"]+)"/, /"title"\s*:\s*"([^"]+)"/])),
    description: decodeHtml(metaDescription || matchFirst(html, [/"desc"\s*:\s*"([^"]+)"/])),
    author: decodeHtml(author),
    coverUrl,
    musicUrl,
    videoUrl,
    awemeId
  };
}

function readMeta(html: string, name: string): string | undefined {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const patterns = [
    new RegExp(`<meta[^>]+property=["']${escaped}["'][^>]+content=["']([^"']+)["'][^>]*>`, "i"),
    new RegExp(`<meta[^>]+name=["']${escaped}["'][^>]+content=["']([^"']+)["'][^>]*>`, "i"),
    new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+property=["']${escaped}["'][^>]*>`, "i"),
    new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+name=["']${escaped}["'][^>]*>`, "i")
  ];
  return matchFirst(html, patterns);
}

function readTag(html: string, tag: string): string | undefined {
  return matchFirst(html, [new RegExp(`<${tag}[^>]*>(.*?)</${tag}>`, "is")]);
}

function matchFirst(input: string, patterns: RegExp[]): string | undefined {
  for (const pattern of patterns) {
    const match = input.match(pattern);
    if (match?.[1]) {
      return unescapeJson(match[1]);
    }
  }
  return undefined;
}

function findBestVideoUrl(html: string): string | undefined {
  const candidates = [
    ...findUrlsAroundKeys(html, ["playAddr", "downloadAddr", "videoUrl", "UrlList", "uri"]),
    ...findHttpUrls(html).filter((url) => /\.(mp4|mov)(\?|$)/i.test(url))
  ];

  return rankUrls(candidates).find((url) => !/watermark/i.test(url)) || rankUrls(candidates)[0];
}

function findFirstUrl(html: string, keys: string[]): string | undefined {
  return rankUrls(findUrlsAroundKeys(html, keys))[0];
}

function findUrlsAroundKeys(html: string, keys: string[]): string[] {
  const decoded = unescapeJson(html);
  const urls: string[] = [];
  for (const key of keys) {
    const keyIndex = decoded.toLowerCase().indexOf(key.toLowerCase());
    if (keyIndex === -1) {
      continue;
    }
    const windowText = decoded.slice(Math.max(0, keyIndex - 500), keyIndex + 3000);
    urls.push(...findHttpUrls(windowText));
  }
  return [...new Set(urls)];
}

function findHttpUrls(text: string): string[] {
  return [
    ...new Set(
      (text.match(/https?:\\?\/\\?\/[^"',\]\s<>]+/g) ?? [])
        .map(unescapeJson)
        .map((url) => url.replace(/\\u0026/g, "&").replace(/&amp;/g, "&"))
        .filter((url) => /^https?:\/\//.test(url))
    )
  ];
}

function rankUrls(urls: string[]): string[] {
  return [...new Set(urls)]
    .map((url) => ({
      url,
      score:
        (/playwm|watermark/i.test(url) ? -100 : 0) +
        (/mime_type=video_mp4|\.mp4/i.test(url) ? 30 : 0) +
        (/douyinvod|tiktokcdn|byteoversea|muscdn/i.test(url) ? 20 : 0) +
        (/cover|image|jpeg|webp|png/i.test(url) ? 5 : 0)
    }))
    .sort((a, b) => b.score - a.score)
    .map((item) => item.url);
}

function unescapeJson(value: string): string {
  return value
    .replace(/\\u002F/g, "/")
    .replace(/\\\//g, "/")
    .replace(/\\u0026/g, "&")
    .replace(/\\"/g, '"')
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, code) => String.fromCharCode(Number.parseInt(code, 16)));
}

function decodeHtml(value?: string): string | undefined {
  if (!value) {
    return undefined;
  }
  return unescapeJson(value)
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

function cleanText(value: string): string {
  return decodeHtml(value)?.replace(/\s+/g, " ").trim() || "未命名作品";
}

function createTaskId(input: string): string {
  return crypto.createHash("sha1").update(input).digest("hex").slice(0, 16);
}
