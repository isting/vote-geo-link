function cleanBaseUrl(value: string) {
  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }

  const candidate = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;

  try {
    const url = new URL(candidate);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
      return null;
    }
    return url.origin;
  } catch {
    return null;
  }
}

export function getConfiguredSiteOrigin() {
  return (
    cleanBaseUrl(process.env.APP_BASE_URL ?? "") ??
    cleanBaseUrl(process.env.NEXT_PUBLIC_APP_URL ?? "")
  );
}

export function createSiteUrl(path: `/${string}`) {
  const origin = getConfiguredSiteOrigin();
  return origin ? `${origin}${path}` : path;
}
