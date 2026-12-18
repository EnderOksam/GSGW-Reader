import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const html = readFileSync('build/index.html', 'utf8');
assert.match(html, /aria-label="Open announcements and notifications"/, 'Homepage must contain the combined notifications UI');
assert.equal(readFileSync('build/_headers', 'utf8'), readFileSync('static/_headers', 'utf8'), 'Cloudflare cache policy must be included in the upload');

const { version } = JSON.parse(readFileSync('build/_app/version.json', 'utf8'));
const renderedVersion = html.match(/<meta\b[^>]*name="app-version"[^>]*content="([^"]+)"/)?.[1];
assert.equal(renderedVersion, version, 'Homepage and JavaScript must come from the same build');
const commit = process.env.CF_PAGES_COMMIT_SHA || process.env.GITHUB_SHA;
if (commit) assert.equal(version, commit, 'Build must identify the commit being deployed');

for (const match of html.matchAll(/(?:href|src)="(?:\.\/|\/)(_app\/immutable\/[^"?#]+)"/g)) {
  assert(existsSync(resolve('build', match[1])), `Missing homepage asset: ${match[1]}`);
}
console.log(`Verified homepage, bundles, cache policy, and build identity: ${version}`);
