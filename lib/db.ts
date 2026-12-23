import { createHash, randomBytes, randomUUID } from "crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "fs/promises";
import path from "path";
import {
  isVerificationMode,
  type BlockReason,
  type CampaignLink,
  type DatabaseShape,
  type LinkStats,
  type LinkStatus,
  type VerificationMode,
  type VisitDecision,
  type VisitEvent
} from "./types";

const DB_PATH = path.join(process.cwd(), "data", "db.json");
const MAX_VISITS = 10000;
const DAY_MS = 24 * 60 * 60 * 1000;

const DEMO_LINK: CampaignLink = {
  id: "demo-link",
  slug: "demo",
  name: "印度推广示例",
  targetUrl: "https://example.com/india-campaign",
  allowedCountries: ["IN"],
  verificationMode: "smart",
  status: "active",
  createdAt: new Date(0).toISOString(),
  expiresAt: null
};

function normalizeLink(raw: Partial<CampaignLink>): CampaignLink {
  return {
    id: String(raw.id ?? randomUUID()),
    slug: String(raw.slug ?? createSlug()),
    name: String(raw.name ?? "未命名推广"),
    targetUrl: String(raw.targetUrl ?? ""),
    allowedCountries: Array.isArray(raw.allowedCountries)
      ? raw.allowedCountries.map((c) => String(c).toUpperCase())
      : [],
    verificationMode: isVerificationMode(raw.verificationMode)
      ? raw.verificationMode
      : "fast",
    status: raw.status === "disabled" ? "disabled" : "active",
    createdAt: String(raw.createdAt ?? new Date().toISOString()),
    expiresAt: typeof raw.expiresAt === "string" ? raw.expiresAt : null
  };
}

const globalForDb = globalThis as typeof globalThis & {
  __geoLinkDbQueue?: Promise<unknown>;
};

function withWriteLock<T>(task: () => Promise<T>): Promise<T> {
  const previous = globalForDb.__geoLinkDbQueue ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(task);
  globalForDb.__geoLinkDbQueue = next.catch(() => undefined);
  return next;
}

async function renameWithRetry(from: string, to: string, attempts = 5) {
  for (let i = 0; i < attempts; i += 1) {
    try {
      await rename(from, to);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      const retryable = code === "EPERM" || code === "EBUSY" || code === "EACCES";
      if (!retryable || i === attempts - 1) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, 25 * (i + 1)));
    }
  }
}

async function writeDbAtomic(db: DatabaseShape) {
  await mkdir(path.dirname(DB_PATH), { recursive: true });
  const tempPath = `${DB_PATH}.${process.pid}.${randomUUID()}.tmp`;
  const payload = `${JSON.stringify(db)}\n`;

  try {
    await writeFile(tempPath, payload, "utf8");
    await renameWithRetry(tempPath, DB_PATH);
  } catch (error) {
    await unlink(tempPath).catch(() => undefined);
    throw error;
  }
}

async function readDbFile(): Promise<DatabaseShape> {
  const raw = await readFile(DB_PATH, "utf8");
  const parsed = JSON.parse(raw) as Partial<DatabaseShape>;
  return {
    links: Array.isArray(parsed.links) ? parsed.links.map(normalizeLink) : [],
    visits: Array.isArray(parsed.visits) ? parsed.visits : [],
    ...(parsed.archivedVisits ? { archivedVisits: parsed.archivedVisits } : {})
  };
}

async function readDbUnlocked(): Promise<DatabaseShape> {
  try {
    return await readDbFile();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      const initial: DatabaseShape = { links: [DEMO_LINK], visits: [] };
      await writeDbAtomic(initial);
      return initial;
    }
    throw error;
  }
}

async function readDb(): Promise<DatabaseShape> {
  // Wait for any in-flight write to finish so readers see a consistent snapshot.
  await (globalForDb.__geoLinkDbQueue ?? Promise.resolve());
  try {
    return await readDbFile();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return withWriteLock(() => readDbUnlocked());
    }
    throw error;
  }
}

function createSlug() {
  return randomBytes(4).toString("base64url");
}

export async function listLinks() {
  const db = await readDb();
  return db.links.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function getLinkBySlug(slug: string) {
  const db = await readDb();
  return db.links.find((link) => link.slug === slug) ?? null;
}

export async function createCampaignLink(input: {
  name: string;
  targetUrl: string;
  allowedCountries: string[];
  verificationMode?: VerificationMode;
  expiresAt?: string | null;
}) {
  return withWriteLock(async () => {
    const db = await readDbUnlocked();
    let slug = createSlug();

    while (db.links.some((link) => link.slug === slug)) {
      slug = createSlug();
    }

    const link: CampaignLink = {
      id: randomUUID(),
      slug,
      name: input.name.trim() || "未命名推广",
      targetUrl: input.targetUrl,
      allowedCountries: input.allowedCountries,
      verificationMode: input.verificationMode ?? "smart",
      status: "active",
      createdAt: new Date().toISOString(),
      expiresAt: input.expiresAt ?? null
    };

    db.links.push(link);
    await writeDbAtomic(db);
    return link;
  });
}

export async function updateCampaignLink(
  id: string,
  patch: {
    name?: string;
    targetUrl?: string;
    allowedCountries?: string[];
    verificationMode?: VerificationMode;
    status?: LinkStatus;
    expiresAt?: string | null;
  }
) {
  return withWriteLock(async () => {
    const db = await readDbUnlocked();
    const index = db.links.findIndex((link) => link.id === id);

    if (index === -1) {
      return null;
    }

    const current = db.links[index];
    const updated: CampaignLink = {
      ...current,
      name:
        patch.name !== undefined
          ? patch.name.trim() || "未命名推广"
          : current.name,
      targetUrl: patch.targetUrl ?? current.targetUrl,
      allowedCountries: patch.allowedCountries ?? current.allowedCountries,
      verificationMode: patch.verificationMode ?? current.verificationMode,
      status: patch.status ?? current.status,
      expiresAt: patch.expiresAt !== undefined ? patch.expiresAt : current.expiresAt
    };

    db.links[index] = updated;
    await writeDbAtomic(db);
    return updated;
  });
}

export async function deleteCampaignLink(id: string) {
  return withWriteLock(async () => {
    const db = await readDbUnlocked();
    const exists = db.links.some((link) => link.id === id);

    if (!exists) {
      return false;
    }

    db.links = db.links.filter((link) => link.id !== id);
    db.visits = db.visits.filter((visit) => visit.linkId !== id);
    if (db.archivedVisits) delete db.archivedVisits[id];
    await writeDbAtomic(db);
    return true;
  });
}

export async function hasRecentForeignVisit(
  deviceHash: string,
  allowedCountries: string[],
  windowMs = 30 * 60 * 1000
): Promise<string | null> {
  if (!deviceHash) return null;
  const db = await readDb();
  const cutoff = Date.now() - windowMs;

  for (let i = db.visits.length - 1; i >= 0; i -= 1) {
    const visit = db.visits[i];
    if (new Date(visit.createdAt).getTime() < cutoff) {
      break;
    }
    if (
      visit.deviceHash === deviceHash &&
      visit.countryCode !== "ZZ" &&
      !allowedCountries.includes(visit.countryCode)
    ) {
      return visit.countryCode;
    }
  }

  return null;
}

export async function recordVisit(input: {
  link: CampaignLink;
  countryCode: string;
  decision: VisitDecision;
  ip: string;
  userAgent: string;
  referer: string;
  verificationMode?: VerificationMode;
  blockReason?: BlockReason | null;
  timezone?: string;
  isp?: string;
  deviceHash?: string;
}) {
  return withWriteLock(async () => {
    const db = await readDbUnlocked();
    if (!db.links.some((link) => link.id === input.link.id)) return null;
    const now = Date.now();
    const visit: VisitEvent = {
      id: randomUUID(),
      linkId: input.link.id,
      slug: input.link.slug,
      countryCode: input.countryCode,
      decision: input.decision,
      ipHash: createHash("sha256").update(input.ip).digest("hex").slice(0, 20),
      userAgent: input.userAgent.slice(0, 300),
      referer: input.referer.slice(0, 300),
      createdAt: new Date(now).toISOString(),
      verificationMode: input.verificationMode ?? input.link.verificationMode,
      blockReason: input.blockReason ?? null,
      ...(input.timezone ? { timezone: input.timezone.slice(0, 80) } : {}),
      ...(input.isp ? { isp: input.isp.slice(0, 120) } : {}),
      ...(input.deviceHash ? { deviceHash: input.deviceHash.slice(0, 32) } : {})
    };

    db.visits.push(visit);
    if (db.visits.length > MAX_VISITS) {
      const evicted = db.visits.splice(0, db.visits.length - MAX_VISITS);
      archiveVisits(db, evicted, now - DAY_MS);
    }

    await writeDbAtomic(db);
    return visit;
  });
}

function archiveVisits(db: DatabaseShape, visits: VisitEvent[], cutoff: number) {
  const archive = db.archivedVisits ??= {};
  for (const entry of Object.values(archive)) {
    entry.recentTimestamps = entry.recentTimestamps.filter((time) => time >= cutoff);
  }

  for (const visit of visits) {
    const entry = archive[visit.linkId] ??= {
      allowedVisits: 0,
      fallbackVisits: 0,
      lastVisitAt: visit.createdAt,
      countries: [],
      recentTimestamps: []
    };

    if (visit.decision === "allowed") entry.allowedVisits += 1;
    else entry.fallbackVisits += 1;
    if (visit.createdAt > entry.lastVisitAt) entry.lastVisitAt = visit.createdAt;
    const time = Date.parse(visit.createdAt);
    if (time >= cutoff) entry.recentTimestamps.push(time);

    let country = entry.countries.find(({ countryCode }) => countryCode === visit.countryCode);
    if (!country) {
      country = { countryCode: visit.countryCode, total: 0, allowed: 0, fallback: 0 };
      entry.countries.push(country);
    }
    country.total += 1;
    country[visit.decision] += 1;
  }
}

export async function getStats(): Promise<LinkStats[]> {
  const db = await readDb();
  const cutoff24h = Date.now() - DAY_MS;
  const visitsByLinkId = new Map<string, VisitEvent[]>();

  for (const visit of db.visits) {
    const list = visitsByLinkId.get(visit.linkId);
    if (list) {
      list.push(visit);
    } else {
      visitsByLinkId.set(visit.linkId, [visit]);
    }
  }

  return db.links
    .map((link) => {
      const visits = visitsByLinkId.get(link.id) ?? [];
      const archive = db.archivedVisits?.[link.id];
      const countryMap = new Map(
        archive?.countries.map((counts) => [counts.countryCode, { ...counts }])
      );

      let allowedVisits = archive?.allowedVisits ?? 0;
      let fallbackVisits = archive?.fallbackVisits ?? 0;
      let visits24h = archive?.recentTimestamps.filter((time) => time >= cutoff24h).length ?? 0;

      for (const visit of visits) {
        if (visit.decision === "allowed") {
          allowedVisits += 1;
        } else {
          fallbackVisits += 1;
        }

        if (new Date(visit.createdAt).getTime() >= cutoff24h) {
          visits24h += 1;
        }

        const current = countryMap.get(visit.countryCode) ?? {
          countryCode: visit.countryCode,
          total: 0,
          allowed: 0,
          fallback: 0
        };

        current.total += 1;
        current[visit.decision] += 1;
        countryMap.set(visit.countryCode, current);
      }

      const sortedVisits = visits
        .slice()
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      const recentVisitAt = sortedVisits[0]?.createdAt ?? "";
      const archivedVisitAt = archive?.lastVisitAt ?? "";
      const lastVisitAt = recentVisitAt > archivedVisitAt ? recentVisitAt : archivedVisitAt;

      return {
        link,
        totalVisits: allowedVisits + fallbackVisits,
        allowedVisits,
        fallbackVisits,
        visits24h,
        lastVisitAt: lastVisitAt || null,
        countries: Array.from(countryMap.values())
          .sort((a, b) => b.total - a.total),
        recentVisits: sortedVisits.slice(0, 20)
      };
    })
    .sort((a, b) => b.link.createdAt.localeCompare(a.link.createdAt));
}
