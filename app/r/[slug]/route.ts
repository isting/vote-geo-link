import { randomBytes } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { isRequestHttps } from "@/lib/auth";
import { getLinkBySlug, hasRecentForeignVisit, recordVisit } from "@/lib/db";
import { getGeoIntelligenceFromRequest } from "@/lib/geo";
import { createVerificationToken, evaluateVerification, getGeoBlockReason } from "@/lib/geo-rules";
import { createSiteUrl } from "@/lib/site-url";
import type { VerificationMode } from "@/lib/types";
import {
  buildWhatsAppDeepLink,
  getClientPlatform,
  prefersAndroidIntent,
  type ClientPlatform,
  type WhatsAppDeepLink
} from "@/lib/whatsapp-deeplink";

export const dynamic = "force-dynamic";

const FALLBACK_PATH = "/unavailable";
const DEVICE_COOKIE_NAME = "_vgl_did";

function getOrCreateDeviceId(request: NextRequest) {
  const existing = request.cookies.get(DEVICE_COOKIE_NAME)?.value?.trim();
  if (existing && /^[a-f0-9]{16,32}$/i.test(existing)) {
    return { deviceId: existing, isNew: false };
  }
  return { deviceId: randomBytes(12).toString("hex"), isNew: true };
}

function attachDeviceCookie(
  response: NextResponse,
  request: NextRequest,
  deviceId: string,
  isNew: boolean
) {
  if (!isNew) return;
  response.cookies.set(DEVICE_COOKIE_NAME, deviceId, {
    httpOnly: true,
    sameSite: "lax",
    secure: isRequestHttps(request),
    path: "/",
    maxAge: 60 * 60 * 24 * 30
  });
}

function redirectNoStore(
  url: string,
  request: NextRequest,
  deviceId?: string,
  isNewDevice?: boolean
) {
  const response = new NextResponse(null, {
    status: 302,
    headers: { Location: url, "Cache-Control": "no-store" }
  });
  if (deviceId && isNewDevice) {
    attachDeviceCookie(response, request, deviceId, true);
  }
  return response;
}

function escapeHtmlAttr(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function renderInterstitialHtml(options: {
  slug: string;
  mode: Extract<VerificationMode, "smart" | "strict">;
  token: string;
  fallbackUrl: string;
}) {
  const { slug, mode, token, fallbackUrl } = options;
  const safeFallback = escapeHtmlAttr(fallbackUrl);
  const configJson = JSON.stringify({
    endpoint: `/api/resolve/${encodeURIComponent(slug)}`,
    token,
    mode,
    fallback: fallbackUrl
  }).replace(/</g, "\\u003c");

  const isStrict = mode === "strict";

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1" />
<meta name="robots" content="noindex,nofollow" />
<title>Redirecting…</title>
<noscript><meta http-equiv="refresh" content="0;url=${safeFallback}" /></noscript>
<style>
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:20px;background:#f8fafc;color:#0f172a;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}
.card{width:min(360px,100%);background:#fff;border:1px solid #e2e8f0;border-radius:14px;padding:28px 24px;text-align:center;box-shadow:0 8px 24px rgba(15,23,42,.06)}
.spinner{width:28px;height:28px;margin:0 auto 14px;border:3px solid #e2e8f0;border-top-color:#1d4ed8;border-radius:50%;animation:s .75s linear infinite}
@keyframes s{to{transform:rotate(360deg)}}
h1{margin:0 0 8px;font-size:17px;font-weight:700}
p{margin:0;font-size:13px;line-height:1.55;color:#64748b}
.btn{margin-top:16px;width:100%;height:42px;border:0;border-radius:8px;background:#1d4ed8;color:#fff;font-size:14px;font-weight:600;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;text-decoration:none}
.btn:disabled{opacity:.6;cursor:not-allowed}
.wa-btn{background:#25d366;color:#fff}
.sublink{display:inline-block;margin-top:12px;font-size:12px;color:#64748b;text-decoration:underline}
.hint{margin-top:12px;font-size:12px;color:#94a3b8}
.hidden{display:none}
</style>
</head>
<body>
<main class="card">
  <div id="spin" class="spinner ${isStrict ? "hidden" : ""}"></div>
  <h1 id="title">${isStrict ? "Location Verification" : "Checking Access…"}</h1>
  <p id="desc">${
    isStrict
      ? "Please allow location access so we can confirm you are in an eligible region."
      : "Verifying your region, you will be redirected shortly."
  }</p>
  <button id="geoBtn" class="btn ${isStrict ? "" : "hidden"}" type="button">Allow Location & Continue</button>
  <a id="waBtn" class="btn wa-btn hidden" href="#" rel="noopener noreferrer">Open in WhatsApp</a>
  <a id="waAlt" class="sublink hidden" href="#" rel="noopener noreferrer">Open directly in app</a>
  <p id="hint" class="hint ${isStrict ? "" : "hidden"}">If location prompt does not appear in an in-app browser, try opening in Chrome or Safari.</p>
</main>
<script>
(function(){
  var cfg=${configJson};
  var submitted=false;
  window.addEventListener("pageshow",function(ev){
    if(ev.persisted){window.location.reload();}
  });
  function simpleHash(str){
    var h=2166136261;
    for(var i=0;i<str.length;i++){h^=str.charCodeAt(i);h=Math.imul(h,16777619);}
    return (h>>>0).toString(16).padStart(8,"0");
  }
  function getClientFp(){
    try{
      var k="_vgl_fp";
      var saved=window.localStorage&&localStorage.getItem(k);
      if(saved&&saved.length>=8)return saved;
      var raw=[
        navigator.platform||"",
        screen.width+"x"+screen.height+"x"+(window.devicePixelRatio||1),
        Intl.DateTimeFormat().resolvedOptions().timeZone||"",
        (navigator.languages&&navigator.languages.join(","))||navigator.language||""
      ].join("|");
      var fp=simpleHash(raw)+simpleHash(raw.split("").reverse().join(""));
      if(window.localStorage)localStorage.setItem(k,fp);
      return fp;
    }catch(e){return "";}
  }
  function collectBaseSignals(){
    var tz="";
    try{tz=Intl.DateTimeFormat().resolvedOptions().timeZone||"";}catch(e){}
    var offset=null;
    try{offset=new Date().getTimezoneOffset();}catch(e){}
    var langs=[];
    try{
      langs=Array.isArray(navigator.languages)&&navigator.languages.length
        ? Array.prototype.slice.call(navigator.languages,0,6)
        : (navigator.language?[navigator.language]:[]);
    }catch(e){}
    return {
      timezone:tz,
      timezoneOffset:offset,
      languages:langs,
      webdriver:Boolean(navigator.webdriver),
      maxTouchPoints:typeof navigator.maxTouchPoints==="number"?navigator.maxTouchPoints:0,
      deviceHash:getClientFp()
    };
  }
  function launchWhatsApp(appLaunch){
    var spinEl=document.getElementById("spin");
    var titleEl=document.getElementById("title");
    var descEl=document.getElementById("desc");
    var geoBtnEl=document.getElementById("geoBtn");
    var hintEl=document.getElementById("hint");
    var waBtnEl=document.getElementById("waBtn");
    var waAltEl=document.getElementById("waAlt");
    var isIos=appLaunch.platform==="ios"||/iphone|ipad|ipod/i.test(navigator.userAgent||"");
    var isDesktop=appLaunch.platform==="desktop";
    var autoUrl=appLaunch.useAndroidIntent?appLaunch.androidIntentUrl:appLaunch.schemeUrl;
    var primaryHref=isIos?appLaunch.webUrl:autoUrl;
    var altHref=isIos?appLaunch.schemeUrl:appLaunch.webUrl;
    if(geoBtnEl)geoBtnEl.classList.add("hidden");
    if(hintEl)hintEl.classList.add("hidden");
    if(spinEl)spinEl.classList.remove("hidden");
    if(titleEl)titleEl.textContent="Opening WhatsApp…";
    if(descEl)descEl.textContent="Launching WhatsApp app. Click the button below if it does not open automatically.";
    if(waBtnEl){
      waBtnEl.href=primaryHref;
      waBtnEl.classList.remove("hidden");
    }
    if(waAltEl){
      waAltEl.href=altHref;
      waAltEl.textContent=isIos?"Try direct app link":(isDesktop?"Continue in browser":"Open in browser instead");
      waAltEl.classList.remove("hidden");
    }
    var leftPage=false;
    function markLeft(){leftPage=true;}
    document.addEventListener("visibilitychange",function(){if(document.hidden)markLeft();});
    window.addEventListener("pagehide",markLeft);
    window.location.href=autoUrl;
    setTimeout(function(){
      if(leftPage)return;
      if(spinEl)spinEl.classList.add("hidden");
      if(titleEl)titleEl.textContent="Continue to WhatsApp";
      if(descEl)descEl.textContent="Tap the button below to open WhatsApp directly.";
    },1500);
  }
  function submit(extra){
    if(submitted)return;
    submitted=true;
    var signals=collectBaseSignals();
    if(extra){for(var k in extra){signals[k]=extra[k];}}
    fetch(cfg.endpoint,{
      method:"POST",
      credentials:"same-origin",
      headers:{"content-type":"application/json"},
      body:JSON.stringify({token:cfg.token,signals:signals})
    })
    .then(function(r){return r.json();})
    .then(function(data){
      if(data&&data.ok&&data.appLaunch){
        launchWhatsApp(data.appLaunch);
        return;
      }
      window.location.replace((data&&data.redirectUrl)||cfg.fallback);
    })
    .catch(function(){
      window.location.replace(cfg.fallback);
    });
  }
  if(cfg.mode==="smart"){
    submit(null);
    return;
  }
  var spin=document.getElementById("spin");
  var btn=document.getElementById("geoBtn");
  var desc=document.getElementById("desc");
  var manualTries=0;
  function requestGeo(isManual){
    if(submitted)return;
    if(!navigator.geolocation){
      submit({gps:null,gpsError:"unsupported"});
      return;
    }
    if(isManual){manualTries+=1;}
    if(spin)spin.classList.remove("hidden");
    if(btn){btn.disabled=true;btn.textContent="Requesting Location…";}
    if(desc)desc.textContent="Waiting for location permission…";
    navigator.geolocation.getCurrentPosition(
      function(pos){
        submit({
          gps:{
            lat:pos.coords.latitude,
            lng:pos.coords.longitude,
            accuracy:pos.coords.accuracy
          }
        });
      },
      function(err){
        var code=err&&typeof err.code==="number"?err.code:0;
        // On auto-trigger or timeout, let the user tap the button (many mobile WebViews require a user gesture).
        if(!isManual||(code!==1&&manualTries<2)){
          if(spin)spin.classList.add("hidden");
          if(btn){btn.disabled=false;btn.textContent="Allow Location & Continue";}
          if(desc){
            desc.textContent=code===1
              ?"Location permission is required. Tap the button below and choose Allow."
              :"Unable to read location yet. Tap the button below to try again.";
          }
          return;
        }
        submit({gps:null,gpsError:(err&&err.message)||"denied"});
      },
      {enableHighAccuracy:false,timeout:9000,maximumAge:60000}
    );
  }
  if(btn)btn.addEventListener("click",function(){requestGeo(true);});
  requestGeo(false);
})();
</script>
</body>
</html>`;
}

function renderWhatsAppLaunchHtml(options: {
  deepLink: WhatsAppDeepLink;
  platform: ClientPlatform;
  useAndroidIntent: boolean;
}) {
  const { deepLink, platform, useAndroidIntent } = options;
  const autoUrl = useAndroidIntent ? deepLink.androidIntentUrl : deepLink.schemeUrl;
  const isIos = platform === "ios";
  const primaryHref = isIos ? deepLink.webUrl : autoUrl;
  const altHref = isIos ? deepLink.schemeUrl : deepLink.webUrl;
  const altLabel = isIos
    ? "Try direct app link"
    : platform === "desktop"
      ? "Continue in browser"
      : "Open in browser instead";
  const safePrimaryHref = escapeHtmlAttr(primaryHref);
  const safeAltHref = escapeHtmlAttr(altHref);
  const safeWebUrl = escapeHtmlAttr(deepLink.webUrl);
  const autoUrlJson = JSON.stringify(autoUrl).replace(/</g, "\\u003c");

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1" />
<meta name="robots" content="noindex,nofollow" />
<title>Opening WhatsApp…</title>
<noscript><meta http-equiv="refresh" content="0;url=${safeWebUrl}" /></noscript>
<style>
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:20px;background:#f8fafc;color:#0f172a;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}
.card{width:min(360px,100%);background:#fff;border:1px solid #e2e8f0;border-radius:14px;padding:28px 24px;text-align:center;box-shadow:0 8px 24px rgba(15,23,42,.06)}
.spinner{width:28px;height:28px;margin:0 auto 14px;border:3px solid #e2e8f0;border-top-color:#25d366;border-radius:50%;animation:s .75s linear infinite}
@keyframes s{to{transform:rotate(360deg)}}
h1{margin:0 0 8px;font-size:17px;font-weight:700}
p{margin:0;font-size:13px;line-height:1.55;color:#64748b}
.btn{margin-top:16px;width:100%;height:44px;border:0;border-radius:8px;background:#25d366;color:#fff;font-size:15px;font-weight:600;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;text-decoration:none}
.sublink{display:inline-block;margin-top:12px;font-size:12px;color:#64748b;text-decoration:underline}
.hidden{display:none}
</style>
</head>
<body>
<main class="card">
  <div id="spin" class="spinner"></div>
  <h1 id="title">Opening WhatsApp…</h1>
  <p id="desc">Launching WhatsApp app. Tap the button below if it does not open automatically.</p>
  <a id="openBtn" class="btn" href="${safePrimaryHref}" rel="noopener noreferrer">Open in WhatsApp</a>
  <a class="sublink" href="${safeAltHref}" rel="noopener noreferrer">${altLabel}</a>
</main>
<script>
(function(){
  var autoUrl=${autoUrlJson};
  var leftPage=false;
  function markLeft(){leftPage=true;}
  document.addEventListener("visibilitychange",function(){if(document.hidden)markLeft();});
  window.addEventListener("pagehide",markLeft);
  window.location.href=autoUrl;
  setTimeout(function(){
    if(leftPage)return;
    var spin=document.getElementById("spin");
    var title=document.getElementById("title");
    var desc=document.getElementById("desc");
    if(spin)spin.classList.add("hidden");
    if(title)title.textContent="Continue to WhatsApp";
    if(desc)desc.textContent="Tap the button below to open WhatsApp directly.";
  },1500);
})();
</script>
</body>
</html>`;
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ slug: string }> }
) {
  const { slug } = await context.params;
  const link = await getLinkBySlug(slug);
  const fallbackPath = `${FALLBACK_PATH}?ref=${encodeURIComponent(slug)}` as const;
  const fallbackUrl = createSiteUrl(fallbackPath);

  if (!link || link.status !== "active") {
    return redirectNoStore(fallbackUrl, request);
  }

  if (link.expiresAt && new Date(link.expiresAt).getTime() <= Date.now()) {
    return redirectNoStore(fallbackUrl, request);
  }

  const mode = link.verificationMode;
  const { deviceId, isNew } = getOrCreateDeviceId(request);
  const userAgent = request.headers.get("user-agent") ?? "";
  const referer = request.headers.get("referer") ?? "";

  // Tier 1: Fast IP-only 302 redirect (zero interstitial delay)
  if (mode === "fast") {
    const geo = await getGeoIntelligenceFromRequest(request, {
      requireNetworkInfo: false
    });
    const outcome = evaluateVerification({
      mode: "fast",
      allowedCountries: link.allowedCountries,
      geo
    });

    await recordVisit({
      link,
      countryCode: geo.countryCode,
      decision: outcome.decision,
      ip: geo.ip,
      userAgent,
      referer,
      verificationMode: "fast",
      blockReason: outcome.blockReason,
      isp: geo.isp || geo.org,
      deviceHash: deviceId
    });

    if (outcome.decision === "allowed") {
      const waDeepLink = buildWhatsAppDeepLink(link.targetUrl);
      if (waDeepLink) {
        const html = renderWhatsAppLaunchHtml({
          deepLink: waDeepLink,
          platform: getClientPlatform(userAgent),
          useAndroidIntent: prefersAndroidIntent(userAgent)
        });
        const response = new NextResponse(html, {
          status: 200,
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store",
            "X-Robots-Tag": "noindex, nofollow"
          }
        });
        attachDeviceCookie(response, request, deviceId, isNew);
        return response;
      }
    }

    return redirectNoStore(
      outcome.decision === "allowed" ? link.targetUrl : fallbackUrl,
      request,
      deviceId,
      isNew
    );
  }

  // Tier 2 & 3 (smart / strict): Server-side fast pre-check before serving H5 interstitial
  const geo = await getGeoIntelligenceFromRequest(request, {
    requireNetworkInfo: true
  });

  const geoBlockReason = getGeoBlockReason(mode, link.allowedCountries, geo);
  if (geoBlockReason) {
    await recordVisit({
      link,
      countryCode: geo.countryCode,
      decision: "fallback",
      ip: geo.ip,
      userAgent,
      referer,
      verificationMode: mode,
      blockReason: geoBlockReason,
      isp: geo.isp || geo.org,
      deviceHash: deviceId
    });
    return redirectNoStore(fallbackUrl, request, deviceId, isNew);
  }

  const recentForeign = await hasRecentForeignVisit(deviceId, link.allowedCountries);
  if (recentForeign) {
    await recordVisit({
      link,
      countryCode: geo.countryCode,
      decision: "fallback",
      ip: geo.ip,
      userAgent,
      referer,
      verificationMode: mode,
      blockReason: "impossible_travel",
      isp: geo.isp || geo.org,
      deviceHash: deviceId
    });
    return redirectNoStore(fallbackUrl, request, deviceId, isNew);
  }

  // Passed server pre-checks -> serve ultra-lightweight H5 verification page (targetUrl NOT embedded)
  const token = createVerificationToken({
    slug: link.slug,
    mode,
    ip: geo.ip,
    countryCode: geo.countryCode,
    referer
  });

  const html = renderInterstitialHtml({
    slug: link.slug,
    mode,
    token,
    fallbackUrl
  });

  const response = new NextResponse(html, {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex, nofollow"
    }
  });
  attachDeviceCookie(response, request, deviceId, isNew);
  return response;
}
