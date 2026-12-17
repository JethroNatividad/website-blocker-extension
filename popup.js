// Popup controller: current-tab blocking, block list management, manual add.
import {
  MAX_SITES,
  STORAGE_KEY,
  cleanSites,
  hostnameFromUrl,
  isHostBlocked,
  isProtectedUrl,
  normalizeDomain,
} from './shared.js';

const $ = (id) => document.getElementById(id);

const ui = {
  currentDomain: $('currentDomain'),
  currentStatus: $('currentStatus'),
  currentBtn: $('currentBtn'),
  currentHint: $('currentHint'),
  siteList: $('siteList'),
  emptyState: $('emptyState'),
  listCount: $('listCount'),
  addForm: $('addForm'),
  addInput: $('addInput'),
  addBtn: $('addBtn'),
  formMsg: $('formMsg'),
};

const state = {
  sites: [],
  tab: null,
  host: null,
  pageKind: 'loading', // loading | blockable | unavailable
  unavailableReason: null, // browser | webstore
  busy: false,
  flashDomain: null,
};

let flashTimer = null;

function send(message) {
  try {
    return chrome.runtime.sendMessage(message).catch((error) => ({
      ok: false,
      error: 'runtime',
      message: String(error),
    }));
  } catch (error) {
    return Promise.resolve({ ok: false, error: 'runtime', message: String(error) });
  }
}

function errorMessage(result) {
  if (result?.error === 'limit') return `Limit reached — ${MAX_SITES} sites max.`;
  if (result?.error === 'invalid') return 'Enter a site like reddit.com.';
  return 'Something went wrong. Try again.';
}

function setMessage(text, kind = 'info') {
  if (!text) {
    ui.formMsg.hidden = true;
    ui.formMsg.textContent = '';
    ui.formMsg.className = 'form-msg';
    return;
  }
  ui.formMsg.textContent = text;
  ui.formMsg.className = `form-msg${kind === 'error' ? ' is-error' : kind === 'ok' ? ' is-ok' : ''}`;
  ui.formMsg.hidden = false;
}

function inspectTab(tab) {
  const url = tab?.url || '';
  if (!url) return { host: null, reason: 'browser' };

  if (isProtectedUrl(url)) {
    let isWeb = false;
    try {
      const parsed = new URL(url);
      isWeb = parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
      isWeb = false;
    }
    return { host: null, reason: isWeb ? 'webstore' : 'browser' };
  }

  const host = hostnameFromUrl(url);
  return host ? { host, reason: null } : { host: null, reason: 'browser' };
}

/** Block-list entries that currently block host, most specific first. */
function blockingEntriesFor(host, sites) {
  return sites
    .filter((site) => host === site || host.endsWith(`.${site}`))
    .sort((a, b) => b.length - a.length);
}

function renderCurrent() {
  const blocked = state.host ? isHostBlocked(state.host, state.sites) : false;

  if (state.host) {
    ui.currentDomain.textContent = state.host;
    ui.currentDomain.title = state.host;
    ui.currentDomain.classList.remove('is-unavailable');
    ui.currentStatus.hidden = !blocked;
    ui.currentHint.hidden = true;
    ui.currentHint.textContent = '';
    ui.currentBtn.disabled = state.busy;
    ui.currentBtn.classList.toggle('is-unblock', blocked);
    if (state.busy) {
      ui.currentBtn.textContent = blocked ? 'Unblocking…' : 'Blocking…';
    } else {
      ui.currentBtn.textContent = blocked ? 'Unblock this site' : 'Block this site';
    }
    return;
  }

  const loading = state.pageKind === 'loading';
  ui.currentDomain.textContent = loading
    ? 'Checking…'
    : state.unavailableReason === 'webstore'
      ? 'Web Store page'
      : 'This page';
  ui.currentDomain.title = '';
  ui.currentDomain.classList.add('is-unavailable');
  ui.currentStatus.hidden = true;
  ui.currentBtn.classList.remove('is-unblock');
  ui.currentBtn.disabled = true;
  ui.currentBtn.textContent = loading ? 'Checking…' : "Can't block this page";
  ui.currentHint.hidden = loading;
  ui.currentHint.textContent =
    state.unavailableReason === 'webstore'
      ? "This page can't be blocked."
      : 'Open a website to block it.';
}

function scheduleFlashClear() {
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => {
    state.flashDomain = null;
    ui.siteList.querySelectorAll('.is-new').forEach((row) => row.classList.remove('is-new'));
  }, 1000);
}

function renderList() {
  const sites = state.sites;
  ui.listCount.textContent = String(sites.length);
  ui.listCount.setAttribute('aria-label', `${sites.length} blocked ${sites.length === 1 ? 'site' : 'sites'}`);
  ui.siteList.replaceChildren();

  if (sites.length === 0) {
    ui.siteList.hidden = true;
    ui.emptyState.hidden = false;
    return;
  }
  ui.siteList.hidden = false;
  ui.emptyState.hidden = true;

  for (const site of sites) {
    const row = document.createElement('li');
    row.className = 'site-row';
    row.dataset.domain = site;
    if (state.flashDomain === site) row.classList.add('is-new');

    const bullet = document.createElement('span');
    bullet.className = 'row-bullet';
    bullet.setAttribute('aria-hidden', 'true');

    const name = document.createElement('span');
    name.className = 'site-name';
    name.textContent = site;
    name.title = site;

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'remove-btn';
    remove.textContent = '×';
    remove.title = `Unblock ${site}`;
    remove.setAttribute('aria-label', `Unblock ${site}`);
    remove.disabled = state.busy;
    remove.addEventListener('click', () => onRemove(site));

    row.append(bullet, name, remove);
    ui.siteList.append(row);
  }

  if (state.flashDomain) {
    const newRow = ui.siteList.querySelector('.is-new');
    if (newRow) newRow.scrollIntoView({ block: 'nearest' });
    scheduleFlashClear();
  }
}

function render() {
  renderCurrent();
  renderList();
  ui.addBtn.disabled = state.busy;
  ui.addInput.disabled = state.busy;
}

function closePopup() {
  window.close();
}

async function reloadCurrentTab() {
  const tabId = state.tab?.id;
  if (tabId === undefined || tabId === null || tabId < 0) return;
  try {
    await chrome.tabs.reload(tabId);
  } catch {
    // The popup is about to close; a failed reload just leaves the tab as-is.
  }
}

async function onToggleCurrent() {
  if (state.busy || !state.host) return;
  const host = state.host;
  const blocked = isHostBlocked(host, state.sites);

  if (!blocked) {
    state.busy = true;
    setMessage('');
    render();

    const result = await send({ type: 'ADD_SITE', domain: host });
    if (!result?.ok) {
      state.busy = false;
      if (Array.isArray(result?.sites)) state.sites = cleanSites(result.sites);
      render();
      setMessage(errorMessage(result), 'error');
      return;
    }

    state.sites = cleanSites(result.sites);
    state.busy = false;
    render();
    // Reload so the page is blocked right away, then close.
    await reloadCurrentTab();
    closePopup();
    return;
  }

  // Remove the most specific entry that blocks this page.
  const target = blockingEntriesFor(host, state.sites)[0] ?? host;
  state.busy = true;
  setMessage('');
  render();

  const result = await send({ type: 'REMOVE_SITE', domain: target });
  state.busy = false;
  if (!result?.ok) {
    if (Array.isArray(result?.sites)) state.sites = cleanSites(result.sites);
    render();
    setMessage(errorMessage(result), 'error');
    return;
  }

  state.sites = cleanSites(result.sites);
  render();
  setMessage(
    result.removed ? `Unblocked ${result.domain}.` : `${target} was not in the list.`,
    result.removed ? 'ok' : 'info',
  );
}

async function onRemove(site) {
  if (state.busy) return;
  state.busy = true;
  setMessage('');
  render();

  const result = await send({ type: 'REMOVE_SITE', domain: site });
  state.busy = false;
  if (!result?.ok) {
    if (Array.isArray(result?.sites)) state.sites = cleanSites(result.sites);
    render();
    setMessage(errorMessage(result), 'error');
    return;
  }

  state.sites = cleanSites(result.sites);
  render();
  if (result.removed) setMessage(`Unblocked ${result.domain}.`, 'ok');
}

async function onAddSubmit(event) {
  event.preventDefault();
  if (state.busy) return;

  const domain = normalizeDomain(ui.addInput.value);
  ui.addInput.classList.remove('is-invalid');

  if (!domain) {
    ui.addInput.classList.add('is-invalid');
    setMessage("That doesn't look like a website. Try something like reddit.com.", 'error');
    ui.addInput.focus();
    return;
  }

  if (state.sites.includes(domain)) {
    setMessage(`${domain} is already blocked.`, 'info');
    state.flashDomain = domain;
    render();
    ui.addInput.select();
    return;
  }

  state.busy = true;
  setMessage('');
  render();

  const result = await send({ type: 'ADD_SITE', domain });
  if (!result?.ok) {
    state.busy = false;
    if (Array.isArray(result?.sites)) state.sites = cleanSites(result.sites);
    render();
    setMessage(errorMessage(result), 'error');
    return;
  }

  state.sites = cleanSites(result.sites);
  state.busy = false;
  state.flashDomain = result.domain ?? domain;
  ui.addInput.value = '';
  render();
  setMessage('');

  // If the manually added site is the one in this tab, block it now.
  if (state.host && isHostBlocked(state.host, [state.flashDomain])) {
    await reloadCurrentTab();
    closePopup();
  }
}

async function init() {
  let tab = null;
  try {
    [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  } catch {
    tab = null;
  }
  state.tab = tab ?? null;

  const info = inspectTab(state.tab);
  state.host = info.host;
  state.unavailableReason = info.reason;
  state.pageKind = info.host ? 'blockable' : 'unavailable';

  const result = await send({ type: 'GET_SITES' });
  state.sites = result?.ok ? cleanSites(result.sites) : [];
  render();
}

ui.currentBtn.addEventListener('click', onToggleCurrent);
ui.addForm.addEventListener('submit', onAddSubmit);
ui.addInput.addEventListener('input', () => {
  ui.addInput.classList.remove('is-invalid');
  if (ui.formMsg.classList.contains('is-error')) setMessage('');
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== 'local' || !changes[STORAGE_KEY] || state.busy) return;
  state.sites = cleanSites(changes[STORAGE_KEY].newValue);
  render();
});

init();
