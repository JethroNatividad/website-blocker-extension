# Website Blocker

A simple Manifest V3 website blocker extension for Brave/Chrome. Blocked sites open a pixel-art Chisa from Wuthering Waves page instead.

## Install in Brave

1. Open `brave://extensions`
2. Enable **Developer mode**
3. Click **Load unpacked** and select this folder
4. Pin **Website Blocker** from the extensions menu

## Use

- Open a website, click the **Website Blocker** toolbar icon, then click **Block this site**
- Add sites manually by domain or URL (for example `reddit.com` or `https://www.youtube.com/`)
- Remove sites with **Unblock this site** or the **×** next to a site in the list
- Blocking a domain also covers its subdomains

## Permissions

- `storage` — keeps your block list in local storage
- `declarativeNetRequest` — redirects blocked page loads without reading your browsing
- `activeTab` — sees the current tab so it can block/unblock that site
- Host access to all sites — needed so the redirect rules work everywhere and the blocked page can be shown

Chisa art: user-provided `assets/image.png`. Pixelify Sans font is bundled under the SIL Open Font License (`assets/fonts/OFL.txt`).
# website-blocker-extension
