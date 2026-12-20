// Maintainer tool shared by VaultFetch and Hidamari. Never imported by a plugin.
import { deflateSync, inflateSync } from 'node:zlib';
import { setTimeout as delay } from 'node:timers/promises';
import { request } from 'playwright-core';

const site = 'https://community.obsidian.md';
const host = new URL(site).hostname;
const loginHint = 'Run npm run review:login on this computer.';
export class ReviewError extends Error {}
export function ensure(ok, message) {
  if (!ok) throw new ReviewError(message);
}

export const projects = new Map([
  ['vault-fetch', { repo: 'Yukinoshita52/obsidian-vault-fetch', files: ['manifest.json', 'main.js', 'styles.css'] }],
  ['yuki-workbench', { repo: 'Yukinoshita52/Hidamari', files: ['manifest.json', 'main.js'] }],
]);

function dashboard(id) {
  ensure(projects.has(id), 'Unknown community plugin.');
  return site + '/account/plugins/' + id;
}

async function credential() {
  const { Entry } = await import('@napi-rs/keyring');
  return new Entry('Obsidian Community release check', host);
}

// Only retain cookies that apply to the Community site, restricted to that HTTPS host.
// No passwords, local storage, GitHub credentials or browser profiles are exported.
export function scopedCookies(cookies) {
  return cookies.filter(c => [host, '.' + host, '.obsidian.md'].includes(c.domain) &&
    (c.expires === -1 || c.expires > Date.now() / 1000))
    .map(c => ({ ...c, secure: true, domain: host }));
}
async function client(cookies) {
  return request.newContext({ storageState: { cookies: scopedCookies(cookies), origins: [] } });
}
async function saveSession(api) {
  const cookies = scopedCookies((await api.storageState()).cookies);
  ensure(cookies.length, loginHint);
  const bytes = deflateSync(JSON.stringify(cookies));
  const key = await credential();
  key.setSecret(bytes);
  ensure(Buffer.from(key.getSecret() ?? []).equals(bytes), 'Could not verify the system keychain entry.');
}
export async function session() {
  const bytes = (await credential()).getSecret();
  ensure(bytes?.length, loginHint);
  return client(JSON.parse(inflateSync(Buffer.from(bytes)).toString('utf8')));
}
export async function logout() {
  (await credential()).deleteCredential();
  console.log('Removed the local Community session for both plugins.');
}

async function get(api, url) {
  // Do not forward a session on redirects, or replay a request that may have queued a scan.
  const res = await api.get(url, { headers: { Accept: 'text/html' }, timeout: 30000, maxRedirects: 0, maxRetries: 0 });
  try {
    const status = res.status();
    if ([301, 302, 303, 307, 308, 401, 403].includes(status)) throw new ReviewError(loginHint);
    ensure(status === 200, 'Community returned HTTP ' + status + '.');
    return await res.text();
  } finally { await res.dispose(); }
}

function visible(html) {
  return html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ').replace(/&nbsp;|\s+/g, ' ').trim();
}
export async function checkAccess(api, id) {
  const url = dashboard(id);
  const html = await get(api, url);
  const route = new URL(url).pathname + '/check-release';
  ensure([route, site + route].some(href => html.includes('href="' + href + '"')),
    'Cannot verify access to the official release check. ' + loginHint);
  return html;
}

export async function login(id) {
  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch({ channel: 'chrome', headless: false, chromiumSandbox: true });
  try {
    const ctx = await browser.newContext({ acceptDownloads: false, locale: 'en-US' });
    const page = await ctx.newPage();
    await page.goto(dashboard(id), { waitUntil: 'domcontentloaded' });
    console.log('Sign in to Obsidian Community in the temporary window. Leave the window open.');
    console.log('If sign-in does not return to the dashboard, visit this address in that window:', dashboard(id));
    const timeout = Date.now() + 15 * 60_000;
    while (Date.now() < timeout && browser.isConnected()) {
      await delay(2000);
      if (!ctx.pages().some(p => p.url().startsWith(site + '/') && !p.url().startsWith(site + '/auth/'))) continue;
      const cookies = scopedCookies(await ctx.cookies(dashboard(id)));
      if (!cookies.length) continue;
      // Verify a separate HTTP client can access the dashboard before saving anything.
      const api = await client(cookies);
      try {
        await checkAccess(api, id);
        await saveSession(api);
        console.log('Community session verified and saved in the system keychain.');
        return;
      } finally { await api.dispose(); }
    }
    throw new ReviewError('Login cancelled or timed out.');
  } finally { await browser.close(); }
}

export function receipt(html, version) {
  const body = visible(html);
  const match = /Your manifest points at version\s+(\d+\.\d+\.\d+)\.\s*(.*)/i.exec(body);
  ensure(match && match[1] === version, 'Unexpected Community response or version. Check the dashboard before retrying.');
  if (/^A scan has been queued\b/i.test(match[2])) return 'queued';
  if (/^A scan has already been run for this release\b/i.test(match[2])) return 'already scanned';
  throw new ReviewError('No confirmed scan receipt. Check the dashboard before retrying.');
}

export function currentVersion(html) {
  const version = /Current version\s+(\d+\.\d+\.\d+)(?![\w.-])/i.exec(visible(html))?.[1];
  ensure(version, 'Cannot read the current Community version.');
  return version;
}
export async function listing(id) {
  ensure(projects.has(id), 'Unknown plugin.');
  const api = await request.newContext();
  try { return currentVersion(await get(api, site + '/plugins/' + id)); }
  finally { await api.dispose(); }
}

export function reviewState(html, version) {
  const entries = visible(html).split(/Date\s*:/i).slice(1);
  const entry = entries.find(s => /Version\s*:\s*(\S+)/i.exec(s)?.[1] === version);
  if (!entry) return 'waiting';
  if (/\b(Error|Failed|Rejected)\b/i.test(entry)) return 'needs attention';
  if (/\bCompleted\b/i.test(entry)) return 'completed';
  return 'pending';
}

export async function trigger(api, id, version) {
  await checkAccess(api, id);
  const html = await get(api, dashboard(id) + '/check-release');
  return receipt(html, version);
}

export async function review(api, id, version) {
  const url = dashboard(id);
  console.log('Dashboard:', url);
  console.log('Community check:', await trigger(api, id, version), version);
  await saveSession(api);
  const deadline = Date.now() + 30 * 60_000;
  while (Date.now() < deadline) {
    const published = await listing(id);
    console.log('Community version:', published);
    if (published === version) return;
    const state = reviewState(await get(api, url), version);
    console.log('Review:', state);
    ensure(state !== 'needs attention', 'Check the review findings at ' + url);
    await delay(60_000);
  }
  throw new ReviewError('Still waiting for publication. Run npm run review:status later.');
}
