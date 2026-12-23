const BLOCKED_HOSTS = new Set([
  "localhost",
  "localhost.localdomain",
  "metadata",
  "metadata.google.internal"
]);

const BLOCKED_HOST_SUFFIXES = [".localhost", ".local", ".internal"];

function isPrivateIPv4(hostname: string) {
  const parts = hostname.split(".").map((part) => Number(part));

  if (
    parts.length !== 4 ||
    parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)
  ) {
    return false;
  }

  const [first, second] = parts;

  return (
    first === 0 ||
    first === 10 ||
    (first === 100 && second >= 64 && second <= 127) ||
    first === 127 ||
    (first === 169 && second === 254) ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168) ||
    first >= 224
  );
}

function parseMappedIPv4FromIPv6(ip: string): string | null {
  const mappedHex = ip.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i);
  if (mappedHex) {
    const hi = parseInt(mappedHex[1], 16);
    const lo = parseInt(mappedHex[2], 16);
    return `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
  }

  const mappedDotted = ip.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i);
  if (mappedDotted) {
    return mappedDotted[1];
  }

  return null;
}

function isPrivateOrLocalIPv6(hostname: string) {
  if (!hostname.startsWith("[") || !hostname.endsWith("]")) {
    return false;
  }

  const ip = hostname.slice(1, -1).toLowerCase().split("%")[0];

  if (ip === "::" || ip === "::1") {
    return true;
  }

  const mappedIpv4 = parseMappedIPv4FromIPv6(ip);
  if (mappedIpv4) {
    return isPrivateIPv4(mappedIpv4);
  }

  // Unique local addresses (fc00::/7), link-local (fe80::/10), multicast (ff00::/8)
  const firstSegment = ip.split(":")[0];
  if (firstSegment) {
    const value = parseInt(firstSegment, 16);
    if (!Number.isNaN(value)) {
      if ((value & 0xfe00) === 0xfc00) return true;
      if ((value & 0xffc0) === 0xfe80) return true;
      if ((value & 0xff00) === 0xff00) return true;
    }
  }

  return false;
}

export function parseSafePublicUrl(value: string) {
  const trimmed = value.trim();
  let parsed: URL;

  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false as const, error: "请输入有效的网址。" };
  }

  if (!["http:", "https:"].includes(parsed.protocol)) {
    return { ok: false as const, error: "只允许 HTTP 或 HTTPS 网址。" };
  }

  if (parsed.username || parsed.password) {
    return { ok: false as const, error: "网址不能包含用户名或密码信息。" };
  }

  if (trimmed.length > 2048) {
    return { ok: false as const, error: "网址过长。" };
  }

  const hostname = parsed.hostname.toLowerCase().replace(/\.$/, "");

  if (
    !hostname ||
    BLOCKED_HOSTS.has(hostname) ||
    BLOCKED_HOST_SUFFIXES.some((suffix) => hostname.endsWith(suffix)) ||
    isPrivateIPv4(hostname) ||
    isPrivateOrLocalIPv6(hostname)
  ) {
    return { ok: false as const, error: "不允许填写内网或本地网络地址。" };
  }

  return { ok: true as const, url: parsed.toString() };
}

export function parseExpiresAt(value: unknown) {
  if (value === null || value === undefined || value === "") {
    return { ok: true as const, expiresAt: null as string | null };
  }

  if (typeof value !== "string") {
    return { ok: false as const, error: "过期时间格式无效。" };
  }

  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return { ok: false as const, error: "请输入有效的过期时间。" };
  }

  return { ok: true as const, expiresAt: parsed.toISOString() };
}
