import { strict as assert } from "node:assert";
import { test } from "node:test";
import { isPointInCountry } from "../lib/country-polygons";
import { getClientIp, getGeoIntelligenceFromRequest } from "../lib/geo";
import { getGeoBlockReason } from "../lib/geo-rules";
import {
  buildWhatsAppDeepLink,
  getClientPlatform,
  prefersAndroidIntent
} from "../lib/whatsapp-deeplink";

const secret = "local-test-ingress";

function request(headers?: HeadersInit) {
  return new Request("http://localhost/", { headers });
}

test("only the configured ingress supplies client and CDN metadata", async (t) => {
  const restoreSecret = process.env.TRUSTED_PROXY_SECRET;
  const restoreCdn = process.env.TRUST_CDN_HEADERS;
  t.after(() => {
    if (restoreSecret === undefined) delete process.env.TRUSTED_PROXY_SECRET;
    else process.env.TRUSTED_PROXY_SECRET = restoreSecret;
    if (restoreCdn === undefined) delete process.env.TRUST_CDN_HEADERS;
    else process.env.TRUST_CDN_HEADERS = restoreCdn;
  });
  process.env.TRUSTED_PROXY_SECRET = secret;
  process.env.TRUST_CDN_HEADERS = "true";
  const headers = {
    "x-real-ip": "::ffff:127.0.0.1",
    "x-geolink-country": "IN",
    "x-geolink-asn": "AS24560"
  };
  assert.equal(getClientIp(request(headers)), "unknown");
  assert.equal((await getGeoIntelligenceFromRequest(request(headers))).countryCode, "ZZ");

  const trusted = request({ ...headers, "x-geolink-proxy-secret": secret });
  assert.equal(getClientIp(trusted), "127.0.0.1");
  const geo = await getGeoIntelligenceFromRequest(trusted, { requireNetworkInfo: true });
  assert.equal(geo.countryCode, "IN");
  assert.equal(geo.hasNetworkInfo, true);
  assert.equal(geo.source, "header");
});

test("a provider with only a country result cannot attest the network", async (t) => {
  const previous = { ...process.env };
  t.after(() => {
    for (const key of ["TRUSTED_PROXY_SECRET", "TRUST_CDN_HEADERS", "IPWHOIS_API_KEY"]) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  });
  process.env.TRUSTED_PROXY_SECRET = secret;
  process.env.TRUST_CDN_HEADERS = "false";
  process.env.IPWHOIS_API_KEY = "test-provider-key";
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: URL | string) => {
    const url = new URL(input);
    calls.push(url.hostname);
    if (url.hostname === "ipwhois.pro") {
      assert.equal(url.searchParams.get("key"), "test-provider-key");
      return new Response(null, { status: 429, headers: { "Retry-After": "60" } });
    }
    assert.equal(url.hostname, "api.country.is");
    return Response.json({ country: "IN" });
  });
  const forwarded = request({
    "x-geolink-proxy-secret": secret,
    "x-real-ip": "8.8.4.4"
  });
  const [geo, concurrent] = await Promise.all([
    getGeoIntelligenceFromRequest(forwarded, { requireNetworkInfo: true }),
    getGeoIntelligenceFromRequest(forwarded)
  ]);
  assert.deepEqual(geo, concurrent);
  assert.equal(geo.source, "country-is");
  assert.equal(geo.hasNetworkInfo, false);
  assert.equal(getGeoBlockReason("fast", ["IN"], geo), null);
  assert.equal(getGeoBlockReason("smart", ["IN"], geo), "network_unavailable");
  assert.equal(getGeoBlockReason("strict", ["IN"], geo), "network_unavailable");
  assert.deepEqual(calls, ["ipwhois.pro", "api.country.is"]);
});

test("US geography accepts mainland and island cities and rejects points outside its land border", () => {
  for (const [lat, lon] of [
    [40.7128, -74.006],
    [21.3069, -157.8583],
    [61.2181, -149.9003],
    [51.8785, -176.6460],
    [52.8406, 173.1862]
  ]) {
    assert.equal(isPointInCountry(lat, lon, "US"), true, `Expected US at ${lat}, ${lon}`);
  }

  assert.equal(isPointInCountry(43.6532, -79.3832, "US"), false);
  assert.equal(isPointInCountry(32.5149, -117.0382, "US"), false);
  assert.equal(isPointInCountry(28.6139, 77.2090, "IN"), true);
});

test("WhatsApp deep link parser converts group and chat links while ignoring non-WhatsApp URLs", () => {
  const group = buildWhatsAppDeepLink("https://chat.whatsapp.com/C5SO0aDN5zGK3QqifhvoEX");
  assert.deepEqual(group, {
    kind: "group",
    webUrl: "https://chat.whatsapp.com/C5SO0aDN5zGK3QqifhvoEX",
    schemeUrl: "whatsapp://chat?code=C5SO0aDN5zGK3QqifhvoEX",
    androidIntentUrl:
      "intent://chat?code=C5SO0aDN5zGK3QqifhvoEX#Intent;scheme=whatsapp;S.browser_fallback_url=https%3A%2F%2Fchat.whatsapp.com%2FC5SO0aDN5zGK3QqifhvoEX;end"
  });

  const waMe = buildWhatsAppDeepLink("https://wa.me/15551234567?text=Hello%20world");
  assert.equal(waMe?.kind, "chat");
  assert.equal(waMe?.schemeUrl, "whatsapp://send?phone=15551234567&text=Hello%20world");

  const apiSend = buildWhatsAppDeepLink("https://api.whatsapp.com/send?phone=+1-555-123-4567&text=Hi");
  assert.equal(apiSend?.schemeUrl, "whatsapp://send?phone=15551234567&text=Hi");

  assert.equal(buildWhatsAppDeepLink("https://wa.me/message/ABCDEFG12345"), null);
  assert.equal(buildWhatsAppDeepLink("https://example.com/landing"), null);

  const iosUa = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1";
  const androidChromeUa = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36";
  const androidWvUa = "Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/124.0.0.0 Mobile Safari/537.36";
  const desktopUa = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

  assert.equal(getClientPlatform(iosUa), "ios");
  assert.equal(getClientPlatform(androidChromeUa), "android");
  assert.equal(getClientPlatform(desktopUa), "desktop");
  assert.equal(prefersAndroidIntent(androidChromeUa), true);
  assert.equal(prefersAndroidIntent(androidWvUa), false);
  assert.equal(prefersAndroidIntent(iosUa), false);
  assert.equal(prefersAndroidIntent(desktopUa), false);
});
