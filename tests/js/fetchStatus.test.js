import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

import { fetchStatus } from '../../public/js/api.js';

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

test('a server that cannot be reached is marked unreachable, so the app can wait instead of skipping sign-in', async () => {
  globalThis.fetch = async () => {
    throw new TypeError('network down');
  };
  const status = await fetchStatus(50);
  assert.equal(status.offline, true);
  assert.equal(status.unreachable, true);
});

test('a server that answers with an error is offline but not unreachable', async () => {
  globalThis.fetch = async () => ({ ok: false, json: async () => ({}) });
  const status = await fetchStatus(50);
  assert.equal(status.offline, true);
  assert.equal(status.unreachable, undefined);
});

test('a healthy server returns its own status', async () => {
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ aiEnabled: true, auth: null }) });
  assert.deepEqual(await fetchStatus(50), { aiEnabled: true, auth: null });
});
