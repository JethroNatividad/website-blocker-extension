// Blocked page: reads the blocked domain from the redirect URL and wires buttons.
import { normalizeDomain } from './shared.js';

const params = new URLSearchParams(window.location.search);
const site = normalizeDomain(params.get('site') ?? '');
const siteName = document.getElementById('siteName');

if (site) {
  siteName.textContent = site;
  document.title = `Blocked: ${site} — Website Blocker`;
} else {
  siteName.textContent = 'this site';
  document.title = 'Blocked — Website Blocker';
}

async function closeTab() {
  try {
    const tab = await chrome.tabs.getCurrent();
    if (tab && typeof tab.id === 'number') {
      await chrome.tabs.remove(tab.id);
      return;
    }
  } catch {
    // Fall through to window.close().
  }
  window.close();
}

document.getElementById('backBtn').addEventListener('click', () => {
  if (window.history.length > 1) window.history.back();
  else closeTab();
});

document.getElementById('closeBtn').addEventListener('click', closeTab);
