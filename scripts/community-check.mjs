import { test } from 'node:test';
import assert from 'node:assert/strict';
import { trigger, receipt, currentVersion, reviewState, scopedCookies, checkAccess } from './community.mjs';

const id = 'vault-fetch';
const version = '0.2.1';
const root = 'https://community.obsidian.md/account/plugins/' + id;
const button = '<a href="/account/plugins/vault-fetch/check-release">Check for new releases</a>';
const queued = 'Your manifest points at version 0.2.1. A scan has been queued.';
const completed = 'Your manifest points at version 0.2.1. A scan has already been run for this release and results are available on your dashboard.';
function mock(...responses) {
  const urls = [];
  return { urls, async get(url, options) {
    urls.push(url);
    assert.equal(options.maxRedirects, 0);
    assert.equal(options.maxRetries, 0);
    const [status, html] = responses.shift();
    return { status: () => status, text: async () => html, dispose: async () => {} };
  }};
}

test('queue confirmation requires matching version and visible receipt', async () => {
  const api = mock([200, button], [200, queued]);
  assert.equal(await trigger(api, id, version), 'queued');
  assert.deepEqual(api.urls, [root, root + '/check-release']);
  assert.equal(receipt(completed, version), 'already scanned');
  assert.throws(() => receipt(queued, '0.2.2'));
  assert.throws(() => receipt('<script>' + queued + '</script>Sign in', version));
  assert.throws(() => receipt('Your manifest points at version 0.2.1. Please retry.', version));
});
test('does not submit after a login redirect or missing official link', async () => {
  for (const response of [[307, ''], [200, 'Sign in'], [200, '<a href="https://other.example/check-release">']]) {
    const api = mock(response);
    await assert.rejects(trigger(api, id, version));
    assert.deepEqual(api.urls, [root]);
  }
  await assert.rejects(checkAccess(mock(), '../other'));
});
test('does not replay a failed request or log a response body', async () => {
  for (const status of [307, 401, 403, 429, 500]) {
    const api = mock([200, button], [status, 'sensitive test body']);
    await assert.rejects(trigger(api, id, version), e => !e.message.includes('sensitive'));
    assert.equal(api.urls.length, 2);
  }
});
test('status is based on current version, not release history', () => {
  assert.equal(currentVersion('Current version</div><div>0.2.1</div> 0.1.2'), version);
  assert.throws(() => currentVersion('Releases 0.2.1'));
  const old = 'Date: Nov 16 Version: 0.1.2 Error';
  assert.equal(reviewState(old, version), 'waiting');
  const current = 'Date: Dec 20 Version: 0.2.1 Commit: abc ';
  assert.equal(reviewState(current + 'Pending ' + old, version), 'pending');
  assert.equal(reviewState(current + 'Completed ' + old, version), 'completed');
  assert.equal(reviewState(current + 'Completed Error ' + old, version), 'needs attention');
});
test('only live Community cookies, restricted to HTTPS and the exact host', () => {
  const samples = ['community.obsidian.md', '.obsidian.md', 'github.com', 'other.obsidian.md']
    .map(domain => ({ domain, expires: -1 }));
  samples.push({ domain: 'community.obsidian.md', expires: 1 });
  assert.deepEqual(scopedCookies(samples), Array(2).fill({ domain: 'community.obsidian.md', expires: -1, secure: true }));
});
