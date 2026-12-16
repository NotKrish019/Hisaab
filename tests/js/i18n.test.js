import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { getLang, replyLang, say, setLang, t, toggleLang } from '../../public/js/i18n.js';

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

    assert.equal(toggleLang(), 'hn');
    assert.equal(t('youOwe'), 'Aapko dena hai');

    assert.equal(toggleLang(), 'en');
    assert.equal(t('navKhata'), 'Khata');
  });

  it('treats an unknown language as English and remembers the choice', () => {
    assert.equal(setLang('fr'), 'en');
    setLang('hn');
    assert.equal(globalThis.localStorage.getItem('hisaab:lang:v1'), 'hn');
  });

  it('replies in the chosen script, or the spoken language in English mode', () => {
    assert.equal(replyLang('hi'), 'hn');
    assert.equal(replyLang('en'), 'en');
    setLang('hi');
    assert.equal(replyLang('en'), 'hi');
    setLang('hn');
    assert.equal(replyLang('en'), 'hn');
    assert.equal(say('hi', 'a', 'b', 'c'), 'c');
    assert.equal(say('hn', 'a', 'b', 'c'), 'b');
    assert.equal(say('en', 'a', 'b', 'c'), 'a');
  });
});
