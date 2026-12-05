import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { getLang, setLang, t, toggleLang } from '../../public/js/i18n.js';

describe('i18n UI toggle', () => {
  beforeEach(() => {
    const items = new Map();
    globalThis.localStorage = {
      getItem: (key) => (items.has(key) ? items.get(key) : null),
      setItem: (key, value) => items.set(key, String(value)),
    };
    setLang('en');
  });

  it('defaults to English and toggles cleanly to Hindi', () => {
    assert.equal(getLang(), 'en');
    assert.equal(t('navKhata'), 'Khata');
    assert.equal(t('editBill'), 'Edit bill');

    assert.equal(toggleLang(), 'hi');
    assert.equal(getLang(), 'hi');
    assert.equal(t('navKhata'), 'खाता');
    assert.equal(t('editBill'), 'बिल सुधारें');

    assert.equal(toggleLang(), 'en');
    assert.equal(t('navKhata'), 'Khata');
  });
});
