// Shared helpers used by the service worker, popup and blocked page.

export const STORAGE_KEY = 'blockedSites';
export const MAX_SITES = 1000;

const LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const TLD_RE = /^(?:[a-z]{2,63}|xn--[a-z0-9-]{2,59})$/;
const IPV4_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;

/**
 * Turn user input ("https://www.Reddit.com/r/all", "reddit.com", ...) into a
 * bare, lowercase, www-less hostname. Returns null when it is not a website.
 */
export function normalizeDomain(input) {
  let raw = String(input ?? '').trim().toLowerCase();
  if (!raw || raw.length > 2048) return null;

  raw = raw.replace(/^[a-z][a-z0-9+.-]*:\/\//, (match) => {
    // Keep only http(s) schemes; reject everything else (javascript:, file:, ...).
    return match === 'http://' || match === 'https://' ? match : '\u0000';
  });
  if (raw.startsWith('\u0000')) return null;

  const hasScheme = raw.startsWith('http://') || raw.startsWith('https://');
  // Without a scheme, "@" or a path-like prefix would confuse the URL parser.
  if (!hasScheme && /[@\s]/.test(raw)) return null;

  let url;
  try {
    url = new URL(hasScheme ? raw : `https://${raw}`);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.username || url.password) return null;

  let host = url.hostname.replace(/\.$/, '');
  if (host.startsWith('www.')) host = host.slice(4);
  if (!host || host.length > 253) return null;

  // Domain names only: no raw IP addresses, no bracketed IPv6.
  if (IPV4_RE.test(host) || host.includes(':') || host.includes('[')) return null;

  const labels = host.split('.');
  if (labels.length < 2) return null;
  if (!labels.every((label) => LABEL_RE.test(label))) return null;
  if (!TLD_RE.test(labels[labels.length - 1])) return null;

  return host;
}

/** Return the normalized hostname for an http(s) URL, or null. */
export function hostnameFromUrl(rawUrl) {
  try {
    const url = new URL(rawUrl);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return normalizeDomain(url.hostname);
  } catch {
    return null;
  }
}

/** True when host is a blocked domain or a subdomain of one. */
export function isHostBlocked(host, sites) {
  const normalized = normalizeDomain(host);
  if (!normalized) return false;
  return sites.some((site) => normalized === site || normalized.endsWith(`.${site}`));
}

/** Normalize, de-duplicate and sort a stored list of domains. */
export function cleanSites(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  for (const item of value) {
    const domain = normalizeDomain(item);
    if (domain) seen.add(domain);
  }
  return [...seen].sort();
}

/** Chrome page / popup surfaces that extensions are not allowed to touch. */
export function isProtectedUrl(rawUrl) {
  try {
    const url = new URL(rawUrl);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return true;
    if (url.hostname === 'chromewebstore.google.com') return true;
    if (url.hostname === 'chrome.google.com' && url.pathname.startsWith('/webstore')) return true;
    return false;
  } catch {
    return true;
  }
}

export async function getBlockedSites() {
  try {
    const stored = await chrome.storage.local.get(STORAGE_KEY);
    return cleanSites(stored[STORAGE_KEY]);
  } catch {
    return [];
  }
}
