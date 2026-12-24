import { strict as assert } from "node:assert";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import type { CampaignLink, DatabaseShape, LinkStats, VisitEvent } from "../lib/types";

const repo = process.cwd();
const password = randomBytes(24).toString("base64url");
const secret = randomBytes(32).toString("hex");
const publicOrigin = "https://public.example.com";
const landing = "https://example.com/landing";
const ingress = {
  "x-geolink-proxy-secret": secret,
  "x-geolink-country": "IN",
  "x-geolink-asn": "24560",
  "x-real-ip": "127.0.0.1",
  "x-forwarded-proto": "https"
};

async function getSandbox(t: TestContext) {
  const tempRoot = await realpath(tmpdir());
  const dir = await mkdtemp(join(tempRoot, "geolink-test-"));
  const data = join(dir, "data");
  await mkdir(data);
  const db = join(data, "db.json");
  t.after(async () => {
    const target = await realpath(dir);
    assert.equal(dirname(target), tempRoot);
    assert.ok(basename(target).startsWith("geolink-test-"));
    await rm(target, { recursive: true, force: true });
  });

  async function seed(state: DatabaseShape) {
    await writeFile(db, JSON.stringify(state), "utf8");
  }

  await seed({ links: [], visits: [] });
  return { dir, db, seed };
}

async function startProduction(dir: string, adminPassword: string, siteOrigin = publicOrigin) {
  const cli = join(repo, "node_modules", "next", "dist", "bin", "next");
  const child = spawn(process.execPath, [cli, "start", repo, "--hostname", "127.0.0.1", "--port", "0"], {
    cwd: dir,
    windowsHide: true,
    env: {
      ...process.env,
      NODE_ENV: "production",
      NEXT_TELEMETRY_DISABLED: "1",
      ADMIN_PASSWORD: adminPassword,
      GEO_VERIFY_SECRET: secret,
      TRUSTED_PROXY_SECRET: secret,
      TRUST_CDN_HEADERS: "true",
      ALLOW_UNAUTHENTICATED_ADMIN: "false",
      APP_BASE_URL: siteOrigin,
      NEXT_PUBLIC_APP_URL: "",
      IPWHOIS_API_KEY: ""
    }
  });
  let output = "";
  child.stdout.on("data", (chunk) => { output += String(chunk); });
  child.stderr.on("data", (chunk) => { output += String(chunk); });

  async function stop() {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
    child.kill();
    await exited;
  }

  for (let i = 0; i < 100; i += 1) {
    const port = output.match(/127\.0\.0\.1:(\d+)/)?.[1];
    if (port && /Ready in/.test(output)) {
      async function request(
        url: string,
        options: { method?: string; headers?: Record<string, string>; body?: unknown } = {}
      ) {
        const { method = "GET", headers = {}, body } = options;
        return fetch(`http://127.0.0.1:${port}${url}`, {
          method,
          headers: body === undefined ? headers : { ...headers, "content-type": "application/json" },
          body: body === undefined ? undefined : JSON.stringify(body),
          redirect: "manual",
          signal: AbortSignal.timeout(5000)
        });
      }
      return { request, stop };
    }
    if (child.exitCode !== null) break;
    await delay(100);
  }
  await stop();
  throw new Error("Production server failed to start\n" + output);
}

function getCookie(response: Response) {
  const header = response.headers.get("set-cookie");
  assert.ok(header);
  assert.match(header, /HttpOnly/i);
  return header.split(";")[0];
}

test("unconfigured production protects management and serves a same-origin fallback", async (t) => {
  const sandbox = await getSandbox(t);
  const { request, stop } = await startProduction(sandbox.dir, "", "");
  try {
    assert.equal((await request("/api/links")).status, 503);
    assert.equal((await request("/unavailable")).status, 200);
    const missing = await request("/r/missing");
    assert.equal(missing.status, 302);
    assert.equal(missing.headers.get("location"), "/unavailable?ref=missing");
  } finally {
    await stop();
  }
});

test("production login, link lifecycle, all three modes and archive-backed stats", async (t) => {
  const sandbox = await getSandbox(t);
  const { request, stop } = await startProduction(sandbox.dir, password);
  try {
    assert.equal((await request("/")).headers.get("location"), "/login");
    assert.equal((await request("/login")).status, 200);
    assert.equal((await request("/api/stats")).status, 401);
    const login = await request("/api/auth/login", { method: "POST", headers: ingress, body: { password } });
    assert.equal(login.status, 200);
    assert.match(login.headers.get("set-cookie") ?? "", /\bSecure\b/i);
    const auth = { cookie: getCookie(login) };
    const links = await request("/api/links", { headers: auth });
    assert.deepEqual((await links.json()).links, [], "expected the empty test database");
    const dashboard = await request("/", { headers: auth });
    assert.equal(dashboard.status, 200);
    assert.ok((await dashboard.text()).includes(publicOrigin));

    async function create(verificationMode: CampaignLink["verificationMode"], expiresAt: string | null = null) {
      const response = await request("/api/links", { method: "POST", headers: auth, body: {
        name: verificationMode, targetUrl: landing, allowedCountries: ["IN"], verificationMode, expiresAt
      } });
      assert.equal(response.status, 201);
      return ((await response.json()) as { link: CampaignLink }).link;
    }

    async function getStats() {
      const response = await request("/api/stats", { headers: auth });
      assert.equal(response.status, 200);
      return ((await response.json()) as { stats: LinkStats[] }).stats;
    }

    const [fast, smart, strict, expired] = await Promise.all([
      create("fast"), create("smart"), create("strict"), create("fast", "2000-01-01T00:00:00.000Z")
    ]);
    assert.equal(new Set([fast.slug, smart.slug, strict.slug, expired.slug]).size, 4);
    const fastResult = await request("/r/" + fast.slug, { headers: ingress });
    assert.equal(fastResult.status, 302);
    assert.equal(fastResult.headers.get("location"), landing);
    assert.equal(fastResult.headers.get("cache-control"), "no-store");

    const unmatched = await request("/r/" + fast.slug, { headers: { ...ingress, "x-geolink-country": "SG" } });
    assert.equal(unmatched.headers.get("location"), publicOrigin + "/unavailable?ref=" + fast.slug);

    const unknownNetwork = await request("/r/" + smart.slug, { headers: { ...ingress, "x-geolink-asn": "" } });
    assert.equal(unknownNetwork.status, 302);
    const initialStats = await getStats();
    assert.equal(initialStats.find((item) => item.link.id === smart.id)?.recentVisits[0]?.blockReason, "network_unavailable");

    for (const link of [smart, strict]) {
      const h5 = await request("/r/" + link.slug, { headers: ingress });
      assert.equal(h5.status, 200);
      const html = await h5.text();
      assert.equal(html.includes(landing), false);
      const config = html.match(/var cfg=(\{[^\r\n]+\});/);
      assert.ok(config);
      const { endpoint, mode, token } = JSON.parse(config[1]);
      assert.equal(mode, link.verificationMode);
      const result = await request(endpoint, { method: "POST", headers: { ...ingress, cookie: getCookie(h5) }, body: {
        token,
        signals: {
          timezone: "Asia/Kolkata",
          timezoneOffset: -330,
          languages: ["en-IN"],
          ...(mode === "strict" ? { gps: { lat: 28.6139, lng: 77.2090, accuracy: 30 } } : {})
        }
      } });
      assert.equal(result.status, 200);
      assert.deepEqual(await result.json(), { ok: true, redirectUrl: landing });
    }

    const disable = await request("/api/links/" + fast.id, { method: "PATCH", headers: auth, body: { status: "disabled" } });
    assert.equal(disable.status, 200);
    for (const link of [fast, expired]) {
      const result = await request("/r/" + link.slug, { headers: ingress });
      assert.equal(result.status, 302);
      assert.equal(result.headers.get("location"), publicOrigin + "/unavailable?ref=" + link.slug);
    }
    const stats = await getStats();
    assert.equal(stats.find((item) => item.link.id === fast.id)?.totalVisits, 2);
    assert.equal(stats.find((item) => item.link.id === strict.id)?.allowedVisits, 1);
    assert.equal((await request("/api/links/" + fast.id, { method: "DELETE", headers: auth })).status, 200);

    const quiet: CampaignLink = { ...strict, verificationMode: "fast" };
    const busy: CampaignLink = { ...smart, verificationMode: "fast" };
    const recent = new Date(Date.now() - 1000).toISOString();
    const old = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString();
    const visit = (link: CampaignLink, i: number, createdAt: string): VisitEvent => ({
      id: "visit-" + i, linkId: link.id, slug: link.slug, countryCode: "IN",
      decision: i === 0 ? "fallback" : "allowed", ipHash: "", userAgent: "", referer: "", createdAt
    });
    await sandbox.seed({
      links: [quiet, busy],
      visits: [visit(quiet, 0, old), visit(quiet, 1, recent), ...Array.from({ length: 9998 }, (_, i) => visit(busy, i + 2, recent))]
    });
    for (let i = 0; i < 2; i += 1) {
      assert.equal((await request("/r/" + busy.slug, { headers: ingress })).status, 302);
    }
    const retained = (await getStats()).find((item) => item.link.id === quiet.id);
    assert.ok(retained);
    assert.equal(retained.totalVisits, 2);
    assert.equal(retained.allowedVisits, 1);
    assert.equal(retained.fallbackVisits, 1);
    assert.equal(retained.visits24h, 1);
    assert.equal(retained.lastVisitAt, recent);
    assert.deepEqual(retained.countries, [{ countryCode: "IN", total: 2, allowed: 1, fallback: 1 }]);
    assert.deepEqual(retained.recentVisits, []);
    assert.equal((await request("/api/links/" + quiet.id, { method: "DELETE", headers: auth })).status, 200);
    const saved: DatabaseShape = JSON.parse(await readFile(sandbox.db, "utf8"));
    assert.equal(saved.archivedVisits?.[quiet.id], undefined);
    assert.ok(saved.visits.length <= 10000);

    const logout = await request("/api/auth/logout", { method: "POST", headers: { ...ingress, ...auth } });
    assert.equal(logout.status, 200);
    assert.match(logout.headers.get("set-cookie") ?? "", /Max-Age=0/i);
  } finally {
    await stop();
  }
});

test("login, Basic and Bearer share a password failure limit", async (t) => {
  const sandbox = await getSandbox(t);
  const { request, stop } = await startProduction(sandbox.dir, password);
  try {
    const login = await request("/api/auth/login", { method: "POST", headers: ingress, body: { password } });
    const auth = { cookie: getCookie(login) };
    const validBasic = "Basic " + Buffer.from("review:" + password).toString("base64");
    assert.equal((await request("/api/links", { headers: { ...ingress, authorization: validBasic } })).status, 200);

    for (const [authorization, repeat] of [
      ["Basic " + Buffer.from("review:wrong").toString("base64"), 4],
      ["Bearer wrong", 4]
    ] as const) {
      for (let i = 0; i < repeat; i += 1) {
        const response = await request("/api/links", { headers: { ...ingress, authorization } });
        assert.equal(response.status, 401);
      }
    }
    for (let i = 0; i < 2; i += 1) {
      const wrong = await request("/api/auth/login", { method: "POST", headers: ingress, body: { password: "wrong" } });
      assert.equal(wrong.status, 401);
    }
    const limitedLogin = await request("/api/auth/login", { method: "POST", headers: ingress, body: { password } });
    assert.equal(limitedLogin.status, 429);
    assert.match(limitedLogin.headers.get("retry-after") ?? "", /^\d+$/);
    const limitedApi = await request("/api/links", { headers: { ...ingress, authorization: "Bearer " + password } });
    assert.equal(limitedApi.status, 429);
    const existingSession = await request("/api/stats", { headers: { ...ingress, ...auth } });
    assert.equal(existingSession.status, 200);
  } finally {
    await stop();
  }
});

test("WhatsApp target links launch app on mobile and desktop while preserving non-WhatsApp redirects", async (t) => {
  const sandbox = await getSandbox(t);
  const { request, stop } = await startProduction(sandbox.dir, password);
  const waTarget = "https://chat.whatsapp.com/C5SO0aDN5zGK3QqifhvoEX";
  const iosUa =
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1";
  const androidChromeUa =
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36";
  const desktopUa =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

  try {
    const login = await request("/api/auth/login", { method: "POST", headers: ingress, body: { password } });
    assert.equal(login.status, 200);
    const auth = { cookie: getCookie(login) };

    const create = async (verificationMode: CampaignLink["verificationMode"]) => {
      const response = await request("/api/links", {
        method: "POST",
        headers: auth,
        body: { name: `wa-${verificationMode}`, targetUrl: waTarget, allowedCountries: ["IN"], verificationMode }
      });
      assert.equal(response.status, 201);
      return ((await response.json()) as { link: CampaignLink }).link;
    };

    const [waFast, waSmart] = await Promise.all([create("fast"), create("smart")]);

    // Fast mode: desktop launches whatsapp:// with browser fallback link
    const desktopFast = await request("/r/" + waFast.slug, {
      headers: { ...ingress, "user-agent": desktopUa }
    });
    assert.equal(desktopFast.status, 200);
    const desktopHtml = await desktopFast.text();
    assert.ok(desktopHtml.includes('href="whatsapp://chat?code=C5SO0aDN5zGK3QqifhvoEX"'));
    assert.ok(desktopHtml.includes(`href="${waTarget}"`));
    assert.ok(desktopHtml.includes("Continue in browser"));

    // Fast mode: blocked region still redirects to fallback without leaking invite code
    const blockedFast = await request("/r/" + waFast.slug, {
      headers: { ...ingress, "x-geolink-country": "SG", "user-agent": iosUa }
    });
    assert.equal(blockedFast.status, 302);
    assert.equal(blockedFast.headers.get("location"), publicOrigin + "/unavailable?ref=" + waFast.slug);

    // Fast mode: iOS gets lightweight WhatsApp deep-link launcher page
    const iosFast = await request("/r/" + waFast.slug, {
      headers: { ...ingress, "user-agent": iosUa }
    });
    assert.equal(iosFast.status, 200);
    const iosHtml = await iosFast.text();
    assert.ok(iosHtml.includes("whatsapp://chat?code=C5SO0aDN5zGK3QqifhvoEX"));
    assert.ok(iosHtml.includes(`href="${waTarget}"`));

    // Fast mode: Android Chrome gets intent:// launcher with browser fallback
    const androidFast = await request("/r/" + waFast.slug, {
      headers: { ...ingress, "user-agent": androidChromeUa }
    });
    assert.equal(androidFast.status, 200);
    const androidHtml = await androidFast.text();
    assert.ok(androidHtml.includes("intent://chat?code=C5SO0aDN5zGK3QqifhvoEX#Intent;scheme=whatsapp;"));

    // Smart mode: interstitial still hides targetUrl until resolved; mobile & desktop get appLaunch payload
    const smartH5 = await request("/r/" + waSmart.slug, {
      headers: { ...ingress, "user-agent": iosUa }
    });
    assert.equal(smartH5.status, 200);
    const smartHtml = await smartH5.text();
    assert.equal(smartHtml.includes("C5SO0aDN5zGK3QqifhvoEX"), false);
    const config = smartHtml.match(/var cfg=(\{[^\r\n]+\});/);
    assert.ok(config);
    const { endpoint, token } = JSON.parse(config[1]);

    const resolvedMobile = await request(endpoint, {
      method: "POST",
      headers: { ...ingress, "user-agent": iosUa, cookie: getCookie(smartH5) },
      body: {
        token,
        signals: { timezone: "Asia/Kolkata", timezoneOffset: -330, languages: ["en-IN"] }
      }
    });
    assert.equal(resolvedMobile.status, 200);
    const mobilePayload = (await resolvedMobile.json()) as {
      ok: boolean;
      redirectUrl: string;
      appLaunch?: { platform: string; schemeUrl: string; useAndroidIntent: boolean };
    };
    assert.equal(mobilePayload.ok, true);
    assert.equal(mobilePayload.redirectUrl, waTarget);
    assert.equal(mobilePayload.appLaunch?.platform, "ios");
    assert.equal(mobilePayload.appLaunch?.schemeUrl, "whatsapp://chat?code=C5SO0aDN5zGK3QqifhvoEX");
    assert.equal(mobilePayload.appLaunch?.useAndroidIntent, false);

    const resolvedDesktop = await request(endpoint, {
      method: "POST",
      headers: { ...ingress, "user-agent": desktopUa, cookie: getCookie(smartH5) },
      body: {
        token,
        signals: { timezone: "Asia/Kolkata", timezoneOffset: -330, languages: ["en-IN"] }
      }
    });
    assert.equal(resolvedDesktop.status, 200);
    const desktopPayload = (await resolvedDesktop.json()) as {
      ok: boolean;
      redirectUrl: string;
      appLaunch?: { platform: string; schemeUrl: string; useAndroidIntent: boolean };
    };
    assert.equal(desktopPayload.ok, true);
    assert.equal(desktopPayload.redirectUrl, waTarget);
    assert.equal(desktopPayload.appLaunch?.platform, "desktop");
    assert.equal(desktopPayload.appLaunch?.schemeUrl, "whatsapp://chat?code=C5SO0aDN5zGK3QqifhvoEX");
    assert.equal(desktopPayload.appLaunch?.useAndroidIntent, false);
  } finally {
    await stop();
  }
});
