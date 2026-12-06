import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { DEFAULT_API_BASE, apiUrl } from '../../public/js/config.js';

describe('api config', () => {
  const originalDocument = globalThis.document;

  afterEach(() => {
    globalThis.document = originalDocument;
  });

  it('uses same-origin paths by default and supports meta override', () => {
    assert.equal(DEFAULT_API_BASE, '');
    assert.equal(apiUrl('/api/status'), '/api/status');

    globalThis.document = {
      querySelector: (selector) =>
        selector === 'meta[name="hisaab-api-base"]' ? { content: 'https://me-hisaab-api.hf.space///' } : null,
    };
    assert.equal(apiUrl('/api/status'), 'https://me-hisaab-api.hf.space/api/status');
  });
});
