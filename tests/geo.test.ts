import { strict as assert } from "node:assert";
import { test } from "node:test";
import { isPointInCountry } from "../lib/country-polygons";
import { getClientIp, getGeoIntelligenceFromRequest } from "../lib/geo";
import { getGeoBlockReason } from "../lib/geo-rules";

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
