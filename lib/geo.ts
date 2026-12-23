import type { NextRequest } from "next/server";

const COUNTRY_HEADER_PRIORITY = [
  "cf-ipcountry",
  "x-vercel-ip-country",
  "cloudfront-viewer-country",
  "fastly-client-country"
];

const ASN_HEADER_PRIORITY = ["cf-ipasn", "x-asn", "x-vercel-ip-asn"];

const PRIVATE_IP =
  /^(?:127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|::1|fc|fd|fe80)/i;

/** Indian mobile & consumer broadband ASNs that should never be flagged as datacenter/VPN. */
const TRUSTED_CARRIER_ASNS = new Set<number>([
  // Reliance Jio
  55836, 132215, 64050,
  // Bharti Airtel
  24560, 45609, 9498, 45271,
  // Vodafone Idea (Vi)
  55410, 38266, 18207, 45194,
  // BSNL / MTNL
  9829, 17813,
  // Tata / ACT / Hathway / RailTel / Excitel / GTPL / Asianet / Tikona / You / Spectra
  45820, 18101, 4755, 24309, 17488, 24186, 133982, 45916, 17747, 45117, 18209,
  10029
]);

const TRUSTED_CARRIER_KEYWORDS =
  /\b(reliance jio|jio infocomm|bharti airtel|airtel|vodafone idea|idea cellular|vodafone essar|bsnl|bharat sanchar|mtnl|atria convergence|act fibernet|hathway|excitel|gtpl|asianet|tikona|railtel|tata play|tata teleservices|you broadband|spectranet)\b/i;

/** Known cloud, VPS, hosting, and commercial VPN ASNs. */
const DATACENTER_OR_VPN_ASNS = new Set<number>([
  // AWS / GCP / Azure / Oracle / Alibaba / Tencent / Huawei / IBM
  16509, 14618, 15169, 396982, 8075, 31898, 45102, 37963, 132203, 45090,
  136907, 36351,
  // DigitalOcean / Vultr / Linode / OVH / Hetzner / Contabo / Scaleway / Kamatera / UpCloud
  14061, 20473, 63949, 16276, 24940, 51167, 12876, 36007, 202053,
  // Leaseweb / Zenlayer / DataPacket / M247 / VPN providers / Cloudflare WARP
  60781, 28753, 21859, 60068, 9009, 136787, 209103, 198093, 13335, 212238,
  396356, 206092, 62041, 49981, 53667, 29802, 46562, 30633, 20940
]);

const DATACENTER_OR_VPN_KEYWORDS =
  /\b(amazon|aws|google cloud|microsoft azure|microsoft corporation|digitalocean|linode|vultr|choopa|hetzner|ovh|oracle cloud|alibaba|aliyun|tencent cloud|huawei cloud|m247|datacamp|datapacket|packethub|nordvpn|expressvpn|surfshark|protonvpn|proton ag|mullvad|windscribe|cyberghost|private internet access|hotspot shield|cloudflare warp|vpn|proxy|tor exit|hosting|datacenter|data center|colocation|vps|cloud server|serverius|contabo|leaseweb|scaleway|kamatera|zenlayer|psychz|quadranet|sharktech|frantech|buyvm|hostinger|hostwinds|ionos|godaddy|rackspace|softlayer|ibm cloud|choopa|akamai technologies|fastly)\b/i;

export type GeoIntelligence = {
  ip: string;
  countryCode: string;
  asn: number | null;
  org: string;
  isp: string;
  isDatacenterOrVpn: boolean;
  isTrustedCarrier: boolean;
  source: "header" | "ipwho" | "private" | "fallback";
};

type CachedGeoRecord = {
  countryCode: string;
  asn: number | null;
  org: string;
  isp: string;
  expiresAt: number;
};

/** Short-lived cache so the same visitor IP is not looked up on every click. */
const geoCache = new Map<string, CachedGeoRecord>();
const CACHE_TTL_MS = 10 * 60 * 1000;
const MAX_CACHE_ENTRIES = 5000;

function setCachedGeo(ip: string, record: Omit<CachedGeoRecord, "expiresAt">) {
  const now = Date.now();
  if (geoCache.size >= MAX_CACHE_ENTRIES) {
    for (const [key, entry] of geoCache) {
      if (entry.expiresAt <= now) {
        geoCache.delete(key);
      }
    }
    if (geoCache.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = geoCache.keys().next().value;
      if (oldestKey) {
        geoCache.delete(oldestKey);
      }
    }
  }
  geoCache.set(ip, { ...record, expiresAt: now + CACHE_TTL_MS });
}

export function classifyNetwork(asn: number | null, org: string, isp: string) {
  const combined = `${org} ${isp}`.trim();
  const isTrustedCarrier =
    (asn !== null && TRUSTED_CARRIER_ASNS.has(asn)) ||
    (combined.length > 0 && TRUSTED_CARRIER_KEYWORDS.test(combined));

  if (isTrustedCarrier) {
    return { isTrustedCarrier: true, isDatacenterOrVpn: false };
  }

  const isDatacenterOrVpn =
    (asn !== null && DATACENTER_OR_VPN_ASNS.has(asn)) ||
    (combined.length > 0 && DATACENTER_OR_VPN_KEYWORDS.test(combined));

  return { isTrustedCarrier: false, isDatacenterOrVpn };
}

export function getClientIp(request: NextRequest) {
  const forwardedFor = request.headers.get("x-forwarded-for");
  const firstForwardedIp = forwardedFor?.split(",")[0];

  return normalizeIp(
    request.headers.get("cf-connecting-ip") ??
      firstForwardedIp ??
      request.headers.get("x-real-ip") ??
      "unknown"
  );
}

function normalizeIp(value: string) {
  let ip = value.trim().replace(/^"|"$/g, "");

  // Proxies may format addresses as "[IPv6]:port" or IPv4:port.
  const bracketedIpv6 = ip.match(/^\[([^\]]+)](?::\d+)?$/);
  if (bracketedIpv6) {
    ip = bracketedIpv6[1];
  } else if (/^\d{1,3}(?:\.\d{1,3}){3}:\d+$/.test(ip)) {
    ip = ip.slice(0, ip.lastIndexOf(":"));
  }

  return ip.replace(/^::ffff:/i, "") || "unknown";
}

function isPrivateOrUnknown(ip: string) {
  return ip === "unknown" || PRIVATE_IP.test(ip);
}

function getHeaderCountry(request: NextRequest): string | null {
  for (const header of COUNTRY_HEADER_PRIORITY) {
    const country = request.headers.get(header)?.trim().toUpperCase();
    if (country && /^[A-Z]{2}$/.test(country) && country !== "XX") {
      return country;
    }
  }
  return null;
}

function getHeaderAsn(request: NextRequest): number | null {
  for (const header of ASN_HEADER_PRIORITY) {
    const raw = request.headers.get(header)?.trim();
    if (!raw) continue;
    const numeric = Number(raw.replace(/^AS/i, ""));
    if (Number.isInteger(numeric) && numeric > 0) {
      return numeric;
    }
  }
  return null;
}

async function lookupGeoByIp(ip: string): Promise<Omit<CachedGeoRecord, "expiresAt"> | null> {
  const cached = geoCache.get(ip);
  if (cached && cached.expiresAt > Date.now()) {
    return {
      countryCode: cached.countryCode,
      asn: cached.asn,
      org: cached.org,
      isp: cached.isp
    };
  }

  try {
    const response = await fetch(`https://ipwho.is/${encodeURIComponent(ip)}`, {
      signal: AbortSignal.timeout(3000)
    });

    if (!response.ok) {
      return null;
    }

    const data = (await response.json()) as {
      success?: boolean;
      country_code?: string;
      connection?: {
        asn?: number;
        org?: string;
        isp?: string;
      };
    };

    const countryCode =
      data.success && data.country_code && /^[A-Z]{2}$/i.test(data.country_code)
        ? data.country_code.toUpperCase()
        : "ZZ";

    const asn =
      typeof data.connection?.asn === "number" && Number.isInteger(data.connection.asn)
        ? data.connection.asn
        : null;
    const org = typeof data.connection?.org === "string" ? data.connection.org.trim() : "";
    const isp = typeof data.connection?.isp === "string" ? data.connection.isp.trim() : "";

    const record = { countryCode, asn, org, isp };
    setCachedGeo(ip, record);
    return record;
  } catch {
    return null;
  }
}

/**
 * Resolve visitor country and optional network/ASN intelligence.
 * When `requireNetworkInfo` is true (smart/strict modes), also checks ASN/ISP even if a CDN country header exists.
 */
export async function getGeoIntelligenceFromRequest(
  request: NextRequest,
  options?: { requireNetworkInfo?: boolean }
): Promise<GeoIntelligence> {
  const ip = getClientIp(request);
  const headerCountry = getHeaderCountry(request);
  const headerAsn = getHeaderAsn(request);
  const requireNetworkInfo = Boolean(options?.requireNetworkInfo);

  // Fast path: CDN header is sufficient when network/ASN intelligence is not needed.
  if (headerCountry && !requireNetworkInfo) {
    const net = classifyNetwork(headerAsn, "", "");
    return {
      ip,
      countryCode: headerCountry,
      asn: headerAsn,
      org: "",
      isp: "",
      ...net,
      source: "header"
    };
  }

  if (isPrivateOrUnknown(ip)) {
    const net = classifyNetwork(headerAsn, "", "");
    return {
      ip,
      countryCode: headerCountry ?? "ZZ",
      asn: headerAsn,
      org: "",
      isp: "",
      ...net,
      source: headerCountry ? "header" : "private"
    };
  }

  const lookedUp = await lookupGeoByIp(ip);

  if (lookedUp) {
    const asn = lookedUp.asn ?? headerAsn;
    const countryCode = headerCountry ?? lookedUp.countryCode;
    const net = classifyNetwork(asn, lookedUp.org, lookedUp.isp);
    return {
      ip,
      countryCode,
      asn,
      org: lookedUp.org,
      isp: lookedUp.isp,
      ...net,
      source: headerCountry ? "header" : "ipwho"
    };
  }

  // Graceful fallback if ipwho.is timed out or returned non-2xx.
  const net = classifyNetwork(headerAsn, "", "");
  return {
    ip,
    countryCode: headerCountry ?? "ZZ",
    asn: headerAsn,
    org: "",
    isp: "",
    ...net,
    source: headerCountry ? "header" : "fallback"
  };
}

/** Backward-compatible helper returning only the 2-letter visitor country code. */
export async function getCountryFromRequest(request: NextRequest) {
  const geo = await getGeoIntelligenceFromRequest(request, {
    requireNetworkInfo: false
  });
  return geo.countryCode;
}
