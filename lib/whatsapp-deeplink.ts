export type ClientPlatform = "ios" | "android" | "desktop";

export type WhatsAppDeepLink = {
  kind: "group" | "chat";
  webUrl: string;
  schemeUrl: string;
  androidIntentUrl: string;
};

const GROUP_HOSTS = new Set(["chat.whatsapp.com"]);
const CHAT_HOSTS = new Set(["wa.me", "api.whatsapp.com"]);

function encodeQueryParam(key: string, value: string) {
  return `${key}=${encodeURIComponent(value)}`;
}

function buildAndroidIntentUrl(hostAndQuery: string, webUrl: string) {
  return `intent://${hostAndQuery}#Intent;scheme=whatsapp;S.browser_fallback_url=${encodeURIComponent(webUrl)};end`;
}

export function getClientPlatform(userAgent: string): ClientPlatform {
  if (/android/i.test(userAgent)) return "android";
  if (/iphone|ipad|ipod/i.test(userAgent)) return "ios";
  return "desktop";
}

export function prefersAndroidIntent(userAgent: string): boolean {
  if (!/android/i.test(userAgent)) return false;
  // Use Android Intent only in standard Chromium-based browsers; in WebViews/in-app
  // browsers or Firefox, whatsapp:// scheme is more reliable and avoids ERR_UNKNOWN_URL_SCHEME.
  const isWebViewOrInApp =
    /;\s*wv\)|FBAN|FBAV|Instagram|Line\/|MicroMessenger|Twitter|TikTok|BytedanceWebview|Musical_ly|Snapchat|WhatsApp/i.test(
      userAgent
    );
  const isFirefox = /Firefox|FxiOS/i.test(userAgent);
  return /Chrome\/\d+/i.test(userAgent) && !isWebViewOrInApp && !isFirefox;
}

/**
 * Parses supported WhatsApp HTTPS links (group invites & direct chats) into
 * native app deep links while preserving the original HTTPS URL as fallback.
 * Returns null for non-WhatsApp links or unsupported WhatsApp URLs.
 */
export function buildWhatsAppDeepLink(rawUrl: string): WhatsAppDeepLink | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return null;
  }

  const hostname = parsed.hostname.toLowerCase().replace(/\.$/, "");
  const webUrl = parsed.toString();

  // 1. Group invite: https://chat.whatsapp.com/<CODE> or /invite/<CODE>
  if (GROUP_HOSTS.has(hostname)) {
    const match = parsed.pathname.match(/^\/(?:invite\/)?([A-Za-z0-9_-]{10,64})\/?$/);
    if (!match) return null;
    const code = match[1];
    const query = encodeQueryParam("code", code);
    return {
      kind: "group",
      webUrl,
      schemeUrl: `whatsapp://chat?${query}`,
      androidIntentUrl: buildAndroidIntentUrl(`chat?${query}`, webUrl)
    };
  }

  // 2. Direct chat: https://wa.me/<PHONE>?text=... or https://api.whatsapp.com/send?phone=...&text=...
  if (CHAT_HOSTS.has(hostname)) {
    let rawPhone = "";
    if (hostname === "wa.me") {
      const pathMatch = parsed.pathname.match(/^\/([+\d\s()-]{5,25})\/?$/);
      if (pathMatch) {
        rawPhone = pathMatch[1];
      } else if (parsed.pathname !== "/" && parsed.pathname !== "") {
        // e.g. /message/XXXX (Business short link) -> keep original HTTPS behavior
        return null;
      }
    } else {
      if (!/^\/send\/?$/i.test(parsed.pathname)) {
        return null;
      }
      rawPhone = parsed.searchParams.get("phone") ?? "";
    }

    const phone = rawPhone.replace(/\D/g, "");
    if (rawPhone && !/^\d{5,20}$/.test(phone)) {
      return null;
    }

    const text = parsed.searchParams.get("text") ?? "";
    if (!phone && !text) {
      return null;
    }

    const params: string[] = [];
    if (phone) params.push(encodeQueryParam("phone", phone));
    if (text) params.push(encodeQueryParam("text", text));
    const query = params.join("&");

    return {
      kind: "chat",
      webUrl,
      schemeUrl: `whatsapp://send?${query}`,
      androidIntentUrl: buildAndroidIntentUrl(`send?${query}`, webUrl)
    };
  }

  return null;
}
