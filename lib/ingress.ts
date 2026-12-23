import { timingSafeEqual } from "node:crypto";

// The reverse proxy replaces this header before forwarding every request.
export function getTrustedIngressHeaders(request: Request): Headers | null {
  const secret = process.env.TRUSTED_PROXY_SECRET?.trim();
  const supplied = request.headers.get("x-geolink-proxy-secret");
  if (!secret || !supplied) return null;

  const expected = Buffer.from(secret);
  const actual = Buffer.from(supplied);
  return actual.length === expected.length && timingSafeEqual(actual, expected)
    ? request.headers
    : null;
}
