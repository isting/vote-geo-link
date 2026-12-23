import { createHash, createHmac, randomBytes, timingSafeEqual } from "crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { getClientIp } from "./geo";
import { getTrustedIngressHeaders } from "./ingress";

export const ADMIN_COOKIE_NAME = "_vgl_admin";
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const MAX_LOGIN_FAILURES = 10;

type LoginAttemptRecord = {
  count: number;
  resetAt: number;
};

const globalForAuth = globalThis as typeof globalThis & {
  __geoLinkAuthFallbackSecret?: string;
  __geoLinkLoginAttempts?: Map<string, LoginAttemptRecord>;
};

export type AdminAuthMode = "enabled" | "unconfigured_prod" | "open_dev";

export function getAdminPassword(): string {
  return process.env.ADMIN_PASSWORD?.trim() ?? "";
}

export function getAdminAuthMode(): AdminAuthMode {
  if (getAdminPassword().length > 0) {
    return "enabled";
  }
  if (
    process.env.NODE_ENV === "production" &&
    process.env.ALLOW_UNAUTHENTICATED_ADMIN !== "true"
  ) {
    return "unconfigured_prod";
  }
  return "open_dev";
}

function getSigningBaseSecret(): string {
  const configured =
    process.env.ADMIN_SESSION_SECRET?.trim() ||
    process.env.GEO_VERIFY_SECRET?.trim();
  if (configured) {
    return configured;
  }
  if (!globalForAuth.__geoLinkAuthFallbackSecret) {
    globalForAuth.__geoLinkAuthFallbackSecret = randomBytes(32).toString("hex");
  }
  return globalForAuth.__geoLinkAuthFallbackSecret;
}

function getSessionHmacKey(): Buffer {
  // Mix current ADMIN_PASSWORD so rotating the password invalidates existing sessions.
  return createHmac("sha256", getSigningBaseSecret())
    .update(`admin-session-v1:${getAdminPassword()}`)
    .digest();
}

function sha256Buffer(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

export function verifyAdminPassword(candidate: string): boolean {
  const expected = getAdminPassword();
  if (!expected || !candidate) {
    return false;
  }
  return timingSafeEqual(sha256Buffer(candidate), sha256Buffer(expected));
}

export function createAdminSessionToken(): string {
  const exp = String(Date.now() + SESSION_TTL_MS);
  const sig = createHmac("sha256", getSessionHmacKey())
    .update(exp)
    .digest("base64url");
  return `${exp}.${sig}`;
}

export function verifyAdminSessionToken(token: string | undefined): boolean {
  if (!token || getAdminAuthMode() !== "enabled") {
    return false;
  }
  const parts = token.split(".");
  if (parts.length !== 2) return false;
  const [expStr, sig] = parts;
  if (!expStr || !sig || !/^\d+$/.test(expStr)) return false;

  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp < Date.now()) {
    return false;
  }

  const expectedSig = createHmac("sha256", getSessionHmacKey())
    .update(expStr)
    .digest("base64url");
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  return sigBuf.length === expBuf.length && timingSafeEqual(sigBuf, expBuf);
}

export function isRequestHttps(request: Request): boolean {
  const forwardedProto = getTrustedIngressHeaders(request)?.get("x-forwarded-proto");
  if (forwardedProto === "https") return true;
  if (forwardedProto === "http") return false;

  const url = new URL(request.url);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  return url.protocol === "https:" || (process.env.NODE_ENV === "production" && !local);
}

function extractCookieValue(cookieHeader: string | null, name: string): string | undefined {
  if (!cookieHeader) return undefined;
  const parts = cookieHeader.split(";");
  for (const part of parts) {
    const eqIndex = part.indexOf("=");
    if (eqIndex === -1) continue;
    const key = part.slice(0, eqIndex).trim();
    if (key === name) {
      const raw = part.slice(eqIndex + 1).trim();
      try {
        return decodeURIComponent(raw);
      } catch {
        return raw;
      }
    }
  }
  return undefined;
}

function checkAuthorizationHeader(header: string | null): boolean {
  if (!header) return false;
  const trimmed = header.trim();

  if (/^bearer\s+/i.test(trimmed)) {
    const token = trimmed.replace(/^bearer\s+/i, "").trim();
    return verifyAdminPassword(token);
  }

  if (/^basic\s+/i.test(trimmed)) {
    try {
      const decoded = Buffer.from(
        trimmed.replace(/^basic\s+/i, "").trim(),
        "base64"
      ).toString("utf8");
      const colonIdx = decoded.indexOf(":");
      const password = colonIdx >= 0 ? decoded.slice(colonIdx + 1) : decoded;
      return verifyAdminPassword(password);
    } catch {
      return false;
    }
  }

  return false;
}

export async function isServerSessionAuthenticated(): Promise<boolean> {
  const mode = getAdminAuthMode();
  if (mode === "open_dev") return true;
  if (mode === "unconfigured_prod") return false;

  const cookieStore = await cookies();
  const token = cookieStore.get(ADMIN_COOKIE_NAME)?.value;
  return verifyAdminSessionToken(token);
}

export function checkApiAdminAuth(
  request: Request
): { ok: true } | { ok: false; response: NextResponse } {
  const mode = getAdminAuthMode();
  if (mode === "open_dev") {
    return { ok: true };
  }

  if (mode === "unconfigured_prod") {
    const response = NextResponse.json(
      { error: "生产环境未配置 ADMIN_PASSWORD 环境变量，管理接口已锁定。" },
      { status: 503 }
    );
    response.headers.set("Cache-Control", "no-store");
    return { ok: false, response };
  }

  const cookieToken = extractCookieValue(
    request.headers.get("cookie"),
    ADMIN_COOKIE_NAME
  );
  if (verifyAdminSessionToken(cookieToken)) {
    return { ok: true };
  }

  const authorization = request.headers.get("authorization");
  if (authorization && /^(bearer|basic)(\s|$)/i.test(authorization.trim())) {
    const clientIp = getClientIp(request);
    const limited = getLoginRateLimitResponse(clientIp);
    if (limited) return { ok: false, response: limited };

    if (checkAuthorizationHeader(authorization)) {
      clearLoginFailures(clientIp);
      return { ok: true };
    }
    recordLoginFailure(clientIp);
  }

  const response = NextResponse.json(
    { error: "未登录或会话已过期，请先登录管理后台。" },
    { status: 401 }
  );
  response.headers.set("Cache-Control", "no-store");
  return { ok: false, response };
}

export function attachAdminCookie(response: NextResponse, request: Request) {
  response.cookies.set(ADMIN_COOKIE_NAME, createAdminSessionToken(), {
    httpOnly: true,
    sameSite: "lax",
    secure: isRequestHttps(request),
    path: "/",
    maxAge: Math.floor(SESSION_TTL_MS / 1000)
  });
}

export function clearAdminCookie(response: NextResponse, request: Request) {
  response.cookies.set(ADMIN_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: isRequestHttps(request),
    path: "/",
    maxAge: 0
  });
}

// ==================== Login Rate Limiting ====================

function getAttemptStore() {
  if (!globalForAuth.__geoLinkLoginAttempts) {
    globalForAuth.__geoLinkLoginAttempts = new Map();
  }
  return globalForAuth.__geoLinkLoginAttempts;
}

export function getLoginRateLimitResponse(ip: string): NextResponse | null {
  const store = getAttemptStore();
  const now = Date.now();
  const record = store.get(ip);
  if (!record || record.resetAt <= now) {
    if (record) store.delete(ip);
    return null;
  }
  if (record.count >= MAX_LOGIN_FAILURES) {
    const retryAfter = Math.max(1, Math.ceil((record.resetAt - now) / 1000));
    return NextResponse.json(
      { error: `登录失败次数过多，请在 ${Math.ceil(retryAfter / 60)} 分钟后重试。` },
      { status: 429, headers: { "Cache-Control": "no-store", "Retry-After": String(retryAfter) } }
    );
  }
  return null;
}

export function recordLoginFailure(ip: string) {
  const store = getAttemptStore();
  const now = Date.now();
  // Prevent unbounded growth under spoofed/distributed attempts.
  if (store.size > 2000) {
    for (const [key, value] of store) {
      if (value.resetAt <= now) {
        store.delete(key);
      }
    }
    if (store.size > 2000) {
      const oldest = store.keys().next().value;
      if (oldest) store.delete(oldest);
    }
  }

  const existing = store.get(ip);
  if (!existing || existing.resetAt <= now) {
    store.set(ip, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
  } else {
    existing.count += 1;
  }
}

export function clearLoginFailures(ip: string) {
  getAttemptStore().delete(ip);
}
