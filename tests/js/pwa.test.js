import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const PUBLIC_DIR = path.resolve('public');

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : [full];
  });
}

describe('service worker shell cache', () => {
  it('lists every public html, css, js, and svg asset', () => {
    const sw = fs.readFileSync(path.join(PUBLIC_DIR, 'sw.js'), 'utf8');
    const assets = walk(PUBLIC_DIR)
      .map((file) => `/${path.relative(PUBLIC_DIR, file).replaceAll('\\', '/')}`)
      .filter((url) => url !== '/sw.js' && /\.(html|css|js|svg|webmanifest)$/.test(url));

    const missing = assets.filter((url) => !sw.includes(`'${url}'`));
    assert.deepEqual(missing, []);
  });
});
