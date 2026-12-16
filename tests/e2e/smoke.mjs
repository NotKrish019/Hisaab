/* global document, getComputedStyle -- used inside page.evaluate(), which runs in the browser */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { chromium } from 'playwright';

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
    server.on('error', reject);
  });
}

function pythonExe() {
  const win = path.resolve('.venv/Scripts/python.exe');
  if (fs.existsSync(win)) return win;
  const nix = path.resolve('.venv/bin/python');
  if (fs.existsSync(nix)) return nix;
  return 'python';
}

async function waitForServer(url, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${url}/healthz`);
      if (res.ok) return;
    } catch {
      /* server still starting */
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function launchBrowser() {
  let lastError;
  for (const options of [{ headless: true }, { headless: true, channel: 'chrome' }, { headless: true, channel: 'msedge' }]) {
    try {
      return await chromium.launch(options);
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error(`Could not launch Chromium, Chrome, or Edge: ${lastError?.message ?? 'unknown error'}`);
}

async function assertNoAxeViolations(page, screenName) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'])
    .analyze();
  assert.deepEqual(
    results.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.map((n) => n.target) })),
    [],
    `Accessibility violations on ${screenName}`,
  );
}

async function main() {
  const port = await freePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const server = spawn(
    pythonExe(),
    [
      '-c',
      `import uvicorn; from app.main import create_app; from app.settings import Settings; uvicorn.run(create_app(None, Settings()), host="127.0.0.1", port=${port}, log_level="warning")`,
    ],
    { stdio: 'inherit' },
  );

  let browser;
  try {
    await waitForServer(baseUrl);
    browser = await launchBrowser();
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    // 1. Empty home screen
    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await page.locator('h1', { hasText: 'Namaste' }).waitFor();
    await assertNoAxeViolations(page, 'Home (empty)');

    // 2. Load sample shop
    await page.getByRole('button', { name: 'Try a sample shop' }).click();
    await page.locator('h1', { hasText: 'Who you owe' }).waitFor();
    await assertNoAxeViolations(page, 'Home (sample shop)');

    // 3. Voice/text command: add a new trader + confirm card
    await page.locator('#voice-input').fill('Priye Darshan ke naam se Trader add karo.');
    await page.getByRole('button', { name: 'Send' }).click();
    await page.getByRole('form', { name: 'Confirm new supplier' }).waitFor();
    assert.equal(await page.getByLabel('Supplier name').inputValue(), 'Priye Darshan');
    await assertNoAxeViolations(page, 'Voice add supplier card');
    await page.getByRole('button', { name: /Supplier jodo|Add supplier/ }).click();
    await page.getByText(/Priye Darshan/).first().waitFor();
    // The follow-up opens a payment card for the new supplier; cancelling saves nothing.
    await page.getByRole('button', { name: /Payment likho|Record a payment/ }).click();
    const followUp = page.getByRole('form', { name: 'Confirm payment' });
    await followUp.waitFor();
    await followUp.getByRole('button', { name: 'Cancel' }).click();
    await followUp.waitFor({ state: 'detached' });

    // 4. Voice/text command: record payment card
    await page.locator('#voice-input').fill('Glamour ko 10,000 UPI se diye');
    await page.getByRole('button', { name: 'Send' }).click();
    await page.getByRole('form', { name: 'Confirm payment' }).waitFor();
    await assertNoAxeViolations(page, 'Voice payment card');
    await page.getByRole('button', { name: 'Save payment' }).click();
    await page.locator('.bubble.is-saved', { hasText: 'Saved.' }).waitFor();
    await page.locator('.bubble.is-saved .share-row a').waitFor();
    await assertNoAxeViolations(page, 'Voice payment saved');

    // 5. Audit page
    await page.goto(`${baseUrl}/#/audit`, { waitUntil: 'networkidle' });
    await page.locator('h1', { hasText: 'Where money may be leaking' }).waitFor();
    await assertNoAxeViolations(page, 'Audit');

    // 6. Supplier page + expandable bill table
    await page.goto(`${baseUrl}/#/supplier/radha%20raman%20traders`, { waitUntil: 'networkidle' });
    await page.locator('h1', { hasText: 'Radha Raman Traders' }).waitFor();
    await page.locator('.ledger-entry summary').first().click();
    await assertNoAxeViolations(page, 'Supplier detail');

    // 7. Pay page + cash payment receipt
    await page.goto(`${baseUrl}/#/pay`, { waitUntil: 'networkidle' });
    await page.locator('h1', { hasText: 'Pay a supplier' }).waitFor();
    await assertNoAxeViolations(page, 'Pay form');
    await page.getByLabel('Amount (₹)').fill('500');
    await page.locator('label.mode-card', { hasText: 'Cash' }).click();
    await page.locator('.pay-submit').click();
    await page.locator('h1', { hasText: 'Payment saved' }).waitFor();
    await assertNoAxeViolations(page, 'Payment receipt');

    // 7b. UPI payment: needs a UPI ID, then waits for the shopkeeper to confirm it went through
    await page.goto(`${baseUrl}/#/pay`, { waitUntil: 'networkidle' });
    await page.reload({ waitUntil: 'networkidle' });
    await page.getByLabel('Amount (₹)').fill('300');
    await page.locator('label.mode-card', { hasText: 'UPI' }).click();
    await page.locator('.pay-submit').click();
    await page.locator('.error-list p', { hasText: 'Enter the supplier' }).waitFor();
    await page.getByLabel('Supplier’s UPI ID').fill('trader@okaxis');
    await assertNoAxeViolations(page, 'Pay form (UPI)');
    await page.locator('.pay-submit').click();
    await page.locator('.pending-upi').waitFor();
    await assertNoAxeViolations(page, 'UPI pending panel');
    await page.getByRole('button', { name: 'It failed / cancel' }).click();
    await page.locator('.pending-upi').waitFor({ state: 'detached' });

    // 8. Add bill form (validation + save)
    await page.goto(`${baseUrl}/#/add`, { waitUntil: 'networkidle' });
    await page.locator('h1', { hasText: 'Add a bill' }).waitFor();
    await page.getByRole('button', { name: 'Save bill' }).click();
    await page.locator('.error-list').waitFor();
    await assertNoAxeViolations(page, 'Add bill validation');
    await page.getByLabel('Supplier name').fill('Test Trader');
    await page.getByLabel('Bill total (₹)').fill('1200');
    await page.getByRole('button', { name: 'Save bill' }).click();
    await page.locator('h1', { hasText: 'Test Trader' }).waitFor();

    // 9. Edit saved bill flow
    await page.locator('.ledger-entry summary').first().click();
    await page.getByRole('link', { name: 'Edit bill' }).click();
    await page.getByLabel('Bill number').fill('TT-42');
    await page.getByLabel('Bill total (₹)').fill('1250');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await page.locator('h1', { hasText: 'Test Trader' }).waitFor();
    await page.getByText('Bill TT-42').waitFor();

    // 10. Language picker: Hindi, then Hinglish, then back to English (with Axe audits)
    const chooseLanguage = async (htmlLang) => {
      await page.locator('#lang-button').click();
      await page.locator(`#lang-dialog .lang-option[lang="${htmlLang}"]`).click();
    };
    await chooseLanguage('hi');
    assert.equal(await page.locator('html').getAttribute('lang'), 'hi');
    await page.locator('.tab-bar a[data-route="home"]').getByText('खाता').waitFor();
    await page.locator('#view').getByText(/भुगतान/).first().waitFor();
    await assertNoAxeViolations(page, 'Supplier detail (Hindi UI)');
    await chooseLanguage('hi-Latn');
    assert.equal(await page.locator('html').getAttribute('lang'), 'hi-Latn');
    await page.locator('.tab-bar a[data-route="add"]').getByText('Bill scan').waitFor();
    await assertNoAxeViolations(page, 'Supplier detail (Hinglish UI)');
    await chooseLanguage('en');
    assert.equal(await page.locator('html').getAttribute('lang'), 'en');

    // 11. Account page
    await page.goto(`${baseUrl}/#/account`, { waitUntil: 'networkidle' });
    await page.locator('h1', { hasText: 'Settings' }).waitFor();
    await assertNoAxeViolations(page, 'Settings');
    await page.getByRole('button', { name: 'Dark', exact: true }).click();
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
    await assertNoAxeViolations(page, 'Settings (dark)');
    await page.locator('#lamp').click();
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'light');

    // 12. Static policy & login routes
    for (const route of ['/privacy.html', '/delete-account.html', '/login']) {
      await page.goto(`${baseUrl}${route}`, { waitUntil: 'networkidle' });
      await assertNoAxeViolations(page, route);
    }

    // 12b. The sign-in screen itself (the app only shows it when Firebase is configured, so render it directly)
    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await page.evaluate(async () => {
      const { renderLogin } = await import('/js/views/login.js');
      document.body.classList.add('signed-out');
      const view = document.getElementById('view');
      view.replaceChildren();
      renderLogin(view);
    });
    assert.equal(await page.locator('.login-points li').count(), 3);
    assert.ok(await page.getByRole('link', { name: 'Privacy policy' }).isVisible());
    await assertNoAxeViolations(page, 'Sign-in screen');

    // 12c. Scanning: with the server's AI "on" (mocked), a chosen photo fills in the bill form
    const scannedBill = {
      supplierName: 'Scan Test Traders', supplierGstin: '', supplierPhone: '', supplierUpi: '', billNumber: 'ST-1',
      billDate: '2026-11-29', items: [{ name: 'Soap', qty: 2, unit: '', rate: 50, amount: 100 }], subtotal: 100,
      discount: 0, tax: 0, roundOff: 0, total: 100, taxIncluded: false, confidence: 'high', notes: '',
    };
    await page.route('**/api/status', (route) => route.fulfill({ json: { aiEnabled: true, voiceEnabled: false, ttsEnabled: false, auth: null } }));
    await page.route('**/api/bills/extract', (route) => route.fulfill({ json: { bill: scannedBill } }));
    await page.goto(`${baseUrl}/#/add`, { waitUntil: 'networkidle' });
    await page.reload({ waitUntil: 'networkidle' });
    const photo = await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 120;
      canvas.height = 80;
      const context = canvas.getContext('2d');
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, 120, 80);
      return canvas.toDataURL('image/png').split(',')[1];
    });
    await page.locator('#bill-photo').setInputFiles({ name: 'bill.png', mimeType: 'image/png', buffer: Buffer.from(photo, 'base64') });
    await page.waitForFunction(() => document.querySelector('input[list]')?.value === 'Scan Test Traders');
    assert.match(await page.locator('.status-line').first().innerText(), /Done\. Check the numbers/);
    await assertNoAxeViolations(page, 'Scanned bill form');
    await page.unroute('**/api/status');
    await page.unroute('**/api/bills/extract');

    // 13. Keyboard only: skip link comes first, every tab-bar link can be reached and shows a focus ring
    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    // The app moves focus into the page after a route change, so check the skip link is first in order.
    assert.equal(await page.evaluate(() => document.querySelector('a[href], button, input, select, textarea')?.className), 'skip-link');
    await page.locator('.skip-link').focus();
    await page.keyboard.press('Enter');
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'main');
    const reached = new Set();
    for (let presses = 0; presses < 60 && reached.size < 3; presses += 1) {
      await page.keyboard.press('Tab');
      const info = await page.evaluate(() => {
        const el = document.activeElement;
        const style = el ? getComputedStyle(el) : null;
        return { route: el?.dataset?.route ?? '', ring: style ? style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0 : false };
      });
      if (info.route) {
        assert.ok(info.ring, `Tab-bar link "${info.route}" has no visible focus ring`);
        reached.add(info.route);
      }
    }
    assert.ok(reached.size >= 3, `Only reached ${[...reached].join(', ')} by keyboard`);

    assert.deepEqual(pageErrors, [], `Uncaught page errors: ${pageErrors.join('; ')}`);
    console.log('E2E + Axe accessibility checks passed across all 13 checks (incl. edit bill, Hindi UI & keyboard navigation).');
  } finally {
    await browser?.close();
    server.kill();
  }
}

await main();
