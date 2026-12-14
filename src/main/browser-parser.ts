import { BrowserWindow } from "electron";
import type { ParsedShare, Platform } from "../shared/types.js";
import { ACCEPT_LANGUAGE, applyBrowserIdentity, getChromeUserAgent } from "./browser-env.js";

interface BrowserParseResult {
  title: string;
  description: string;
  videoUrl?: string;
  coverUrl?: string;
  musicUrl?: string;
  warnings: string[];
}

export async function parseWithBrowserWindow(sourceUrl: string, resolvedUrl: string): Promise<ParsedShare | undefined> {
  const pageResult = await inspectPage(resolvedUrl);
  if (!pageResult.videoUrl && !pageResult.coverUrl && !pageResult.musicUrl) {
    return undefined;
  }

  return {
    id: extractId(resolvedUrl) || fallbackId(resolvedUrl),
    platform: detectPlatform(resolvedUrl),
    sourceUrl,
    resolvedUrl,
    awemeId: extractId(resolvedUrl),
    title: pageResult.title || "未命名作品",
    description: pageResult.description || pageResult.title || "未命名作品",
    coverUrl: pageResult.coverUrl,
    musicUrl: pageResult.musicUrl,
    videoUrl: pageResult.videoUrl,
    warnings: pageResult.warnings
  };
}

async function inspectPage(url: string): Promise<BrowserParseResult> {
  const win = new BrowserWindow({
    width: 1100,
    height: 760,
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false
    }
  });
  applyBrowserIdentity(win.webContents);
  win.webContents.setAudioMuted(true);

  const urls = new Set<string>();
  const warnings: string[] = [];

  win.webContents.setWindowOpenHandler(({ url: nextUrl }) => {
    return isHttpUrl(nextUrl) ? { action: "allow" } : { action: "deny" };
  });
  win.webContents.on("will-navigate", (event, nextUrl) => {
    if (!isHttpUrl(nextUrl)) {
      event.preventDefault();
    }
  });
  win.webContents.on("will-frame-navigate" as "will-navigate", (event, nextUrl) => {
    if (!isHttpUrl(nextUrl)) {
      event.preventDefault();
    }
  });

  try {
    win.webContents.debugger.attach("1.3");
    win.webContents.debugger.sendCommand("Network.enable");
    win.webContents.debugger.on("message", (_event, method, params) => {
      if (method === "Network.requestWillBeSent" && typeof params.request?.url === "string") {
        urls.add(params.request.url);
      }
      if (method === "Network.responseReceived" && typeof params.response?.url === "string") {
        urls.add(params.response.url);
      }
    });
  } catch {
    warnings.push("浏览器监听启动失败，已尝试页面直接解析。");
  }

  try {
    await win.loadURL(url, {
      userAgent: getChromeUserAgent(),
      extraHeaders: `Accept-Language: ${ACCEPT_LANGUAGE}`
    });
    const pageData = await waitForPageData(win, urls);

    for (const mediaUrl of [
      pageData.videoSrc,
      pageData.audioSrc,
      pageData.poster,
      ...(pageData.images || []),
      ...(pageData.resources || [])
    ]) {
      if (mediaUrl && isHttpUrl(mediaUrl)) {
        urls.add(mediaUrl);
      }
    }

    const allUrls = [...urls];
    return {
      title: cleanTitle(pageData.title || ""),
      description: cleanText(pageData.description || pageData.title || ""),
      videoUrl: selectVideoUrl(allUrls),
      musicUrl: selectAudioUrl(allUrls),
      coverUrl: pageData.poster && isHttpUrl(pageData.poster) ? pageData.poster : selectImageUrl(allUrls),
      warnings
    };
  } catch (error) {
    warnings.push(error instanceof Error ? `浏览器解析失败：${error.message}` : "浏览器解析失败。");
    return { title: "未命名作品", description: "未命名作品", warnings };
  } finally {
    if (win.webContents.debugger.isAttached()) {
      win.webContents.debugger.detach();
    }
    win.close();
  }
}

function selectVideoUrl(urls: string[]): string | undefined {
  return urls
    .filter((url) => /douyinvod|bytegoofy|byteimg|tos-cn|mime_type=video|\.mp4|playwm|video_id/i.test(url))
    .filter((url) => !/media-audio|mime_type=audio|\.m4a|\.mp3|\.js|\.css|\.png|\.jpg|\.jpeg|\.webp|\.gif/i.test(url))
    .sort((a, b) => scoreVideoUrl(b) - scoreVideoUrl(a))[0];
}

function selectAudioUrl(urls: string[]): string | undefined {
  return urls
    .filter((url) => /media-audio|mime_type=audio|audio\/|mp4a|\.m4a|\.mp3/i.test(url))
    .filter((url) => !/\.js|\.css|\.png|\.jpg|\.jpeg|\.webp|\.gif/i.test(url))
    .sort((a, b) => scoreAudioUrl(b) - scoreAudioUrl(a))[0];
}

async function waitForPageData(win: BrowserWindow, urls: Set<string>): Promise<{
  title?: string;
  description?: string;
  videoSrc?: string;
  audioSrc?: string;
  poster?: string;
  images?: string[];
  resources?: string[];
}> {
  let latest: {
    title?: string;
    description?: string;
    videoSrc?: string;
    audioSrc?: string;
    poster?: string;
    images?: string[];
    resources?: string[];
  } = {};

  for (let attempt = 0; attempt < 16; attempt += 1) {
    latest = (await win.webContents.executeJavaScript(
      `(() => {
        const meta = (name) => document.querySelector('meta[property="' + name + '"],meta[name="' + name + '"]')?.content || '';
        const video = document.querySelector('video');
        const audio = document.querySelector('audio');
        if (video) {
          video.muted = true;
          video.pause();
        }
        if (audio) {
          audio.muted = true;
          audio.pause();
        }
        const images = [...document.images].map(img => img.currentSrc || img.src).filter(Boolean);
        const resources = performance.getEntriesByType('resource').map(entry => entry.name).filter(Boolean);
        return {
          title: document.title || meta('og:title') || '',
          description: meta('description') || meta('og:description') || '',
          videoSrc: video?.currentSrc || video?.src || '',
          audioSrc: audio?.currentSrc || audio?.src || '',
          poster: video?.poster || meta('og:image') || '',
          images,
          resources
        };
      })()`,
      true
    )) as typeof latest;

    for (const mediaUrl of [latest.videoSrc, latest.audioSrc, ...(latest.resources || [])]) {
      if (mediaUrl && isHttpUrl(mediaUrl)) {
        urls.add(mediaUrl);
      }
    }

    const allUrls = [...urls];
    const bestVideoUrl = selectVideoUrl(allUrls);
    const bestAudioUrl = selectAudioUrl(allUrls);
    if (bestVideoUrl && bestAudioUrl && (latest.title || latest.description)) {
      return latest;
    }
    await delay(450);
  }

  return latest;
}

function scoreVideoUrl(url: string): number {
  return (
    (/\.mp4|mime_type=video_mp4|video_id/i.test(url) ? 100 : 0) +
    (/douyinvod|v\d+-web|tos-cn/i.test(url) ? 80 : 0) +
    (/hvc1|hevc|h265|media-video-hvc/i.test(url) ? 220 : 0) +
    (/avc1|h264|media-video-avc|codec_type=0/i.test(url) ? 20 : 0) +
    (/watermark|playwm/i.test(url) ? -60 : 0) +
    (url.length > 140 ? 10 : 0)
  );
}

function scoreAudioUrl(url: string): number {
  return (
    (/media-audio/i.test(url) ? 120 : 0) +
    (/mp4a|mime_type=audio_mp4|\.m4a/i.test(url) ? 80 : 0) +
    (/douyinvod|v\d+-web|tos-cn/i.test(url) ? 60 : 0) +
    (/watermark|playwm/i.test(url) ? -60 : 0) +
    (url.length > 120 ? 10 : 0)
  );
}

function selectImageUrl(urls: string[]): string | undefined {
  return urls
    .filter((url) => /douyinpic|p\d+-sign|\.jpeg|\.jpg|\.webp|\.png|image/i.test(url))
    .sort((a, b) => b.length - a.length)[0];
}

function isHttpUrl(url: string): boolean {
  return url.startsWith("http://") || url.startsWith("https://");
}

function extractId(url: string): string | undefined {
  return url.match(/video\/(\d+)/)?.[1];
}

function fallbackId(input: string): string {
  return Buffer.from(input).toString("base64url").slice(0, 16);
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

function cleanTitle(value: string): string {
  return cleanText(value).replace(/ - 抖音$/, "").replace(/ \| Tiktok$/i, "");
}

function cleanText(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
