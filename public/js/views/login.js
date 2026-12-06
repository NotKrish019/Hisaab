import { el } from '../dom.js';
import { authErrorMessage, signInWithGoogle } from '../firebase.js';

const googleMark = () => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 48 48');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('google-mark');
  for (const [fill, d] of [
    ['#FFC107', 'M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 8 3l5.7-5.7C34 6 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z'],
    ['#FF3D00', 'M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 8 3l5.7-5.7C34 6 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z'],
    ['#4CAF50', 'M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z'],
    ['#1976D2', 'M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z'],
  ]) {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('fill', fill);
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
};

/**
 * The sign-in screen: Google account (Firebase Authentication).
 * When sign-in succeeds, app.js notices the new user and opens the khata.
 */
export function renderLogin(view) {
  const status = el('p', { class: 'login-status', role: 'alert', 'aria-live': 'assertive' });

  const googleButton = el('button', {
    type: 'button',
    class: 'button google-button block',
    onClick: async () => {
      status.textContent = '';
      googleButton.disabled = true;
      try {
        await signInWithGoogle();
      } catch (error) {
        status.textContent = authErrorMessage(error);
      } finally {
        googleButton.disabled = false;
      }
    },
  }, googleMark(), el('span', {}, 'Continue with Google'));

  view.append(
    el(
      'section',
      { class: 'login', 'aria-labelledby': 'login-heading' },
      el(
        'div',
        { class: 'login-brand' },
        el('span', { class: 'brand-seal login-seal', 'aria-hidden': 'true' }, '₹'),
        el('h1', { id: 'login-heading', class: 'display', tabindex: '-1' }, 'Hisaab'),
        el('p', { class: 'brand-hindi login-hindi', lang: 'hi' }, 'हिसाब'),
        el('p', { class: 'login-tagline' }, 'Your shop’s bahi-khata, safe in your own account.'),
      ),
      el(
        'ul',
        { class: 'login-points', 'aria-label': 'What Hisaab does' },
        el('li', {}, 'Photograph a supplier bill and Hisaab reads it for you.'),
        el('li', {}, 'Record payments and ask your dues by voice, in Hindi, Hinglish or English.'),
        el('li', {}, 'Every bill’s maths is checked, so overcharging does not slip through.'),
      ),
      el(
        'div',
        { class: 'panel stack login-card' },
        googleButton,
        status,
        el('p', { class: 'muted small' }, 'Use the Google account on this phone, the same one you use for Gmail.'),
      ),
      el(
        'p',
        { class: 'muted small login-privacy' },
        'Only you can see your bills and payments. They are kept in your account, so a new phone has them too. ',
        el('a', { href: '/privacy.html' }, 'Privacy policy'),
      ),
    ),
  );
}
