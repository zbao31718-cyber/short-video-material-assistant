import { session, type WebContents } from "electron";

export const ACCEPT_LANGUAGE = "zh-CN,zh;q=0.9,en;q=0.8";

export function getChromeUserAgent(): string {
  const chromeVersion = process.versions.chrome || "130.0.0.0";
  return `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeVersion} Safari/537.36`;
}

export function configureDefaultBrowserSession(): void {
  session.defaultSession.setUserAgent(getChromeUserAgent(), ACCEPT_LANGUAGE);
  session.defaultSession.webRequest.onBeforeSendHeaders(
    {
      urls: [
        "*://*.douyin.com/*",
        "*://*.iesdouyin.com/*",
        "*://*.bytedance.com/*",
        "*://*.bytedance.net/*",
        "*://*.douyinvod.com/*",
        "*://*.byteimg.com/*"
      ]
    },
    (details, callback) => {
      callback({
        requestHeaders: {
          ...details.requestHeaders,
          "User-Agent": getChromeUserAgent(),
          "Accept-Language": ACCEPT_LANGUAGE
        }
      });
    }
  );
}

export function applyBrowserIdentity(contents: WebContents): void {
  contents.setUserAgent(getChromeUserAgent());
}
