import { el } from './dom.js';
import { LANGUAGES, getLang, setLang, syncShellLabels } from './i18n.js';
import { refreshLampLabel } from './theme.js';

/** Switches the whole app to `code` ('en', 'hi' or 'hn'); the caller redraws the page. */
export function applyLanguage(code) {
  setLang(code);
  syncShellLabels();
  refreshLampLabel();
}

/**
 * The language sheet: English, हिन्दी or Hinglish. `onChange` redraws the page in the new language.
 */
export function initLanguagePicker(onChange) {
  const button = document.getElementById('lang-button');
  const dialog = /** @type {HTMLDialogElement | null} */ (document.getElementById('lang-dialog'));
  const list = dialog?.querySelector('.lang-options');
  if (!button || !dialog || !list) return;

  const choose = (code) => {
    dialog.close();
    if (code === getLang()) return;
    applyLanguage(code);
    onChange();
  };

  const fill = () => {
    list.replaceChildren(
      ...LANGUAGES.map((lang) =>
        el(
          'button',
          {
            type: 'button',
            class: 'lang-option',
            lang: lang.htmlLang,
            'aria-pressed': String(lang.code === getLang()),
            'data-no-translate': '',
            onclick: () => choose(lang.code),
          },
          el('span', { class: 'lang-option-name' }, lang.name),
          el('span', { class: 'lang-option-hint' }, lang.hint),
          el('span', { class: 'lang-option-check', 'aria-hidden': 'true' }, '✓'),
        ),
      ),
    );
  };

  button.addEventListener('click', () => {
    fill();
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
    /** @type {HTMLElement | null} */ (list.querySelector('[aria-pressed="true"]'))?.focus();
  });
  // A tap on the dimmed area outside the sheet closes it.
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });
}

const visible = (node) => node instanceof HTMLElement && !node.hidden && node.offsetParent !== null;

/**
 * The voice buttons (the centre tab and the sidebar's "Ask by voice"). They start listening on the
 * page's voice panel, opening the khata first when the page has none.
 */
export function initVoiceTriggers({ navigate, toast }) {
  let listenAfterRender = false;

  const startListening = () => {
    const mic = document.querySelector('.voice-panel .mic-button');
    if (visible(mic)) {
      /** @type {HTMLButtonElement} */ (mic).click();
      return true;
    }
    const input = /** @type {HTMLInputElement | null} */ (document.getElementById('voice-input'));
    if (input) {
      input.scrollIntoView({ block: 'center', behavior: 'smooth' });
      input.focus({ preventScroll: true });
      toast('Voice is not available right now. You can type your question.');
      return true;
    }
    return false;
  };

  for (const trigger of document.querySelectorAll('[data-voice-trigger]')) {
    trigger.addEventListener('click', () => {
      if (startListening()) return;
      listenAfterRender = true;
      navigate('#/');
    });
  }

  /** Call after each render: finishes a voice tap that had to open the khata first. */
  return function afterRender() {
    if (!listenAfterRender) return;
    listenAfterRender = false;
    requestAnimationFrame(() => startListening());
  };
}
