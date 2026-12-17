// Service worker: keeps declarativeNetRequest rules in sync with the block list.
import {
  STORAGE_KEY,
  MAX_SITES,
  cleanSites,
  getBlockedSites,
  normalizeDomain,
} from './shared.js';

// All rule mutations go through this promise chain so rapid clicks in the popup
// cannot interleave read/modify/write operations.
let queue = Promise.resolve();
let lastApplied = null;

function enqueue(task) {
  const run = queue.then(task, task);
  queue = run.catch(() => {});
  return run;
}

function buildRules(sites) {
  return sites.map((domain, index) => ({
    id: index + 1,
    priority: 1,
    action: {
      type: 'redirect',
      redirect: {
        extensionPath: `/blocked.html?site=${encodeURIComponent(domain)}`,
      },
    },
    condition: {
      // requestDomains matches the domain and all of its subdomains.
      requestDomains: [domain],
      resourceTypes: ['main_frame'],
    },
  }));
}

async function applyRules(sites) {
  const existing = await chrome.declarativeNetRequest.getDynamicRules();
  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: existing.map((rule) => rule.id),
    addRules: buildRules(sites),
  });
  lastApplied = JSON.stringify(sites);
}

async function syncFromStorage({ force = false } = {}) {
  const sites = await getBlockedSites();
  const signature = JSON.stringify(sites);
  if (!force && signature === lastApplied) return sites;
  await applyRules(sites);
  return sites;
}

function addSite(rawDomain) {
  return enqueue(async () => {
    const domain = normalizeDomain(rawDomain);
    if (!domain) return { ok: false, error: 'invalid' };

    const sites = await getBlockedSites();
    if (sites.includes(domain)) {
      return { ok: true, added: false, domain, sites };
    }
    if (sites.length >= MAX_SITES) {
      return { ok: false, error: 'limit', sites };
    }

    const next = [...sites, domain].sort();
    await chrome.storage.local.set({ [STORAGE_KEY]: next });
    await applyRules(next);
    return { ok: true, added: true, domain, sites: next };
  });
}

function removeSite(rawDomain) {
  return enqueue(async () => {
    const domain = normalizeDomain(rawDomain) ?? String(rawDomain ?? '').trim().toLowerCase();
    const sites = await getBlockedSites();
    const next = sites.filter((site) => site !== domain);
    if (next.length === sites.length) {
      return { ok: true, removed: false, domain, sites };
    }

    await chrome.storage.local.set({ [STORAGE_KEY]: next });
    await applyRules(next);
    return { ok: true, removed: true, domain, sites: next };
  });
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message !== 'object') return undefined;

  if (message.type === 'GET_SITES') {
    getBlockedSites()
      .then((sites) => sendResponse({ ok: true, sites }))
      .catch((error) => sendResponse({ ok: false, error: 'unknown', message: String(error) }));
    return true;
  }

  if (message.type === 'ADD_SITE') {
    addSite(message.domain)
      .then(sendResponse)
      .catch((error) => sendResponse({ ok: false, error: 'unknown', message: String(error) }));
    return true;
  }

  if (message.type === 'REMOVE_SITE') {
    removeSite(message.domain)
      .then(sendResponse)
      .catch((error) => sendResponse({ ok: false, error: 'unknown', message: String(error) }));
    return true;
  }

  return undefined;
});

chrome.runtime.onInstalled.addListener(() => {
  syncFromStorage({ force: true }).catch((error) => console.error('[Website Blocker] install sync failed', error));
});

chrome.runtime.onStartup.addListener(() => {
  syncFromStorage({ force: true }).catch((error) => console.error('[Website Blocker] startup sync failed', error));
});

// Keeps rules correct if the block list is ever changed outside the popup.
chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== 'local' || !changes[STORAGE_KEY]) return;
  const sites = cleanSites(changes[STORAGE_KEY].newValue);
  enqueue(async () => {
    if (JSON.stringify(sites) === lastApplied) return;
    await applyRules(sites);
  }).catch((error) => console.error('[Website Blocker] storage sync failed', error));
});

// Reconcile whenever the worker wakes up (cheap no-op when already in sync).
syncFromStorage().catch((error) => console.error('[Website Blocker] initial sync failed', error));
