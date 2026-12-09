/**
 * Resolve the page origin passed to Capo for origin trial validation.
 * Uses the URL input on the URL tab, or the `?url=` query param only when
 * actively viewing a shared `?gist=` permalink on the HTML tab.
 * @param {"URL" | "HTML"} selectedTab
 * @param {string | undefined} inputUrl
 * @param {string} locationHref
 * @returns {string | undefined}
 */
export function resolvePageOrigin(selectedTab, inputUrl, locationHref) {
  const currentParams = new URL(locationHref).searchParams;
  const candidateUrl =
    selectedTab === "URL" ? inputUrl : currentParams.has("gist") ? currentParams.get("url") || undefined : undefined;
  if (!candidateUrl) {
    return undefined;
  }
  try {
    const parsed = new URL(candidateUrl);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.origin;
    }
  } catch {
    // Ignore malformed candidate URL
  }
  return undefined;
}

/**
 * Compute the updated URL after running on the URL tab, or null when no
 * history update is needed.
 * @param {string} locationHref
 * @param {string} urlValue
 * @param {string | null} placeholder
 * @returns {URL | null}
 */
export function buildRunUrl(locationHref, urlValue, placeholder) {
  const nextUrl = new URL(locationHref);
  if (urlValue !== placeholder) {
    nextUrl.searchParams.delete("gist");
    nextUrl.searchParams.set("url", urlValue);
    return nextUrl;
  }
  if (nextUrl.searchParams.has("gist") || nextUrl.searchParams.has("url")) {
    nextUrl.searchParams.delete("gist");
    nextUrl.searchParams.delete("url");
    return nextUrl;
  }
  return null;
}

/**
 * Build the permalink URL for a newly created Gist.
 * @param {string} locationHref
 * @param {string} selectedTab
 * @param {string | undefined} urlValue
 * @param {string} gistId
 * @returns {URL}
 */
export function buildShareUrl(locationHref, selectedTab, urlValue, gistId) {
  const shareUrl = new URL(locationHref);
  if (selectedTab === "URL" && urlValue) {
    shareUrl.searchParams.set("url", urlValue);
  } else {
    shareUrl.searchParams.delete("url");
  }
  shareUrl.searchParams.set("gist", gistId);
  return shareUrl;
}
