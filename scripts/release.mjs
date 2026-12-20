import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { checkAccess, ensure, listing, login, logout, projects, review, ReviewError, session } from './community.mjs';

const { id, version } = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url)));
const { repo, files } = projects.get(id) ?? {};
const mode = process.argv[2];
const run = (cmd, ...args) => execFileSync(cmd, args, {
  windowsHide: true, maxBuffer: 24 * 1024 ** 2, timeout: 90000,
  stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GH_PROMPT_DISABLED: '1', GIT_TERMINAL_PROMPT: '0' },
});
const git = (...args) => run('git', ...args).toString().trim();
const gh = (...args) => JSON.parse(run('gh', ...args).toString());
const api = path => gh('api', 'repos/' + repo + path);

function prepare() {
  const expected = ['https://github.com/' + repo, 'git@github.com:' + repo];
  const urls = [git('remote', 'get-url', 'origin'), git('remote', 'get-url', '--push', '--all', 'origin')];
  ensure(urls.every(url => expected.includes(url.replace(/\.git$/, ''))), 'Unexpected origin.');
  git('fetch', 'origin', '--prune', '--tags');
  const branch = api('').default_branch;
  const head = git('rev-parse', 'origin/' + branch);
  const manifest = JSON.parse(git('show', head + ':manifest.json'));
  ensure(manifest.version === version && manifest.id === id, 'Remote manifest differs from the requested release.');
  const ref = 'refs/tags/' + version;
  const exists = Boolean(git('ls-remote', '--refs', 'origin', ref));
  if (!exists) {
    ensure(mode === 'release', 'No published tag. Run npm run release only after merging and testing.');
    ensure(git('status', '--porcelain', '--untracked-files=no') === '' && git('rev-parse', 'HEAD') === head &&
      git('branch', '--show-current') === branch, 'Use a clean, tested checkout at the remote default branch tip.');
    ensure(JSON.parse(git('show', head + ':package.json')).version === version, 'Package version mismatch.');
    const lock = JSON.parse(git('show', head + ':package-lock.json'));
    ensure(lock.version === version && lock.packages[''].version === version, 'Lockfile version mismatch.');
    ensure(api('/commits/' + branch).sha === head, 'Remote branch advanced. Recheck the release.');
    console.log('Publishing', repo, version, head);
    // Push the verified commit without rewriting a tag or leaving a stale local tag on failure.
    git('push', 'origin', head + ':' + ref);
    git('fetch', 'origin', ref + ':' + ref);
  }
  const sha = git('rev-parse', ref + '^{commit}');
  git('merge-base', '--is-ancestor', sha, head);
  ensure(api('/commits/' + version).sha === sha, 'Remote tag mismatch.');
  const tagged = JSON.parse(git('show', sha + ':manifest.json'));
  ensure(tagged.id === id && tagged.version === version, 'Tagged manifest mismatch.');
  if (exists) console.log('Using existing tag', version, sha);
  return sha;
}

async function verifyRelease(sha) {
  const until = Date.now() + 20 * 60_000;
  while (true) {
    const runs = gh('run', 'list', '--repo', repo, '--workflow', 'release.yml', '--commit', sha,
      '--limit', '20', '--json', 'headBranch,status,conclusion,event');
    const workflow = runs.find(r => r.headBranch === version && r.event === 'push');
    if (workflow?.status === 'completed') {
      ensure(workflow.conclusion === 'success', 'Release workflow did not succeed.');
      break;
    }
    ensure(Date.now() < until, 'Release workflow timeout. Resume with npm run review.');
    console.log('Waiting for GitHub Actions:', version);
    await delay(12000);
  }
  const release = api('/releases/tags/' + version);
  ensure(release.tag_name === version && !release.draft && !release.prerelease, 'Missing stable release.');
  for (const name of files) {
    const found = release.assets.filter(a => a.name === name);
    ensure(found.length === 1 && found[0].state === 'uploaded', 'Missing asset: ' + name);
    const asset = found[0];
    const bytes = run('gh', 'api', 'repos/' + repo + '/releases/assets/' + asset.id, '-H', 'Accept: application/octet-stream');
    ensure(bytes.length && bytes.length === asset.size &&
      'sha256:' + createHash('sha256').update(bytes).digest('hex') === asset.digest, 'Asset mismatch: ' + name);
    if (name === 'manifest.json') {
      const data = JSON.parse(bytes);
      ensure(data.id === id && data.version === version, 'Release manifest mismatch.');
    }
  }
  console.log('Verified GitHub Release:', release.html_url);
}

async function main() {
  ensure(repo && /^\d+\.\d+\.\d+$/.test(version), 'Unknown plugin or unstable version.');
  ensure(!process.env.CI, 'Run this maintainer command locally. No login state belongs in CI.');
  if (mode === 'login') return login(id);
  if (mode === 'logout') return logout();
  if (mode === 'status') {
    const current = await listing(id);
    console.log(id, 'Community:', current, 'expected:', version);
    if (current !== version) process.exitCode = 2;
    return;
  }
  ensure(['release', 'review', 'verify'].includes(mode), 'Use a documented npm script.');
  if (mode === 'verify') return verifyRelease(prepare());
  const client = await session();
  try {
    await checkAccess(client, id);
    const sha = prepare();
    await verifyRelease(sha);
    await review(client, id, version);
  } finally { await client.dispose(); }
}

// Never log raw HTTP errors, authentication headers, or keychain values.
main().catch(error => {
  console.error(error instanceof ReviewError ? error.message :
    'Could not complete ' + mode + '. Check GitHub CLI access, network, system keychain and Chrome for login.');
  process.exitCode = 1;
});
