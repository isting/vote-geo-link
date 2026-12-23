import { isIP } from "node:net";
import { getTrustedIngressHeaders } from "./ingress";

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
  /\b(amazon|aws|google cloud|microsoft azure|microsoft corporation|digitalocean|linode|vultr|choopa|hetzner|ovh|oracle cloud|alibaba|aliyun|tencent cloud|huawei cloud|m247|datacamp|datapacket|packethub|nordvpn|expressvpn|surfshark|protonvpn|proton ag|mullvad|windscribe|cyberghost|private internet access|hotspot shield|cloudflare warp|vpn|proxy|tor exit|hosting|datacenter|data center|colocation|vps|cloud server|serverius|contabo|leaseweb|scaleway|kamatera|zenlayer|psychz|quadranet|sharktech|frantech|buyvm|hostinger|hostwinds|ionos|godaddy|rackspace|softlayer|ibm cloud|akamai technologies|fastly)\b/i;

export type GeoIntelligence = {
  ip: string;
  countryCode: string;
  asn: number | null;
  org: string;
  isp: string;
  hasNetworkInfo: boolean;
  isDatacenterOrVpn: boolean;
  isTrustedCarrier: boolean;
  source: "header" | "ipwho" | "country-is" | "private" | "fallback";
};

type GeoRecord = Pick<GeoIntelligence, "countryCode" | "asn" | "org" | "isp"> & {
  source: "ipwho" | "country-is";
};

const globalForGeo = globalThis as typeof globalThis & {
  __geoLinkLookups?: {
    cache: Map<string, { record: GeoRecord | null; expiresAt: number }>;
    pending: Map<string, Promise<GeoRecord | null>>;
    pausedUntil: number;
  };
};
const lookups = globalForGeo.__geoLinkLookups ??= {
  cache: new Map(),
  pending: new Map(),
  pausedUntil: 0
};
const NETWORK_TTL_MS = 10 * 60 * 1000;
const RETRY_TTL_MS = 30 * 1000;
const MAX_CACHE_ENTRIES = 5000;

function hasNetworkInfo(network: Pick<GeoIntelligence, "asn" | "org" | "isp">) {
  return network.asn !== null || Boolean(network.org || network.isp);
}

function classifyNetwork(asn: number | null, org: string, isp: string) {
  const combined = (org + " " + isp).trim();
  const isTrustedCarrier =
    (asn !== null && TRUSTED_CARRIER_ASNS.has(asn)) ||
    TRUSTED_CARRIER_KEYWORDS.test(combined);
  const isDatacenterOrVpn = !isTrustedCarrier && (
    (asn !== null && DATACENTER_OR_VPN_ASNS.has(asn)) ||
    DATACENTER_OR_VPN_KEYWORDS.test(combined)
  );

  return { isTrustedCarrier, isDatacenterOrVpn };
}

function normalizeIp(value: string | null): string {
  const ip = value?.trim() ?? "";
  if (isIP(ip) === 4) return ip;
  if (isIP(ip) !== 6) return "unknown";

  const canonical = new URL("http://[" + ip.split("%")[0] + "]").hostname.slice(1, -1);
  const mapped = canonical.match(/^::ffff:([a-f0-9]{1,4}):([a-f0-9]{1,4})$/);
  if (!mapped) return canonical;
  const first = Number.parseInt(mapped[1], 16);
  const last = Number.parseInt(mapped[2], 16);
  return [first >> 8, first & 255, last >> 8, last & 255].join(".");
}

function isPrivateOrUnknown(ip: string): boolean {
  if (ip === "unknown" || ip === "::" || ip === "::1") return true;
  if (ip.includes(":")) {
    const first = Number.parseInt(ip.split(":")[0], 16);
    return (first & 0xfe00) === 0xfc00 ||
      (first & 0xffc0) === 0xfe80 ||
      (first & 0xff00) === 0xff00;
  }

  const [first, second] = ip.split(".").map(Number);
  return first === 0 || first === 10 ||
    (first === 100 && second >= 64 && second <= 127) ||
    first === 127 ||
    (first === 169 && second === 254) ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168) ||
    first >= 224;
}

export function getClientIp(request: Request) {
  return normalizeIp(getTrustedIngressHeaders(request)?.get("x-real-ip") ?? null);
}

function parseCountry(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const country = value.trim().toUpperCase();
  return /^[A-Z]{2}$/.test(country) && country !== "XX" && country !== "ZZ"
    ? country
    : null;
}

function parseAsn(value: unknown): number | null {
  if (typeof value === "string" && !/^(?:AS)?[0-9]+$/i.test(value.trim())) return null;
  if (typeof value !== "string" && typeof value !== "number") return null;
  const number = Number(String(value).trim().replace(/^AS/i, ""));
  return Number.isInteger(number) && number > 0 && number <= 4294967295 ? number : null;
}

function pausePrimaryProvider(retryAfter: string | null) {
  const seconds = retryAfter && /^\d+$/.test(retryAfter)
    ? Number(retryAfter)
    : (Date.parse(retryAfter ?? "") - Date.now()) / 1000;
  const delay = Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : RETRY_TTL_MS;
  const retryAt = Date.now() + Math.min(delay, 24 * 60 * 60 * 1000);
  lookups.pausedUntil = Math.max(lookups.pausedUntil, retryAt);
}

async function lookupNetwork(ip: string): Promise<GeoRecord | null> {
  if (Date.now() < lookups.pausedUntil) return null;
  const apiKey = process.env.IPWHOIS_API_KEY?.trim();
  const host = apiKey ? "ipwhois.pro" : "ipwho.is";
  const url = new URL("https://" + host + "/" + encodeURIComponent(ip));
  if (apiKey) url.searchParams.set("key", apiKey);
  url.searchParams.set("fields", "success,country_code,connection");

  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(3000),
      cache: "no-store",
      redirect: "error"
    });
    if (!response.ok) {
      if (response.status === 429) pausePrimaryProvider(response.headers.get("retry-after"));
      console.warn("[geo] Primary lookup returned HTTP " + response.status);
      return null;
    }

    const data = (await response.json()) as {
      success?: boolean;
      country_code?: string;
      connection?: { asn?: number; org?: string; isp?: string };
    };
    const countryCode = parseCountry(data.country_code);
    if (!data.success || !countryCode) return null;

    return {
      countryCode,
      asn: parseAsn(data.connection?.asn),
      org: typeof data.connection?.org === "string" ? data.connection.org.trim() : "",
      isp: typeof data.connection?.isp === "string" ? data.connection.isp.trim() : "",
      source: "ipwho"
    };
  } catch {
    console.warn("[geo] Primary lookup failed");
    return null;
  }
}

async function lookupCountryFallback(ip: string): Promise<GeoRecord | null> {
  try {
    const response = await fetch("https://api.country.is/" + encodeURIComponent(ip), {
      signal: AbortSignal.timeout(2500),
      cache: "no-store",
      redirect: "error"
    });
    if (!response.ok) return null;
    const data = (await response.json()) as { country?: string };
    const countryCode = parseCountry(data.country);
    return countryCode ? { countryCode, asn: null, org: "", isp: "", source: "country-is" } : null;
  } catch {
    return null;
  }
}

async function lookupGeoByIp(ip: string): Promise<GeoRecord | null> {
  const { cache, pending } = lookups;
  const cached = cache.get(ip);
  if (cached && cached.expiresAt > Date.now()) return cached.record;
  if (cached) cache.delete(ip);

  const existing = pending.get(ip);
  if (existing) return existing;

  const lookup = (async () => {
    const record = await lookupNetwork(ip) ?? await lookupCountryFallback(ip);
    if (cache.size >= MAX_CACHE_ENTRIES) {
      const oldest = cache.keys().next().value;
      if (oldest) cache.delete(oldest);
    }
    const ttl = record && hasNetworkInfo(record) ? NETWORK_TTL_MS : RETRY_TTL_MS;
    cache.set(ip, { record, expiresAt: Date.now() + ttl });
    return record;
  })();
  pending.set(ip, lookup);

  try {
    return await lookup;
  } finally {
    pending.delete(ip);
  }
}

export async function getGeoIntelligenceFromRequest(
  request: Request,
  options?: { requireNetworkInfo?: boolean }
): Promise<GeoIntelligence> {
  const ingress = getTrustedIngressHeaders(request);
  const ip = normalizeIp(ingress?.get("x-real-ip") ?? null);
  const cdn = process.env.TRUST_CDN_HEADERS === "true" ? ingress : null;
  const headerCountry = parseCountry(cdn?.get("x-geolink-country"));
  const headerAsn = parseAsn(cdn?.get("x-geolink-asn"));
  const isPrivate = isPrivateOrUnknown(ip);
  const needsLookup = !isPrivate && (
    !headerCountry || (options?.requireNetworkInfo && headerAsn === null)
  );
  const record = needsLookup ? await lookupGeoByIp(ip) : null;
  const network = {
    asn: record?.asn ?? headerAsn,
    org: record?.org ?? "",
    isp: record?.isp ?? ""
  };

  return {
    ip,
    countryCode: headerCountry ?? record?.countryCode ?? "ZZ",
    ...network,
    hasNetworkInfo: hasNetworkInfo(network),
    ...classifyNetwork(network.asn, network.org, network.isp),
    source: headerCountry ? "header" : record?.source ?? (isPrivate ? "private" : "fallback")
  };
}
