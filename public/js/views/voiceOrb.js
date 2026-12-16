/**
 * Ties the talking orb to a spoken conversation: it listens, thinks, then reads the answer
 * aloud and steps aside. A confirmation card (payment or new supplier) is never saved by voice
 * alone: the orb asks the shopkeeper to check the card and tap Save, then gets out of the way.
 */
import { say } from '../i18n.js';
import { getOrb } from '../orb.js';
import { getAutoSpeak, speak, stopSpeech } from '../speech.js';

const LINGER_MS = 1100;
const READ_MS = 3200;

/** What the orb says for a reply: the answer itself, or a nudge to check the card. */
export function spokenReply(message) {
  if (message.text) return message.text;
  const lang = message.language;
  if (message.kind === 'payment') {
    return say(lang, 'Please check the card below and tap Save.', 'Neeche ka card dekhkar Save dabaaiye.', 'नीचे का कार्ड देखकर सेव दबाइए।');
  }
  if (message.kind === 'supplier') {
    return say(lang, 'Check the new supplier below and tap Add.', 'Neeche naya supplier dekhkar Jodo dabaaiye.', 'नीचे नया सप्लायर देखकर जोड़ें दबाइए।');
  }
  return '';
}

/** The orb for this conversation, or a stand-in that does nothing when the page has none. */
export function orbSession() {
  const orb = getOrb();
  if (!orb) {
    const noop = () => {};
    return { listen: noop, level: noop, caption: noop, think: noop, respond: noop, fail: noop, close: noop, isOpen: () => false };
  }
  return {
    isOpen: () => orb.isOpen,
    /** Rises and listens; tapping the orb finishes, Close or Escape cancels. */
    listen({ onFinish, onCancel }) {
      orb.open({ onTap: onFinish, onClose: onCancel });
      orb.setState('listening');
    },
    level: (value) => orb.setLevel(value),
    caption: (text) => orb.caption(text),
    think() {
      orb.setState('thinking');
      orb.open({ onTap: () => {}, onClose: () => orb.close() });
    },
    /**
     * Says the reply, pulsing with the voice, then closes and shows `afterwards` (a card) if given.
     * @param {any} message
     * @param {{ ttsEnabled?: boolean, afterwards?: () => void }} [options]
     */
    respond(message, { ttsEnabled, afterwards } = {}) {
      if (!orb.isOpen) return;
      const text = spokenReply(message);
      const shownAt = Date.now();
      // However short the speech (or if the phone cannot speak), the reply stays up long enough to read.
      const done = () => {
        const wait = Math.max(LINGER_MS, READ_MS - (Date.now() - shownAt));
        orb.setState('idle');
        orb.close(wait);
        if (afterwards) setTimeout(afterwards, wait + 350);
      };
      orb.open({
        onTap: () => stopSpeech(),
        onClose: () => {
          stopSpeech();
          orb.close();
        },
      });
      orb.reply(text);
      if (!text || !getAutoSpeak()) {
        orb.setState('idle');
        orb.close(text ? READ_MS : 0);
        if (afterwards) setTimeout(afterwards, (text ? READ_MS : 0) + 350);
        return;
      }
      orb.setState('speaking');
      speak(text, message.language, { ttsEnabled, onLevel: (value) => orb.setLevel(value), onEnd: done });
    },
    /** Something went wrong before there was a reply: show why, then close. */
    fail(text) {
      orb.setState('idle');
      orb.reply(text);
      orb.close(READ_MS);
    },
    close: () => orb.close(),
  };
}
