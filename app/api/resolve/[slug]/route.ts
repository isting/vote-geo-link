import { NextRequest, NextResponse } from "next/server";
import { getLinkBySlug, hasRecentForeignVisit, recordVisit } from "@/lib/db";
import { getGeoIntelligenceFromRequest } from "@/lib/geo";
import {
  evaluateVerification,
  verifyVerificationToken,
  type ClientSignals
} from "@/lib/geo-rules";
import { createSiteUrl } from "@/lib/site-url";

const FALLBACK_PATH = "/unavailable";
const DEVICE_COOKIE_NAME = "_vgl_did";

function jsonNoStore(payload: unknown, status = 200) {
  const response = NextResponse.json(payload, { status });
  response.headers.set("Cache-Control", "no-store");
  return response;
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ slug: string }> }
) {
  const { slug } = await context.params;
  const link = await getLinkBySlug(slug);
  const fallbackUrl = createSiteUrl(
    request,
    `${FALLBACK_PATH}?ref=${encodeURIComponent(slug)}`
  ).toString();

  if (!link || link.status !== "active") {
    return jsonNoStore({ ok: false, redirectUrl: fallbackUrl });
  }

  if (link.expiresAt && new Date(link.expiresAt).getTime() <= Date.now()) {
    return jsonNoStore({ ok: false, redirectUrl: fallbackUrl });
  }

  let body: {
    token?: string;
    signals?: ClientSignals;
  };

  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonNoStore({ ok: false, redirectUrl: fallbackUrl }, 400);
  }

  const geo = await getGeoIntelligenceFromRequest(request, {
    requireNetworkInfo: true
  });
  const userAgent = request.headers.get("user-agent") ?? "";
  const acceptLanguageHeader = request.headers.get("accept-language") ?? "";

  const verifiedToken =
    typeof body.token === "string"
      ? verifyVerificationToken(body.token, { slug: link.slug, ip: geo.ip })
      : ({ ok: false } as const);

  const cookieDeviceId = request.cookies.get(DEVICE_COOKIE_NAME)?.value?.trim() ?? "";
  const signalDeviceHash =
    typeof body.signals?.deviceHash === "string"
      ? body.signals.deviceHash.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 32)
      : "";
  const deviceHash = cookieDeviceId || signalDeviceHash;

  if (!verifiedToken.ok || verifiedToken.mode !== link.verificationMode) {
    await recordVisit({
      link,
      countryCode: geo.countryCode,
      decision: "fallback",
      ip: geo.ip,
      userAgent,
      referer: request.headers.get("referer") ?? "",
      verificationMode: link.verificationMode,
      blockReason: "invalid_token",
      timezone: typeof body.signals?.timezone === "string" ? body.signals.timezone : "",
      isp: geo.isp || geo.org,
      deviceHash
    });
    return jsonNoStore({ ok: false, redirectUrl: fallbackUrl }, 403);
  }

  // Check impossible travel against both cookie device ID and client fingerprint hash.
  let recentForeignCountry: string | null = null;
  if (cookieDeviceId) {
    recentForeignCountry = await hasRecentForeignVisit(
      cookieDeviceId,
      link.allowedCountries
    );
  }
  if (!recentForeignCountry && signalDeviceHash && signalDeviceHash !== cookieDeviceId) {
    recentForeignCountry = await hasRecentForeignVisit(
      signalDeviceHash,
      link.allowedCountries
    );
  }

  const outcome = evaluateVerification({
    mode: link.verificationMode,
    allowedCountries: link.allowedCountries,
    geo,
    signals: body.signals,
    acceptLanguageHeader,
    recentForeignCountry
  });

  await recordVisit({
    link,
    countryCode: geo.countryCode,
    decision: outcome.decision,
    ip: geo.ip,
    userAgent,
    referer: verifiedToken.referer || (request.headers.get("referer") ?? ""),
    verificationMode: link.verificationMode,
    blockReason: outcome.blockReason,
    timezone: typeof body.signals?.timezone === "string" ? body.signals.timezone : "",
    isp: geo.isp || geo.org,
    deviceHash
  });

  if (outcome.decision === "allowed") {
    return jsonNoStore({ ok: true, redirectUrl: link.targetUrl });
  }

  return jsonNoStore({ ok: false, redirectUrl: fallbackUrl });
}
