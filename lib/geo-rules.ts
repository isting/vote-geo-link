import { createHmac, randomBytes, timingSafeEqual } from "crypto";
import { isPointInCountry } from "./country-polygons";
import type { GeoIntelligence } from "./geo";
import type { BlockReason, VerificationMode } from "./types";

export {
  BLOCK_REASON_LABELS,
  VERIFICATION_MODE_MAP,
  VERIFICATION_MODE_OPTIONS,
  type VerificationModeMeta
} from "./verification-modes";

/** Allowed IANA timezones per supported country code. */
const COUNTRY_TIMEZONES: Record<string, string[]> = {
  IN: ["Asia/Kolkata", "Asia/Calcutta"],
  CN: [
    "Asia/Shanghai",
    "Asia/Chongqing",
    "Asia/Harbin",
    "Asia/Urumqi",
    "Asia/Kashgar",
    "PRC"
  ],
  HK: ["Asia/Hong_Kong", "Hongkong"],
  SG: ["Asia/Singapore"],
  US: [
    "America/New_York",
    "America/Detroit",
    "America/Chicago",
    "America/Denver",
    "America/Phoenix",
    "America/Los_Angeles",
    "America/Anchorage",
    "Pacific/Honolulu",
    "America/Indiana/Indianapolis",
    "America/Indiana/Knox",
    "America/Indiana/Marengo",
    "America/Indiana/Petersburg",
    "America/Indiana/Tell_City",
    "America/Indiana/Vevay",
    "America/Indiana/Vincennes",
    "America/Indiana/Winamac",
    "America/Kentucky/Louisville",
    "America/Kentucky/Monticello",
    "America/North_Dakota/Beulah",
    "America/North_Dakota/Center",
    "America/North_Dakota/New_Salem",
    "America/Menominee",
    "America/Boise",
    "America/Juneau",
    "America/Sitka",
    "America/Metlakatla",
    "America/Yakutat",
    "America/Nome",
    "America/Adak",
    "US/Eastern",
    "US/Central",
    "US/Mountain",
    "US/Pacific",
    "US/Alaska",
    "US/Hawaii"
  ]
};

/** Languages commonly used by real users in each country (English is widely accepted globally). */
const INDIA_ACCEPTED_LANG_PREFIXES = new Set([
  "en",
  "hi",
  "ta",
  "te",
  "bn",
  "mr",
  "gu",
  "kn",
  "ml",
  "pa",
  "ur",
  "or",
  "as",
  "ne",
  "ks",
  "sd",
  "sa",
  "kok",
  "mni",
  "doi",
  "mai",
  "sat",
  "bo"
]);

const CLEARLY_FOREIGN_PRIMARY_LANGS_FOR_INDIA = new Set([
  "zh",
  "ja",
  "ko",
  "ru",
  "uk",
  "vi",
  "th",
  "id",
  "ms",
  "tr",
  "fa",
  "pl",
  "de",
  "fr",
  "es",
  "pt",
  "it",
  "nl",
  "sv"
]);

export type ClientSignals = {
  timezone?: string;
  timezoneOffset?: number | null;
  languages?: string[];
  webdriver?: boolean;
  maxTouchPoints?: number;
  deviceHash?: string;
  gps?: {
    lat: number;
    lng: number;
    accuracy?: number;
  } | null;
  gpsError?: string | null;
};

export type VerificationOutcome = {
  decision: "allowed" | "fallback";
  blockReason: BlockReason | null;
};

function isTimezoneValidForCountry(
  countryCode: string,
  timezone: unknown,
  timezoneOffset: unknown
): boolean {
  const tz = typeof timezone === "string" ? timezone.trim() : "";
  const offset =
    typeof timezoneOffset === "number" && Number.isFinite(timezoneOffset)
      ? timezoneOffset
      : null;

  // India-specific strict check: IST is uniquely UTC+5:30 (-330) with Asia/Kolkata or Asia/Calcutta.
  if (countryCode === "IN") {
    if (tz === "Asia/Kolkata" || tz === "Asia/Calcutta") {
      return offset === null || offset === -330;
    }
    // Reject Sri Lanka (Asia/Colombo) and any other non-Indian timezone.
    if (tz && tz !== "Asia/Kolkata" && tz !== "Asia/Calcutta") {
      return false;
    }
    // If ancient WebView returned empty timezone string, fall back to exact -330 offset check.
    return offset === -330;
  }

  const validZones = COUNTRY_TIMEZONES[countryCode];
  if (!validZones || validZones.length === 0) {
    // Unknown country timezone map -> fail open on timezone check to avoid false blocks.
    return true;
  }

  if (!tz) {
    return false;
  }

  return validZones.includes(tz);
}

function isLanguageClearlyConflicting(
  countryCode: string,
  languages: unknown,
  acceptLanguageHeader: string
): boolean {
  const normalized = (Array.isArray(languages) ? languages : [])
    .filter((item): item is string => typeof item === "string")
    .map((l) => l.trim().toLowerCase())
    .filter(Boolean);

  if (normalized.length === 0 && acceptLanguageHeader) {
    const headerLangs = acceptLanguageHeader
      .split(",")
      .map((part) => part.split(";")[0]?.trim().toLowerCase())
      .filter(Boolean);
    normalized.push(...headerLangs);
  }

  if (normalized.length === 0) {
    return false;
  }

  const primaryBase = normalized[0].split("-")[0];

  if (countryCode === "IN") {
    // Real Indian users often use en-IN, en-GB, en-US, or any Indian regional language.
    if (INDIA_ACCEPTED_LANG_PREFIXES.has(primaryBase)) {
      return false;
    }
    // Flag only when primary language is clearly non-Indian (e.g. zh-CN) AND no Indian language is present.
    if (CLEARLY_FOREIGN_PRIMARY_LANGS_FOR_INDIA.has(primaryBase)) {
      const hasIndianSpecificLang = normalized.some((lang) => {
        if (lang === "en-in") return true;
        const base = lang.split("-")[0];
        return base !== "en" && INDIA_ACCEPTED_LANG_PREFIXES.has(base);
      });
      return !hasIndianSpecificLang;
    }
    return false;
  }

  // For non-IN countries, flag obvious zh-CN mismatch when target is not a Chinese-speaking region.
  if (primaryBase === "zh" && !["CN", "HK", "SG"].includes(countryCode)) {
    return true;
  }

  return false;
}

export function getGeoBlockReason(
  mode: VerificationMode,
  allowedCountries: string[],
  geo: GeoIntelligence
): BlockReason | null {
  if (!allowedCountries.includes(geo.countryCode)) return "country_blocked";
  if (mode === "fast") return null;
  if (!geo.hasNetworkInfo) return "network_unavailable";
  return geo.isDatacenterOrVpn && !geo.isTrustedCarrier ? "datacenter_vpn" : null;
}

export function evaluateVerification(input: {
  mode: VerificationMode;
  allowedCountries: string[];
  geo: GeoIntelligence;
  signals?: ClientSignals;
  acceptLanguageHeader?: string;
  recentForeignCountry?: string | null;
}): VerificationOutcome {
  const { mode, allowedCountries, geo, signals, acceptLanguageHeader = "", recentForeignCountry } =
    input;

  const geoBlockReason = getGeoBlockReason(mode, allowedCountries, geo);
  if (geoBlockReason) {
    return { decision: "fallback", blockReason: geoBlockReason };
  }

  if (mode === "fast") {
    return { decision: "allowed", blockReason: null };
  }

  // 3. Automation / WebDriver check
  if (signals?.webdriver === true) {
    return { decision: "fallback", blockReason: "automation_detected" };
  }

  // 4. Impossible travel check (same device switched from non-allowed country within 30m)
  if (recentForeignCountry) {
    return { decision: "fallback", blockReason: "impossible_travel" };
  }

  // 5. Device timezone consistency check
  const timezoneValid = isTimezoneValidForCountry(
    geo.countryCode,
    signals?.timezone,
    signals?.timezoneOffset
  );
  if (!timezoneValid) {
    return { decision: "fallback", blockReason: "timezone_mismatch" };
  }

  // 6. Language conflict check (anti-VPN without false-blocking English users in India)
  if (isLanguageClearlyConflicting(geo.countryCode, signals?.languages, acceptLanguageHeader)) {
    return { decision: "fallback", blockReason: "language_mismatch" };
  }

  if (mode === "smart") {
    return { decision: "allowed", blockReason: null };
  }

  // 7. Strict mode: GPS coordinate boundary verification
  const gps = signals?.gps;
  if (!gps || typeof gps !== "object" || typeof gps.lat !== "number" || typeof gps.lng !== "number") {
    return { decision: "fallback", blockReason: "gps_denied" };
  }

  if (
    !Number.isFinite(gps.lat) ||
    !Number.isFinite(gps.lng) ||
    gps.lat < -90 ||
    gps.lat > 90 ||
    gps.lng < -180 ||
    gps.lng > 180
  ) {
    return { decision: "fallback", blockReason: "gps_invalid" };
  }

  if (
    typeof gps.accuracy !== "number" ||
    !Number.isFinite(gps.accuracy) ||
    gps.accuracy <= 0 ||
    gps.accuracy > 50000
  ) {
    return { decision: "fallback", blockReason: "gps_invalid" };
  }

  // GPS must fall inside the same allowed country detected by IP.
  if (!isPointInCountry(gps.lat, gps.lng, geo.countryCode)) {
    return { decision: "fallback", blockReason: "gps_mismatch" };
  }

  return { decision: "allowed", blockReason: null };
}

// ==================== Short-Lived Challenge Token ====================

const TOKEN_TTL_MS = 5 * 60 * 1000;

function getTokenSecret() {
  const globalForSecret = globalThis as typeof globalThis & {
    __geoLinkTokenSecret?: string;
    __geoLinkWarnedTokenSecret?: boolean;
  };
  const configured = process.env.GEO_VERIFY_SECRET?.trim();
  if (configured) {
    return configured;
  }
  if (!globalForSecret.__geoLinkTokenSecret) {
    globalForSecret.__geoLinkTokenSecret = randomBytes(32).toString("hex");
    if (process.env.NODE_ENV === "production" && !globalForSecret.__geoLinkWarnedTokenSecret) {
      globalForSecret.__geoLinkWarnedTokenSecret = true;
      console.warn(
        "[geo-rules] GEO_VERIFY_SECRET is not set; using an ephemeral per-process secret."
      );
    }
  }
  return globalForSecret.__geoLinkTokenSecret;
}

function expandIpv6Prefix64(ip: string): string | null {
  const clean = ip.split("%")[0].toLowerCase();
  if (!clean.includes(":")) return null;
  const halves = clean.split("::");
  if (halves.length > 2) return null;

  const left = halves[0] ? halves[0].split(":").filter(Boolean) : [];
  const right = halves[1] ? halves[1].split(":").filter(Boolean) : [];
  const missing = 8 - (left.length + right.length);
  if (halves.length === 1 && left.length !== 8) return null;
  if (halves.length === 2 && missing < 0) return null;

  const full =
    halves.length === 2
      ? [...left, ...Array<string>(missing).fill("0"), ...right]
      : left;
  if (full.length !== 8 || full.some((seg) => !/^[0-9a-f]{1,4}$/.test(seg))) {
    return null;
  }
  return `v6:${full
    .slice(0, 4)
    .map((seg) => seg.padStart(4, "0"))
    .join(":")}`;
}

function normalizeIpForTokenBinding(ip: string): string {
  const clean = ip.trim().toLowerCase();
  // Bind IPv6 addresses by /64 prefix to tolerate carrier privacy-extension address rotation.
  const v6Prefix = expandIpv6Prefix64(clean);
  return v6Prefix ?? clean;
}

export function createVerificationToken(payload: {
  slug: string;
  mode: VerificationMode;
  ip: string;
  countryCode: string;
  referer?: string;
}) {
  const exp = Date.now() + TOKEN_TTL_MS;
  const body = Buffer.from(
    JSON.stringify({
      slug: payload.slug,
      mode: payload.mode,
      ipKey: normalizeIpForTokenBinding(payload.ip),
      cc: payload.countryCode,
      referer: (payload.referer ?? "").slice(0, 240),
      exp
    }),
    "utf8"
  ).toString("base64url");
  const sig = createHmac("sha256", getTokenSecret()).update(body).digest("base64url");
  return `${body}.${sig}`;
}

export function verifyVerificationToken(
  token: string,
  expected: { slug: string; ip: string; countryCode: string }
): { ok: true; mode: VerificationMode; referer: string } | { ok: false } {
  const parts = token.split(".");
  if (parts.length !== 2) return { ok: false };
  const [body, sig] = parts;
  if (!body || !sig) return { ok: false };

  const expectedSig = createHmac("sha256", getTokenSecret())
    .update(body)
    .digest("base64url");

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) {
    return { ok: false };
  }

  try {
    const parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as {
      slug?: string;
      mode?: VerificationMode;
      ipKey?: string;
      cc?: string;
      referer?: string;
      exp?: number;
    };

    const expectedIpKey = normalizeIpForTokenBinding(expected.ip);
    const sameIpFamily =
      (parsed.ipKey?.startsWith("v6:") ?? false) === expectedIpKey.startsWith("v6:");
    const ipMatches =
      parsed.ipKey === expectedIpKey ||
      // Tolerate dual-stack IPv4 <-> IPv6 hops on mobile carriers when country still matches.
      (!sameIpFamily && parsed.cc === expected.countryCode && expected.countryCode !== "ZZ");

    if (
      parsed.slug !== expected.slug ||
      !ipMatches ||
      typeof parsed.exp !== "number" ||
      parsed.exp < Date.now() ||
      (parsed.mode !== "smart" && parsed.mode !== "strict")
    ) {
      return { ok: false };
    }

    return {
      ok: true,
      mode: parsed.mode,
      referer: typeof parsed.referer === "string" ? parsed.referer : ""
    };
  } catch {
    return { ok: false };
  }
}
