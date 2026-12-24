import { NextRequest, NextResponse } from "next/server";
import { getLinkBySlug, hasRecentForeignVisit, recordVisit } from "@/lib/db";
import { getGeoIntelligenceFromRequest } from "@/lib/geo";
import {
  evaluateVerification,
  verifyVerificationToken,
  type ClientSignals
} from "@/lib/geo-rules";
import { createSiteUrl } from "@/lib/site-url";
import {
  buildWhatsAppDeepLink,
  getClientPlatform,
  prefersAndroidIntent
} from "@/lib/whatsapp-deeplink";

export const dynamic = "force-dynamic";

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
  const fallbackUrl = createSiteUrl(`${FALLBACK_PATH}?ref=${encodeURIComponent(slug)}`);

  if (!link || link.status !== "active") {
    return jsonNoStore({ ok: false, redirectUrl: fallbackUrl });
  }

  if (link.expiresAt && new Date(link.expiresAt).getTime() <= Date.now()) {
    return jsonNoStore({ ok: false, redirectUrl: fallbackUrl });
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ ok: false, redirectUrl: fallbackUrl }, 400);
  }

  if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
    return jsonNoStore({ ok: false, redirectUrl: fallbackUrl }, 400);
  }

  const body = rawBody as {
    token?: unknown;
    signals?: unknown;
  };
  const signals: ClientSignals =
    body.signals && typeof body.signals === "object" && !Array.isArray(body.signals)
      ? (body.signals as ClientSignals)
      : {};

  const geo = await getGeoIntelligenceFromRequest(request, {
    requireNetworkInfo: true
  });
  const userAgent = request.headers.get("user-agent") ?? "";
  const acceptLanguageHeader = request.headers.get("accept-language") ?? "";

  const verifiedToken =
    typeof body.token === "string"
      ? verifyVerificationToken(body.token, {
          slug: link.slug,
          ip: geo.ip,
          countryCode: geo.countryCode
        })
      : ({ ok: false } as const);

  const cookieDeviceId = request.cookies.get(DEVICE_COOKIE_NAME)?.value?.trim() ?? "";
  const signalDeviceHash =
    typeof signals.deviceHash === "string"
      ? signals.deviceHash.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 32)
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
      timezone: typeof signals.timezone === "string" ? signals.timezone : "",
      isp: geo.isp || geo.org,
      deviceHash
    });
    return jsonNoStore({ ok: false, redirectUrl: fallbackUrl }, 403);
  }

  // Check impossible travel against cookie device ID (and fallback fingerprint if present).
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
    signals,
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
    timezone: typeof signals.timezone === "string" ? signals.timezone : "",
    isp: geo.isp || geo.org,
    deviceHash
  });

  if (outcome.decision === "allowed") {
    const waDeepLink = buildWhatsAppDeepLink(link.targetUrl);
    if (waDeepLink) {
      return jsonNoStore({
        ok: true,
        redirectUrl: link.targetUrl,
        appLaunch: {
          kind: waDeepLink.kind,
          platform: getClientPlatform(userAgent),
          webUrl: waDeepLink.webUrl,
          schemeUrl: waDeepLink.schemeUrl,
          androidIntentUrl: waDeepLink.androidIntentUrl,
          useAndroidIntent: prefersAndroidIntent(userAgent)
        }
      });
    }
    return jsonNoStore({ ok: true, redirectUrl: link.targetUrl });
  }

  return jsonNoStore({ ok: false, redirectUrl: fallbackUrl });
}
