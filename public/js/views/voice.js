/**
 * "Bol ke hisaab": speak or type a payment or a question.
 *
 * While the shopkeeper talks, live captions (fast Whisper) appear inside the
 * text box. When they pause, the accurate model polishes the text, the phone
 * works out what was meant, and payments/new suppliers wait for one confirmation tap.
 */
import { transcribeAudio } from '../api.js';
import { answer } from '../assistant.js';
import { el } from '../dom.js';
import { formatINR, todayISO } from '../format.js';
import { replyLang, say, t } from '../i18n.js';
import { understand } from '../intent.js';
import { buildLedgers } from '../ledger.js';
import { Recorder, voiceSupported } from '../recorder.js';
import { stopSpeech } from '../speech.js';
import { getData } from '../store.js';
import { draftFrom, sameMeaning } from '../messages.js';
import { renderChatMessage } from './voiceCards.js';
import { orbSession } from './voiceOrb.js';

const LIVE_CAPTION_MS = 2200;
const MAX_MESSAGES = 8;
const EXAMPLES = [
  'Glamour ko 10,000 UPI se diye',
  'Balaji ka kitna baaki hai?',
  'Naya supplier add karo Radha Raman Traders ke naam se',
];

/** The conversation survives page refreshes within this visit. */
const conversation = [];
let messageCounter = 0;
/** The supplier just added by voice, so "5000 diye" right after needs no name. */
let lastAddedKey = null;

/** Clears conversation and active speech when signing out on a shared device. */
export function resetConversation() {
  conversation.length = 0;
  lastAddedKey = null;
  stopSpeech();
}

function remember(message) {
  messageCounter += 1;
  const stored = { id: messageCounter, ...message };
  conversation.push(stored);
  while (conversation.length > MAX_MESSAGES) conversation.shift();
  return stored;
}

function buildPayReply(understood) {
  const language = replyLang(understood.language);
  const { supplier, amount, mode, upiApp } = understood;
  if (!supplier) {
    const names = understood.alternatives.map((s) => s.name);
    return {
      kind: 'answer',
      language,
      text: names.length
        ? say(language, `Pay whom? ${names.join(' or ')}`, `Kisko dena hai? ${names.join(' ya ')}`, `किसको देना है? ${names.join(' या ')}`)
        : say(language, 'Which supplier? Please say the name too.', 'Kis supplier ko dena hai? Naam ke saath boliye.', 'किस सप्लायर को देना है? नाम के साथ बोलिए।'),
    };
  }
  const query = new URLSearchParams({ supplier: supplier.key, amount: String(amount), voice: '1' });
  if (mode) query.set('mode', mode);
  if (upiApp) query.set('app', upiApp);
  const via = upiApp ? ` (${{ phonepe: 'PhonePe', gpay: 'Google Pay', paytm: 'Paytm', bhim: 'BHIM' }[upiApp]})` : '';
  const money = formatINR(amount);
  return {
    kind: 'answer',
    language,
    payNav: `#/pay?${query}`,
    text: say(
      language,
      `${money} to ${supplier.name}${via}. Opening the pay screen with the bills it clears.`,
      `${supplier.name} ko ${money}${via}. Payment screen khol raha hoon: kaunse bill clear honge, wahan dikhega.`,
      `${supplier.name} को ${money}${via}। भुगतान पेज खोल रहा हूं: कौन-से बिल चुकेंगे, वहां दिखेगा।`,
    ),
  };
}

function buildReply(understood, ledgers) {
  const language = replyLang(understood.language);
  if (understood.intent === 'record_payment') {
    return { kind: 'payment', language, status: 'pending', draft: draftFrom(understood) };
  }
  if (understood.intent === 'add_supplier' && understood.existing) {
    const { name } = understood.existing;
    return {
      kind: 'answer',
      language,
      text: say(language, `${name} is already in the khata.`, `${name} pehle se khate mein hai.`, `${name} पहले से खाते में है।`),
    };
  }
  if (understood.intent === 'add_supplier') {
    return {
      kind: 'supplier',
      language,
      status: 'pending',
      similar: understood.similar,
      draft: { name: understood.newSupplier.name, phone: understood.newSupplier.phone ?? '' },
    };
  }
  if (understood.intent === 'make_payment') return buildPayReply(understood);
  return { kind: 'answer', language, text: answer(understood, ledgers) };
}

const ANNOUNCEMENTS = { payment: 'Payment confirmation card ready.', supplier: 'New supplier confirmation card ready.' };

/** What a screen reader says when a reply arrives: the text, or what the card is. */
const announcementFor = (message) => message.text ?? ANNOUNCEMENTS[message.kind] ?? '';

/** A note added when the accurate transcript differs from what was first understood. */
const closerListenNote = (understood, text) => ({
  role: 'assistant',
  kind: 'answer',
  language: replyLang(understood.language),
  text: say(
    replyLang(understood.language),
    `On a closer listen I heard: "${text}". Please double-check.`,
    `Dhyan se suna to laga aapne kaha: "${text}". Ek baar check kar lijiye.`,
    `ध्यान से सुना तो लगा आपने कहा: "${text}"। एक बार जांच लीजिए।`,
  ),
});

/** Reads a sentence against this shop's suppliers (and the supplier page it was said on). */
const interpreterFor = (suppliers, currentSupplierKey) => (text) =>
  understand(text, {
    suppliers,
    today: todayISO(),
    currentSupplierKey: currentSupplierKey ?? (suppliers.some((s) => s.key === lastAddedKey) ? lastAddedKey : null),
  });

/**
 * Second pass on a spoken message: the accurate model confirms the first reading or corrects it.
 * A card the shopkeeper already saved, cancelled or edited is left alone, with a note instead.
 */
function applyAccurateReading(reply, understood, text, ledgers) {
  if (sameMeaning(understood, reply.understood)) {
    reply.checked = 'confirmed';
  } else if (reply.status === 'saved' || reply.status === 'cancelled' || reply.edited) {
    reply.checked = 'confirmed';
    remember(closerListenNote(understood, text));
  } else {
    Object.assign(reply, { payNav: null }, buildReply(understood, ledgers), { understood, checked: 'corrected', edited: false });
  }
}

/**
 * The conversation: understands what was typed or said, replies, and keeps the chat drawn.
 * `input` is cleared once a message is sent.
 */
function createConversation(ctx, { ledgers, suppliers, currentSupplierKey, input }) {
  const chat = el('ol', { class: 'chat', 'aria-label': 'Conversation' });
  const liveReply = el('p', { class: 'visually-hidden', 'aria-live': 'polite' });
  const interpret = interpreterFor(suppliers, currentSupplierKey);
  const cardHooks = {
    remember,
    onSupplierSaved: (key) => {
      lastAddedKey = key;
    },
  };

  const drawChat = () => {
    chat.replaceChildren(...conversation.map((message) => renderChatMessage(message, ctx, ledgers, cardHooks)));
    chips.hidden = conversation.length > 0;
    const latest = conversation.at(-1);
    if (latest?.role === 'assistant') liveReply.textContent = announcementFor(latest);
  };
  const openPayScreen = (reply) => {
    if (!reply.payNav || reply.navigated) return;
    reply.navigated = true;
    ctx.navigate(reply.payNav);
  };

  const handleText = (rawText, { checking = false } = {}) => {
    const text = rawText.trim();
    if (!text) return null;
    const understood = interpret(text);
    const user = remember({ role: 'user', text });
    const reply = remember({ role: 'assistant', checking, understood, ...buildReply(understood, ledgers) });
    // A typed "pay" opens the pay screen at once; a spoken one waits for the double-check.
    if (reply.payNav && !checking) {
      openPayScreen(reply);
      return { user, reply };
    }
    input.value = '';
    drawChat();
    chat.lastElementChild?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
    return { user, reply };
  };

  /** Second pass: the accurate model either confirms the first reading or corrects it. */
  const reconcile = ({ user, reply }, accurateText) => {
    reply.checking = false;
    const text = accurateText.trim();
    if (text) {
      user.text = text; // show the cleaner transcript either way
      applyAccurateReading(reply, interpret(text), text, ledgers);
    }
    drawChat();
    openPayScreen(reply);
  };

  const chips = el(
    'div',
    { class: 'chips', role: 'group', 'aria-label': 'Examples' },
    EXAMPLES.map((example) => el('button', { type: 'button', class: 'chip', onClick: () => handleText(example) }, example)),
  );
  return { chat, liveReply, chips, handleText, reconcile, drawChat };
}

/** Moves the sound-wave bars with the microphone level. */
function animateBars(bars, level) {
  bars.forEach((bar, i) => {
    const wobble = 0.35 + 0.65 * Math.abs(Math.sin(performance.now() / 140 + i * 0.9));
    bar.style.transform = `scaleY(${Math.max(0.12, level * wobble)})`;
  });
}

/** Live captions: every few seconds the fast model transcribes what has been said so far. */
function createLiveCaptions(onCaption, sendForText) {
  let recorder = null;
  let timer = null;
  let inFlight = false;
  let lastSize = 0;
  const caption = async () => {
    if (inFlight || !recorder?.active || recorder.chunks.length < 2) return;
    const snapshot = recorder.snapshot();
    if (!snapshot.size || snapshot.size === lastSize) return;
    lastSize = snapshot.size;
    inFlight = true;
    try {
      const text = await sendForText(snapshot, 'fast');
      if (recorder?.active && text) onCaption(text);
    } catch {
      // live captions are best-effort; the final transcript still runs
    } finally {
      inFlight = false;
    }
  };
  return {
    start(active) {
      recorder = active;
      lastSize = 0;
      timer = setInterval(caption, LIVE_CAPTION_MS);
    },
    stop: () => clearInterval(timer),
    release() {
      recorder = null;
    },
  };
}

/** Uses the accurate transcript: to check the captioned message, or as the message itself. */
async function settleTranscript({ blob, pending, sendForText, status, handleText, reconcile }) {
  try {
    const careful = await sendForText(blob, 'accurate');
    if (pending) {
      reconcile(pending, careful);
      return { exchange: pending };
    }
    if (careful) {
      status.textContent = '';
      return { exchange: handleText(careful) };
    }
    return { problem: 'I didn’t hear anything. Try again a little closer to the phone.' };
  } catch (error) {
    if (pending) {
      reconcile(pending, '');
      return { exchange: pending };
    }
    return { problem: error.message };
  }
}

/** After the orb answers, bring a confirmation card into view so it can be checked and saved. */
const showCard = (reply) => () => {
  if (reply.kind !== 'payment' && reply.kind !== 'supplier') return;
  const card = document.querySelector('.chat .draft-card:last-of-type');
  card?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
  /** @type {HTMLElement | null | undefined} */ (card?.querySelector('input, select, button'))?.focus({ preventScroll: true });
};

/** The microphone and live captions for one recording at a time. */
function createRecording({ bars, orb, sendForText, onCaption, onAutoStop }) {
  let recorder = null;
  const captions = createLiveCaptions(onCaption, sendForText);
  return {
    get active() {
      return recorder !== null;
    },
    async start() {
      recorder = new Recorder({
        onLevel: (level) => {
          animateBars(bars, level);
          orb.level(level);
        },
        onAutoStop,
      });
      try {
        await recorder.start();
      } catch (error) {
        recorder = null;
        throw error;
      }
      captions.start(recorder);
    },
    /** Stops and returns what was recorded. */
    async stop() {
      captions.stop();
      const blob = await recorder.stop();
      recorder = null;
      captions.release();
      return blob;
    },
    /** Stops and throws the recording away. */
    discard() {
      if (!recorder) return;
      captions.stop();
      recorder.cancel();
      recorder = null;
      captions.release();
    },
  };
}

/**
 * Dictation: records the voice with the talking orb up, shows live captions, then asks for the
 * accurate transcript, hands it to the conversation and has the orb say the answer.
 */
function createDictation(ctx, { input, status, mic, composer, bars, hints, handleText, reconcile }) {
  let finishing = false;
  const orb = orbSession();
  const sendForText = async (blob, quality) => (await transcribeAudio({ blob, mimeType: blob.type, hints, quality })).text ?? '';
  const onCaption = (text) => {
    input.value = text;
    orb.caption(text);
  };
  const recording = createRecording({ bars, orb, sendForText, onCaption, onAutoStop: () => finish() });
  const setRecordingUi = (on) => {
    composer.classList.toggle('is-recording', on);
    mic.setAttribute('aria-pressed', String(on));
    mic.setAttribute('aria-label', on ? 'Stop and use what I said' : 'Start speaking');
  };

  async function finish() {
    if (!recording.active || finishing) return;
    finishing = true;
    const blob = await recording.stop();
    setRecordingUi(false);
    orb.think();
    // Reuse live captions if already present; avoid uploading the same audio clip twice.
    const liveDraft = input.value.trim();
    const pending = liveDraft ? handleText(liveDraft, { checking: true }) : null;
    composer.classList.toggle('is-polishing', !pending);
    status.textContent = pending ? '' : 'Understanding…';
    const { exchange, problem } = await settleTranscript({ blob, pending, sendForText, status, handleText, reconcile });
    composer.classList.remove('is-polishing');
    finishing = false;
    if (problem) {
      status.textContent = problem;
      orb.fail(problem);
    } else if (exchange) orb.respond(exchange.reply, { ttsEnabled: ctx.ttsEnabled, afterwards: showCard(exchange.reply) });
    else orb.close();
  }

  /** Close or Escape while listening: throw the recording away. */
  const cancel = () => {
    recording.discard();
    setRecordingUi(false);
    input.value = '';
    status.textContent = '';
    stopSpeech();
    orb.close();
  };

  const begin = async () => {
    stopSpeech();
    try {
      await recording.start();
    } catch {
      status.textContent = 'Microphone permission is off. You can type instead.';
      orb.fail(status.textContent);
      return;
    }
    input.value = '';
    status.textContent = 'Listening… speak naturally, I’ll stop when you pause.';
    setRecordingUi(true);
    orb.listen({ onFinish: finish, onCancel: cancel });
  };

  return { isRecording: () => recording.active, finish, toggle: () => (recording.active ? finish() : begin()) };
}

/** The panel's heading, with a small still orb beside it. */
const voiceHead = (canSpeak) =>
  el(
    'div',
    { class: 'voice-head' },
    el('span', { class: 'voice-head-orb', 'aria-hidden': 'true' }),
    el('div', {}, el('p', { class: 'eyebrow' }, t('voiceEyebrow')), el('h2', { id: 'voice-heading' }, canSpeak ? t('voiceHeadingSpeak') : t('voiceHeadingType'))),
  );

export function renderVoicePanel(ctx, { currentSupplierKey = null } = {}) {
  const data = getData();
  const ledgers = buildLedgers(data.bills, data.payments, data.suppliers);
  const suppliers = ledgers.map(({ key, name }) => ({ key, name }));
  const canSpeak = ctx.voiceEnabled && voiceSupported();

  const input = el('input', {
    type: 'text',
    id: 'voice-input',
    autocomplete: 'off',
    enterkeyhint: 'send',
    maxlength: '200',
    placeholder: canSpeak ? t('voicePlaceholderSpeak') : t('voicePlaceholderType'),
  });
  const status = el('p', { class: 'voice-status', 'aria-live': 'polite' });
  const bars = Array.from({ length: 18 }, () => el('span', { class: 'wave-bar' }));
  const mic = el(
    'button',
    { type: 'button', class: 'mic-button', 'aria-label': 'Start speaking', 'aria-pressed': 'false', hidden: !canSpeak },
    el('span', { class: 'mic-icon', 'aria-hidden': 'true' }),
  );

  const { chat, liveReply, chips, handleText, reconcile, drawChat } = createConversation(ctx, {
    ledgers,
    suppliers,
    currentSupplierKey,
    input,
  });
  const composer = el(
    'form',
    {
      class: 'composer',
      onSubmit: (event) => {
        event.preventDefault();
        if (dictation.isRecording()) dictation.finish();
        else handleText(input.value);
      },
    },
    el('label', { for: 'voice-input', class: 'visually-hidden' }, 'Payment or question'),
    el('div', { class: 'composer-field' }, input, el('div', { class: 'wave', 'aria-hidden': 'true' }, bars)),
    mic,
    el('button', { type: 'submit', class: 'send-button', 'aria-label': t('voiceSend') }, el('span', { 'aria-hidden': 'true' }, '➤')),
  );
  const dictation = createDictation(ctx, { input, status, mic, composer, bars, hints: suppliers.map((s) => s.name), handleText, reconcile });
  mic.addEventListener('click', dictation.toggle);

  drawChat();
  return el(
    'section',
    { class: 'voice-panel', 'aria-labelledby': 'voice-heading' },
    voiceHead(canSpeak),
    chat,
    liveReply,
    chips,
    composer,
    status,
  );
}
