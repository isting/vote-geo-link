export type LinkStatus = "active" | "disabled";

export type VerificationMode = "fast" | "smart" | "strict";

export type VisitDecision = "allowed" | "fallback";

export type BlockReason =
  | "country_blocked"
  | "network_unavailable"
  | "datacenter_vpn"
  | "timezone_mismatch"
  | "language_mismatch"
  | "automation_detected"
  | "impossible_travel"
  | "gps_denied"
  | "gps_invalid"
  | "gps_mismatch"
  | "invalid_token";

export type CampaignLink = {
  id: string;
  slug: string;
  name: string;
  targetUrl: string;
  allowedCountries: string[];
  verificationMode: VerificationMode;
  status: LinkStatus;
  createdAt: string;
  expiresAt: string | null;
};

export type VisitEvent = {
  id: string;
  linkId: string;
  slug: string;
  countryCode: string;
  decision: VisitDecision;
  ipHash: string;
  userAgent: string;
  referer: string;
  createdAt: string;
  verificationMode?: VerificationMode;
  blockReason?: BlockReason | null;
  timezone?: string;
  isp?: string;
  deviceHash?: string;
};

export type DatabaseShape = {
  links: CampaignLink[];
  visits: VisitEvent[];
  archivedVisits?: Record<string, {
    allowedVisits: number;
    fallbackVisits: number;
    lastVisitAt: string;
    countries: LinkStats["countries"];
    recentTimestamps: number[];
  }>;
};

export type LinkStats = {
  link: CampaignLink;
  totalVisits: number;
  allowedVisits: number;
  fallbackVisits: number;
  visits24h: number;
  lastVisitAt: string | null;
  countries: Array<{
    countryCode: string;
    total: number;
    allowed: number;
    fallback: number;
  }>;
  recentVisits: VisitEvent[];
};

export function isVerificationMode(value: unknown): value is VerificationMode {
  return value === "fast" || value === "smart" || value === "strict";
}
