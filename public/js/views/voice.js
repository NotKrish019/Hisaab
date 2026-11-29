/**
 * "Bol ke hisaab": speak or type a payment or a question.
 *
 * While the shopkeeper talks, live captions (fast Whisper) appear inside the
 * text box. When they pause, the accurate model polishes the text, the phone
 * works out what was meant, and a payment always waits for one tap to confirm.
 */
import { transcribeAudio } from '../api.js';
import { answer, paymentSummary, previewPayment } from '../assistant.js';
import { el, field } from '../dom.js';
import { formatMobile } from '../contacts.js';
import { phoneField, whatsappLink } from './components.js';
import { formatINR, todayISO } from '../format.js';
import { understand } from '../intent.js';
import { buildLedgers, supplierKey } from '../ledger.js';
import { Recorder, blobToBase64, voiceSupported } from '../recorder.js';
import { addPayment, getData, saveSupplier, supplierPhone } from '../store.js';
import { PAYMENT_MODES, cleanAmount } from '../validate.js';

const LIVE_CAPTION_MS = 2200;
const MAX_MESSAGES = 8;
const MODE_LABELS = { cash: 'Cash', upi: 'UPI', cheque: 'Cheque', bank: 'Bank transfer' };
const EXAMPLES = [
  'Glamour ko 10,000 UPI se diye',
  'Balaji ka kitna baaki hai?',
  'Naya supplier add karo Radha Raman Traders ke naam se',
];

function draftFrom(understood) {
  return {
    supplierKey: understood.supplier ? supplierKey(understood.supplier.name) : '',
    amount: understood.amount,
    mode: understood.mode,
    date: understood.date,
  };
}

/** True when two readings would produce the same payment or the same question. */
function sameMeaning(a, b) {
  return (
    a.intent === b.intent &&
    a.supplier?.key === b.supplier?.key &&
    a.amount === b.amount &&
    (a.newSupplier?.name ?? '') === (b.newSupplier?.name ?? '') &&
    (!['record_payment', 'make_payment'].includes(a.intent) || (a.mode === b.mode && a.date === b.date && a.upiApp === b.upiApp))
  );
}

const CHECK_LABELS = {
  checking: 'Double-checking with a closer listen…',
  confirmed: '✓ Double-checked',
  corrected: '✎ Corrected after a closer listen',
};

function checkBadge(message) {
  const state = message.checking ? 'checking' : message.checked;
  return state ? el('p', { class: `check-badge is-${state}` }, CHECK_LABELS[state]) : null;
}

/** The conversation survives page refreshes within this visit. */
const conversation = [];
let messageCounter = 0;
/** The supplier just added by voice, so "5000 diye" right after needs no name. */
let lastAddedKey = null;

function remember(message) {
  messageCounter += 1;
  const stored = { id: messageCounter, ...message };
  conversation.push(stored);
  while (conversation.length > MAX_MESSAGES) conversation.shift();
  return stored;
}

function speak(text, language) {
  if (!globalThis.speechSynthesis) return;
  speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text.replace(/₹/g, 'rupees '));
  utterance.lang = language === 'hi' ? 'hi-IN' : 'en-IN';
  speechSynthesis.speak(utterance);
}

/** Editable confirm card for a spoken payment. Nothing is saved without a tap. */
function paymentCard(message, ctx, ledgers) {
  const draft = message.draft;
  if (message.status === 'saved' || message.status === 'cancelled') {
    return el(
      'div',
      { class: `bubble assistant ${message.status === 'saved' ? 'is-saved' : 'is-muted'}` },
      message.status === 'saved' ? el('span', { class: 'saved-tick', 'aria-hidden': 'true' }, '✓') : null,
      el(
        'span',
        {},
        message.resultText,
        message.status === 'saved' && message.payment
          ? el('span', { class: 'share-row' }, whatsappLink(message.payment, message.language, 'Tell the supplier on WhatsApp', supplierPhone(message.payment.supplierName)))
          : null,
      ),
    );
  }

  const supplier = el(
    'select',
    { required: true },
    el('option', { value: '' }, 'Choose supplier…'),
    ledgers.map((ledger) => el('option', { value: ledger.key, selected: ledger.key === draft.supplierKey }, ledger.name)),
  );
  const amount = el('input', { type: 'number', inputmode: 'decimal', min: '1', step: 'any', value: draft.amount ?? '' });
  const mode = el('select', {}, PAYMENT_MODES.map((value) => el('option', { value, selected: value === draft.mode }, MODE_LABELS[value])));
  const date = el('input', { type: 'date', value: draft.date, max: todayISO() });
  const summary = el('p', { class: 'draft-summary', 'aria-live': 'polite' });
  const save = el('button', { type: 'submit', class: 'button small' }, 'Save payment');

  const current = () => {
    const ledger = ledgers.find((item) => item.key === supplier.value);
    return { ledger, amount: cleanAmount(amount.value), mode: mode.value, date: date.value };
  };
  const refresh = () => {
    const { ledger, amount: value, mode: modeValue, date: dateValue } = current();
    message.draft = { supplierKey: supplier.value, amount: value, mode: modeValue, date: dateValue };
    save.disabled = !ledger || !value || !dateValue;
    summary.textContent = ledger && value && dateValue
      ? paymentSummary(
          { supplierName: ledger.name, amount: value, mode: modeValue, date: dateValue },
          previewPayment(getData(), ledger.name, value, dateValue),
          message.language,
        )
      : message.language === 'hi' ? 'Supplier aur amount chuniye.' : 'Choose the supplier and amount.';
  };

  const form = el(
    'form',
    {
      class: 'bubble assistant draft-card',
      'aria-label': 'Confirm payment',
      onInput: () => {
        message.edited = true; // never overwrite what the shopkeeper typed
        refresh();
      },
      onChange: () => {
        message.edited = true;
        refresh();
      },
      onSubmit: (event) => {
        event.preventDefault();
        const { ledger, amount: value, mode: modeValue, date: dateValue } = current();
        if (!ledger || !value) return;
        const result = addPayment({ supplierName: ledger.name, amount: value, mode: modeValue, date: dateValue, note: 'Voice entry' });
        if (!result.ok) {
          summary.textContent = result.errors.join(' ');
          return;
        }
        message.status = 'saved';
        message.resultText = `Saved. ${summary.textContent}`;
        message.payment = { supplierName: ledger.name, amount: value, mode: modeValue, date: dateValue };
        ctx.toast(`${formatINR(value)} paid to ${ledger.name}.`);
        ctx.refresh();
      },
    },
    el('p', { class: 'draft-title' }, message.language === 'hi' ? 'Payment likh doon?' : 'Record this payment?'),
    checkBadge(message),
    el('div', { class: 'grid-2' }, field({ label: 'Supplier', control: supplier }), field({ label: 'Amount (₹)', control: amount })),
    el('div', { class: 'grid-2' }, field({ label: 'Paid by', control: mode }), field({ label: 'Date', control: date })),
    summary,
    el(
      'div',
      { class: 'row' },
      save,
      el(
        'button',
        {
          type: 'button',
          class: 'button ghost small',
          onClick: () => {
            message.status = 'cancelled';
            message.resultText = message.language === 'hi' ? 'Theek hai, payment nahi likha.' : 'Okay, nothing was saved.';
            ctx.refresh();
          },
        },
        'Cancel',
      ),
    ),
  );
  refresh();
  return form;
}

/** Confirm card for "add a new supplier". Nothing is saved without a tap. */
function supplierCard(message, ctx) {
  const hi = message.language === 'hi';
  const draft = message.draft;
  if (message.status === 'saved' || message.status === 'cancelled') {
    const saved = message.status === 'saved';
    return el(
      'div',
      { class: `bubble assistant ${saved ? 'is-saved' : 'is-muted'}` },
      saved ? el('span', { class: 'saved-tick', 'aria-hidden': 'true' }, '✓') : null,
      el(
        'span',
        {},
        message.resultText,
        saved
          ? el(
              'span',
              { class: 'follow-up row' },
              el(
                'button',
                {
                  type: 'button',
                  class: 'button small',
                  onClick: () => {
                    remember({
                      role: 'assistant',
                      kind: 'payment',
                      language: message.language,
                      status: 'pending',
                      draft: { supplierKey: message.savedKey, amount: null, mode: 'cash', date: todayISO() },
                    });
                    ctx.refresh();
                  },
                },
                hi ? 'Payment likho' : 'Record a payment',
              ),
              el('a', { class: 'button ghost small', href: '#/add' }, hi ? 'Bill scan karo' : 'Scan a bill'),
            )
          : null,
      ),
    );
  }

  const name = el('input', { type: 'text', required: true, maxlength: '120', autocomplete: 'off', value: draft.name });
  const phone = phoneField({
    value: draft.phone,
    onPicked: (contact) => {
      if (!name.value.trim() && contact.name) name.value = contact.name;
    },
  });
  const summary = el('p', { class: 'draft-summary', 'aria-live': 'polite' });
  const save = el('button', { type: 'submit', class: 'button small' }, hi ? 'Supplier jodo' : 'Add supplier');
  const refresh = () => {
    message.draft = { name: name.value, phone: phone.input.value };
    const badNumber = Boolean(phone.input.value.trim()) && !phone.read();
    save.disabled = !name.value.trim() || badNumber;
    if (badNumber) {
      summary.textContent = hi ? '10 digit ka mobile number daaliye.' : 'Enter a 10-digit mobile number.';
    } else if (message.similar) {
      summary.textContent = hi
        ? `Kya yeh ${message.similar.name} hi hai? Wo pehle se khate mein hai.`
        : `Is this ${message.similar.name}? That supplier is already in the khata.`;
    } else if (phone.read()) {
      summary.textContent = hi
        ? 'Har payment ke baad WhatsApp seedha isi number ki chat kholega.'
        : 'After each payment, WhatsApp opens this supplier’s chat directly.';
    } else {
      summary.textContent = hi
        ? 'Number daal denge to WhatsApp seedha unki chat kholega.'
        : 'Add a number so WhatsApp opens their chat directly.';
    }
  };

  const form = el(
    'form',
    {
      class: 'bubble assistant draft-card',
      'aria-label': 'Confirm new supplier',
      onInput: () => {
        message.edited = true;
        refresh();
      },
      onSubmit: (event) => {
        event.preventDefault();
        const result = saveSupplier({ name: name.value, phone: phone.read() });
        if (!result.ok) {
          summary.textContent = result.errors.join(' ');
          return;
        }
        const { record } = result;
        lastAddedKey = record.key;
        message.status = 'saved';
        message.savedKey = record.key;
        const number = record.phone ? ` (${formatMobile(record.phone)})` : '';
        const short = record.name.split(' ')[0];
        message.resultText = hi
          ? `${record.name}${number} khate mein jud gaya. Kya abhi koi payment ya bill likhna hai? Aise bhi bol sakte hain: "${short} ko 5000 diye".`
          : `${record.name}${number} is in the khata. Record a payment or a bill now? You can also say "Paid 5000 to ${short}".`;
        ctx.toast(hi ? `${record.name} jud gaya.` : `${record.name} added.`);
        ctx.refresh();
      },
    },
    el('p', { class: 'draft-title' }, hi ? 'Naya supplier jod doon?' : 'Add this supplier?'),
    checkBadge(message),
    field({ label: 'Supplier name', control: name }),
    phone.wrap,
    summary,
    el(
      'div',
      { class: 'row' },
      save,
      el(
        'button',
        {
          type: 'button',
          class: 'button ghost small',
          onClick: () => {
            message.status = 'cancelled';
            message.resultText = hi ? 'Theek hai, supplier nahi joda.' : 'Okay, no supplier was added.';
            ctx.refresh();
          },
        },
        'Cancel',
      ),
    ),
  );
  refresh();
  return form;
}

function renderMessage(message, ctx, ledgers) {
  if (message.role === 'user') {
    return el('li', { class: 'chat-row user' }, el('p', { class: 'bubble user' }, message.text));
  }
  if (message.kind === 'payment') return el('li', { class: 'chat-row' }, paymentCard(message, ctx, ledgers));
  if (message.kind === 'supplier') return el('li', { class: 'chat-row' }, supplierCard(message, ctx));
  return el(
    'li',
    { class: 'chat-row' },
    el(
      'div',
      { class: 'bubble assistant' },
      el(
        'span',
        {},
        message.text,
        checkBadge(message),
        message.payNav
          ? el('span', { class: 'share-row' }, el('a', { class: 'button small', href: message.payNav }, 'Open pay screen →'))
          : null,
      ),
      globalThis.speechSynthesis
        ? el(
            'button',
            {
              type: 'button',
              class: 'speak-button',
              'aria-label': 'Read this answer aloud',
              onClick: () => speak(message.text, message.language),
            },
            '🔊',
          )
        : null,
    ),
  );
}

export function renderVoicePanel(ctx, { currentSupplierKey = null } = {}) {
  const data = getData();
  const ledgers = buildLedgers(data.bills, data.payments, data.suppliers);
  const suppliers = ledgers.map(({ key, name }) => ({ key, name }));
  const canSpeak = ctx.voiceEnabled && voiceSupported();

  const chat = el('ol', { class: 'chat', 'aria-live': 'polite', 'aria-label': 'Conversation' });
  const input = el('input', {
    type: 'text',
    id: 'voice-input',
    autocomplete: 'off',
    enterkeyhint: 'send',
    maxlength: '200',
    placeholder: canSpeak ? 'Tap the mic and speak, or type…' : 'Type a payment or a question…',
  });
  const status = el('p', { class: 'voice-status', 'aria-live': 'polite' });
  const bars = Array.from({ length: 18 }, () => el('span', { class: 'wave-bar' }));
  const wave = el('div', { class: 'wave', 'aria-hidden': 'true' }, bars);
  const mic = el(
    'button',
    { type: 'button', class: 'mic-button', 'aria-label': 'Start speaking', 'aria-pressed': 'false', hidden: !canSpeak },
    el('span', { class: 'mic-icon', 'aria-hidden': 'true' }),
  );

  const drawChat = () => {
    chat.replaceChildren(...conversation.map((message) => renderMessage(message, ctx, ledgers)));
    chips.hidden = conversation.length > 0;
  };

  const respond = (understood) => {
    const { language } = understood;
    if (understood.intent === 'record_payment') {
      return { kind: 'payment', language, status: 'pending', draft: draftFrom(understood) };
    }
    if (understood.intent === 'add_supplier' && understood.existing) {
      const { name } = understood.existing;
      return {
        kind: 'answer',
        language,
        text: language === 'hi' ? `${name} pehle se khate mein hai.` : `${name} is already in the khata.`,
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
    if (understood.intent === 'make_payment') return payReply(understood);
    return { kind: 'answer', language, text: answer(understood, ledgers) };
  };

  /** "I want to pay 2000 to Radha Raman": a chat line, then the pay screen with it all filled in. */
  const payReply = (understood) => {
    const hi = understood.language === 'hi';
    const { supplier, amount, mode, upiApp } = understood;
    if (!supplier) {
      const names = understood.alternatives.map((s) => s.name).join(hi ? ' ya ' : ' or ');
      return {
        kind: 'answer',
        language: understood.language,
        text: names
          ? (hi ? `Kisko dena hai? ${names}` : `Pay whom? ${names}`)
          : (hi ? 'Kis supplier ko dena hai? Naam ke saath boliye.' : 'Which supplier? Please say the name too.'),
      };
    }
    const query = new URLSearchParams({ supplier: supplier.key, amount: String(amount), voice: '1' });
    if (mode) query.set('mode', mode);
    if (upiApp) query.set('app', upiApp);
    const via = upiApp ? ` (${{ phonepe: 'PhonePe', gpay: 'Google Pay', paytm: 'Paytm', bhim: 'BHIM' }[upiApp]})` : '';
    return {
      kind: 'answer',
      language: understood.language,
      payNav: `#/pay?${query}`,
      text: hi
        ? `${supplier.name} ko ${formatINR(amount)}${via}. Payment screen khol raha hoon: kaunse bill clear honge, wahan dikhega.`
        : `${formatINR(amount)} to ${supplier.name}${via}. Opening the pay screen with the bills it clears.`,
    };
  };

  const openPayScreen = (reply) => {
    if (reply.navigated) return;
    reply.navigated = true;
    ctx.navigate(reply.payNav);
  };

  const interpret = (text) =>
    understand(text, {
      suppliers,
      today: todayISO(),
      currentSupplierKey: currentSupplierKey ?? (suppliers.some((s) => s.key === lastAddedKey) ? lastAddedKey : null),
    });

  const handleText = (rawText, { checking = false } = {}) => {
    const text = rawText.trim();
    if (!text) return null;
    const understood = interpret(text);
    const user = remember({ role: 'user', text });
    const reply = remember({ role: 'assistant', checking, understood, ...respond(understood) });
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
    if (!text) {
      drawChat();
      if (reply.payNav) openPayScreen(reply);
      return;
    }
    const understood = interpret(text);
    user.text = text; // show the cleaner transcript either way
    if (sameMeaning(understood, reply.understood)) {
      reply.checked = 'confirmed';
    } else if (reply.status === 'saved' || reply.status === 'cancelled' || reply.edited) {
      reply.checked = 'confirmed';
      remember({
        role: 'assistant',
        kind: 'answer',
        language: understood.language,
        text:
          understood.language === 'hi'
            ? `Dhyan se suna to laga aapne kaha: "${text}". Ek baar check kar lijiye.`
            : `On a closer listen I heard: "${text}". Please double-check.`,
      });
    } else {
      Object.assign(reply, { payNav: null }, respond(understood), { understood, checked: 'corrected', edited: false });
    }
    drawChat();
    if (reply.payNav) openPayScreen(reply);
  };

  const chips = el(
    'div',
    { class: 'chips', role: 'group', 'aria-label': 'Examples' },
    EXAMPLES.map((example) => el('button', { type: 'button', class: 'chip', onClick: () => handleText(example) }, example)),
  );

  /* ----- recording ----- */
  let recorder = null;
  let captionTimer = null;
  let captionInFlight = false;
  let finishing = false;
  const hints = suppliers.map((s) => s.name);

  const setRecordingUi = (recording) => {
    composer.classList.toggle('is-recording', recording);
    mic.setAttribute('aria-pressed', String(recording));
    mic.setAttribute('aria-label', recording ? 'Stop and use what I said' : 'Start speaking');
  };

  const sendForText = async (blob, quality) => {
    const base64 = await blobToBase64(blob);
    const result = await transcribeAudio({ base64, mimeType: blob.type, hints, quality });
    return result.text ?? '';
  };

  const liveCaption = async () => {
    if (captionInFlight || !recorder?.active || recorder.chunks.length < 2) return;
    captionInFlight = true;
    try {
      const text = await sendForText(recorder.snapshot(), 'fast');
      if (recorder?.active && text) input.value = text;
    } catch {
      // live captions are best-effort; the final transcript still runs
    } finally {
      captionInFlight = false;
    }
  };

  const finish = async () => {
    if (!recorder || finishing) return;
    finishing = true;
    clearInterval(captionTimer);
    const blob = await recorder.stop();
    recorder = null;
    setRecordingUi(false);
    composer.classList.add('is-polishing');
    status.textContent = 'Understanding…';
    try {
      // Pass 1: the fast model, so the shopkeeper sees a result in a few seconds.
      let pending = null;
      try {
        const quick = await sendForText(blob, 'fast');
        if (quick) {
          input.value = quick;
          pending = handleText(quick, { checking: true });
        }
      } catch {
        // fall through to the accurate pass
      }
      composer.classList.remove('is-polishing');
      status.textContent = pending ? '' : 'Listening closely…';

      // Pass 2: the accurate model double-checks.
      const careful = await sendForText(blob, 'accurate').catch((error) => {
        if (!pending) throw error;
        return '';
      });
      if (pending) {
        reconcile(pending, careful);
      } else if (careful) {
        status.textContent = '';
        handleText(careful);
      } else {
        status.textContent = 'I didn’t hear anything. Try again a little closer to the phone.';
      }
    } catch (error) {
      status.textContent = error.message;
    } finally {
      composer.classList.remove('is-polishing');
      finishing = false;
    }
  };

  const begin = async () => {
    recorder = new Recorder({
      onLevel: (level) => bars.forEach((bar, i) => {
        const wobble = 0.35 + 0.65 * Math.abs(Math.sin(performance.now() / 140 + i * 0.9));
        bar.style.transform = `scaleY(${Math.max(0.12, level * wobble)})`;
      }),
      onAutoStop: () => finish(),
    });
    try {
      await recorder.start();
    } catch {
      recorder = null;
      status.textContent = 'Microphone permission is off. You can type instead.';
      return;
    }
    input.value = '';
    status.textContent = 'Listening… speak naturally, I’ll stop when you pause.';
    setRecordingUi(true);
    captionTimer = setInterval(liveCaption, LIVE_CAPTION_MS);
  };

  mic.addEventListener('click', () => (recorder ? finish() : begin()));

  const composer = el(
    'form',
    {
      class: 'composer',
      onSubmit: (event) => {
        event.preventDefault();
        if (recorder) finish();
        else handleText(input.value);
      },
    },
    el('label', { for: 'voice-input', class: 'visually-hidden' }, 'Payment or question'),
    el('div', { class: 'composer-field' }, input, wave),
    mic,
    el('button', { type: 'submit', class: 'send-button', 'aria-label': 'Send' }, el('span', { 'aria-hidden': 'true' }, '➤')),
  );

  drawChat();
  return el(
    'section',
    { class: 'voice-panel', 'aria-labelledby': 'voice-heading' },
    el(
      'div',
      { class: 'voice-head' },
      el('p', { class: 'eyebrow' }, 'Bol ke hisaab'),
      el('h2', { id: 'voice-heading' }, canSpeak ? 'Speak a payment or ask' : 'Type a payment or ask'),
    ),
    chat,
    chips,
    composer,
    status,
  );
}
