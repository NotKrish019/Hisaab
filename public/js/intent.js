/**
 * Understands spoken or typed shop commands in Hindi, Hinglish or English.
 *
 *   "Glamour ko das hazaar UPI se diye"     -> record ₹10,000 to Glamour, UPI, today
 *   "Balaji ka kitna baaki hai?"            -> how much is due to Balaji
 *   "Is hafte kitna dena hai?"              -> what to pay this week
 *
 * Runs on the phone (the ledger lives there), with no AI service: rules,
 * Indian number words and fuzzy, sound-alike matching of supplier names.
 */
import { addDays } from './format.js';

/* ---------- Text normalisation ---------- */

const CONSONANTS = {
  क: 'k', ख: 'kh', ग: 'g', घ: 'gh', ङ: 'n', च: 'ch', छ: 'chh', ज: 'j', झ: 'jh', ञ: 'n',
  ट: 't', ठ: 'th', ड: 'd', ढ: 'dh', ण: 'n', त: 't', थ: 'th', द: 'd', ध: 'dh', न: 'n',
  प: 'p', फ: 'ph', ब: 'b', भ: 'bh', म: 'm', य: 'y', र: 'r', ल: 'l', व: 'v', श: 'sh',
  ष: 'sh', स: 's', ह: 'h', ळ: 'l',
};
const NUKTA_FORMS = { क: 'q', ख: 'kh', ग: 'g', ज: 'z', ड: 'r', ढ: 'rh', फ: 'f' };
const VOWELS = { अ: 'a', आ: 'aa', इ: 'i', ई: 'ee', उ: 'u', ऊ: 'oo', ऋ: 'ri', ए: 'e', ऐ: 'ai', ओ: 'o', औ: 'au', ऑ: 'o' };
const MATRAS = { 'ा': 'aa', 'ि': 'i', 'ी': 'ee', 'ु': 'u', 'ू': 'oo', 'ृ': 'ri', 'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au', 'ॉ': 'o' };
const NUKTA = '़';
const VIRAMA = '्';
const NASAL = { 'ं': 'n', 'ँ': 'n', 'ः': 'h' };

/**
 * Reads the consonant at `i` with what follows it (nukta, matra, virama or the inherent "a").
 * Returns its Latin text, the index of the last character used, and whether it ends on a vowel.
 */
function readConsonant(chars, i, afterVowel) {
  let sound = CONSONANTS[chars[i]];
  let end = i;
  if (chars[end + 1] === NUKTA) {
    sound = NUKTA_FORMS[chars[i]] ?? sound;
    end += 1;
  }
  const next = chars[end + 1];
  if (MATRAS[next]) return { text: sound + MATRAS[next], end: end + 1, vowel: true };
  if (next === VIRAMA) return { text: sound, end: end + 1, vowel: false };
  if (!next || !(CONSONANTS[next] || NASAL[next])) return { text: sound, end, vowel: false };
  // Schwa deletion: vowel + consonant + consonant-with-vowel drops the "a" in between.
  const schwaDeleted = afterVowel && CONSONANTS[next] && Boolean(MATRAS[chars[end + 2]]);
  return schwaDeleted ? { text: sound, end, vowel: false } : { text: `${sound}a`, end, vowel: true };
}

/** Any other character: a vowel, a nasal mark, a Devanagari digit, or Latin text kept as is. */
function readOther(char, afterVowel) {
  if (VOWELS[char]) return { text: VOWELS[char], vowel: true };
  if (NASAL[char]) return { text: NASAL[char], vowel: afterVowel };
  if (char >= '०' && char <= '९') return { text: String(char.charCodeAt(0) - '०'.charCodeAt(0)), vowel: afterVowel };
  if (char === NUKTA) return { text: '', vowel: afterVowel };
  return { text: char, vowel: false };
}

/**
 * Rough phonetic transliteration of Devanagari into Latin letters, with
 * Hindi schwa deletion: the silent "a" is dropped at the end of a word and
 * between a vowel and a consonant-plus-vowel ("कितना" -> "kitna", not "kitana").
 * @param {unknown} text
 * @returns {string}
 */
export function transliterate(text) {
  const chars = [...String(text)];
  let out = '';
  let afterVowel = false;
  for (let i = 0; i < chars.length; i += 1) {
    const read = CONSONANTS[chars[i]] ? readConsonant(chars, i, afterVowel) : { ...readOther(chars[i], afterVowel), end: i };
    out += read.text;
    afterVowel = read.vowel;
    i = read.end;
  }
  return out;
}

/** Lower-case Latin text with ₹ and digit grouping made uniform. */
export function normalizeText(text) {
  return transliterate(text)
    .toLowerCase()
    .replace(/₹\s*/g, ' rs ')
    .replace(/(\d),(?=\d)/g, '$1') // 10,000 -> 10000
    .replace(/aa\b/g, 'a') // "kitnaa", "denaa" -> "kitna", "dena"
    .replace(/[^\p{L}\p{N}.\s]/gu, ' ')
    .replace(/\.(?!\d)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * A sound-alike key: "hazaar", "hazar" and "hajar" all become "hajar",
 * "Hoziri" and "Hosiery" end up one edit apart.
 */
export function phoneticKey(word) {
  return String(word)
    .toLowerCase()
    .replace(/chh/g, 'c')
    .replace(/ch/g, 'c')
    .replace(/sh/g, 's')
    .replace(/ph/g, 'f')
    .replace(/kh/g, 'k')
    .replace(/gh/g, 'g')
    .replace(/th/g, 't')
    .replace(/dh/g, 'd')
    .replace(/bh/g, 'b')
    .replace(/jh/g, 'j')
    .replace(/ck/g, 'k')
    .replace(/z/g, 'j')
    .replace(/w/g, 'v')
    .replace(/q/g, 'k')
    .replace(/x/g, 'ks')
    .replace(/ee|ii/g, 'i')
    .replace(/oo|uu|ou/g, 'u')
    .replace(/au/g, 'o')
    .replace(/(?!^)y/g, 'i')
    .replace(/(.)\1+/g, '$1')
    .replace(/(.)h$/, '$1');
}

export function similarity(a, b) {
  if (a === b) return 1;
  if (!a || !b) return 0;
  const previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    let diagonal = previous[0];
    previous[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const above = previous[j];
      previous[j] = Math.min(previous[j] + 1, previous[j - 1] + 1, diagonal + (a[i - 1] === b[j - 1] ? 0 : 1));
      diagonal = above;
    }
  }
  return 1 - previous[b.length] / Math.max(a.length, b.length);
}

const tokensOf = (text) => normalizeText(text).split(' ').filter(Boolean);

/* ---------- Amounts ---------- */

const UNIT_WORDS = {
  // Hindi / Hinglish (looked up by phonetic key)
  ek: 1, do: 2, teen: 3, tin: 3, char: 4, chaar: 4, paanch: 5, panch: 5, paach: 5, punch: 5,
  chhe: 6, chhah: 6, che: 6, saat: 7, aath: 8, nau: 9, das: 10, dus: 10, gyarah: 11, barah: 12,
  terah: 13, chaudah: 14, pandrah: 15, solah: 16, satrah: 17, atharah: 18, unnis: 19, bees: 20,
  pachchees: 25, pachees: 25, tees: 30, paintees: 35, chalis: 40, chaalis: 40, paintalis: 45,
  pachaas: 50, pachas: 50, saath: 60, sattar: 70, pachattar: 75, assi: 80, nabbe: 90,
  // English
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
  eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60,
  seventy: 70, eighty: 80, ninety: 90,
};
const FRACTIONS = { dhai: 2.5, dhaai: 2.5, dedh: 1.5, derh: 1.5 };
const MODIFIERS = { sava: 0.25, savaa: 0.25, saadhe: 0.5, sadhe: 0.5, saade: 0.5, paune: -0.25 };
const MULTIPLIERS = {
  sau: 100, so: 100, hundred: 100,
  hazaar: 1000, hazar: 1000, hajar: 1000, hajaar: 1000, thousand: 1000, k: 1000, hzr: 1000,
  lakh: 100_000, lac: 100_000, lakhs: 100_000, crore: 10_000_000, karod: 10_000_000, crores: 10_000_000,
};
const CURRENCY = new Set(['rs', 'rupaye', 'rupaiye', 'rupees', 'rupee', 'rupay', 'rupe', 'rupiya', 'rupaya', 'inr']);
// Words that are numbers only when an amount word follows ("do hazaar" yes, "how much do I" no).
const AMBIGUOUS = new Set(['do', 'so', 'saath', 'che', 'tin', 'k']);

const byKey = (table) => Object.fromEntries(Object.entries(table).map(([word, value]) => [phoneticKey(word), value]));
const UNIT_KEYS = byKey(UNIT_WORDS);
const FRACTION_KEYS = byKey(FRACTIONS);
const MODIFIER_KEYS = byKey(MODIFIERS);
const MULTIPLIER_KEYS = byKey(MULTIPLIERS);

const SUFFIX_SCALE = { k: 1000, l: 100_000 };
/** Word tables tried in order, with the kind of part each produces. */
const WORD_TABLES = [
  [MULTIPLIER_KEYS, 'multiplier'],
  [FRACTION_KEYS, 'number'],
  [MODIFIER_KEYS, 'modifier'],
  [UNIT_KEYS, 'number'],
];

/** What one token contributes to an amount: a number, multiplier, modifier, half, or null. */
function classify(token, next) {
  const digits = token.match(/^(\d+(?:\.\d+)?)(k|l)?$/);
  if (digits) return { kind: 'number', value: Number(digits[1]) * (SUFFIX_SCALE[digits[2]] ?? 1) };
  const nextKey = next ? phoneticKey(next) : '';
  const amountFollows = Boolean(MULTIPLIER_KEYS[nextKey] || CURRENCY.has(next) || UNIT_KEYS[nextKey]);
  if (AMBIGUOUS.has(token) && !amountFollows) return null;
  const key = phoneticKey(token);
  const match = WORD_TABLES.find(([table]) => table[key] !== undefined);
  if (match) return { kind: match[1], value: match[0][key] };
  return token === 'half' || token === 'aadha' ? { kind: 'half' } : null;
}

/** Evaluates one run of number words: "sava do hazaar" -> 2250, "twelve thousand five hundred" -> 12500. */
function evaluate(parts) {
  let total = 0;
  let current = 0;
  let modifier = 0;
  for (const part of parts) {
    if (part.kind === 'number') {
      current += part.value + modifier;
      modifier = 0;
    } else if (part.kind === 'modifier') {
      modifier = part.value;
    } else if (part.kind === 'half') {
      current += 0.5;
    } else if (part.kind === 'multiplier') {
      if (part.value === 100) {
        current = (current || 1) * 100;
      } else {
        total += (current || 1) * part.value;
        current = 0;
      }
    }
  }
  return Math.round((total + current) * 100) / 100;
}

/**
 * Finds the rupee amount. With several numbers, prefers one next to a
 * currency word, then one with "hazaar"/"thousand", then the largest.
 */
export function parseAmount(text) {
  const tokens = tokensOf(text);
  const runs = [];
  let run = null;
  tokens.forEach((token, index) => {
    if (token === 'and' && run) return; // "two and a half thousand"
    if (token === 'a' && run && tokens[index + 1] === 'half') return;
    const part = classify(token, tokens[index + 1]);
    if (part) {
      if (!run) run = { parts: [], start: index, end: index };
      run.parts.push(part);
      run.end = index;
    } else if (run) {
      runs.push(run);
      run = null;
    }
  });
  if (run) runs.push(run);

  const candidates = runs
    .filter((r) => r.parts.some((p) => p.kind === 'number' || p.kind === 'multiplier'))
    .map((r) => ({
      value: evaluate(r.parts),
      currency: CURRENCY.has(tokens[r.end + 1]) || CURRENCY.has(tokens[r.start - 1]),
      scaled: r.parts.some((p) => p.kind === 'multiplier'),
      isDate: /^(tarikh|tareekh|tarik|date|th|st|nd|rd)$/.test(tokens[r.end + 1] ?? ''),
    }))
    .filter((c) => c.value > 0 && !c.isDate);
  if (!candidates.length) return null;
  candidates.sort((a, b) => Number(b.currency) - Number(a.currency) || Number(b.scaled) - Number(a.scaled) || b.value - a.value);
  return candidates[0].value;
}

/* ---------- Payment mode and date ---------- */

/** @type {Array<[string, RegExp]>} */
const MODES = [
  ['upi', /\b(upi|u p i|gpay|g pay|google pay|phonepe|phone pe|paytm|bhim|online|qr|scan)\b/],
  ['cheque', /\b(cheque|check|chek|chaque|cheq)\b/],
  ['bank', /\b(neft|rtgs|imps|bank|transfer|account|khate|khaate)\b/],
  ['cash', /\b(cash|kash|kesh|nakad|nakd|nagad|nakat|naqad|haath|hath)\b/],
];

export function parseMode(text) {
  const normal = normalizeText(text);
  return MODES.find(([, pattern]) => pattern.test(normal))?.[0] ?? null;
}

/** "aaj", "kal" (in a payment it means yesterday), "parso", "5 tarikh", "yesterday". */
export function parseDate(text, today) {
  const normal = normalizeText(text);
  if (/\b(parso|parson|day before yesterday)\b/.test(normal)) return addDays(today, -2);
  if (/\b(kal|kaal|yesterday)\b/.test(normal)) return addDays(today, -1);
  if (/\b(aaj|aj|today|abhi)\b/.test(normal)) return today;
  const dayOfMonth = normal.match(/\b(\d{1,2})\s*(tarikh|tareekh|tarik|date|th|st|nd|rd)\b/);
  if (dayOfMonth) {
    const day = Number(dayOfMonth[1]);
    const [year, month, currentDay] = today.split('-').map(Number);
    if (day >= 1 && day <= 31) {
      const monthOffset = day > currentDay ? -1 : 0; // a future day means last month
      const date = new Date(Date.UTC(year, month - 1 + monthOffset, day));
      if (date.getUTCDate() === day) return date.toISOString().slice(0, 10);
    }
  }
  return null;
}

/* ---------- Suppliers ---------- */

const GENERIC = new Set([
  'cosmetics', 'cosmetic', 'hosiery', 'garment', 'garments', 'house', 'traders', 'trader', 'trading',
  'distributors', 'distributor', 'enterprises', 'enterprise', 'agencies', 'agency', 'store', 'stores',
  'mart', 'textiles', 'textile', 'marketing', 'world', 'and', 'co', 'company', 'shree', 'sri', 'shri',
  'new', 'the', 'ms', 'beauty', 'sales', 'brothers', 'bros', 'india', 'and', 'sons', 'centre', 'center',
]);
// Common command words that must never be read as part of a supplier's name.
const COMMAND_WORDS = new Set([
  'ko', 'ka', 'ki', 'ke', 'se', 'ne', 'hai', 'diye', 'diya', 'dia', 'kitna', 'kitne', 'baaki', 'baki', 'rs',
  'paid', 'pay', 'to', 'by', 'how', 'much', 'do', 'i', 'owe', 'is', 'the', 'hafte', 'week', 'upi', 'cash',
  'nakad', 'cheque', 'rupaye', 'rupees', 'hazaar', 'thousand', 'kal', 'aaj', 'dena', 'tak',
  'want', 'need', 'karna', 'karni', 'karne', 'karo', 'kar', 'bhejna', 'bhejne', 'bhejo', 'bhej', 'paytm', 'phonepe',
  'gpay', 'google', 'through', 'via', 'with', 'payment', 'pe', 'de', 'dedo', 'hain', 'rupay', 'rupaye', 'hazar',
]);

/**
 * Finds which supplier the sentence is about. Distinctive words in the name
 * ("Glamour", "Balaji", "Kanpur") carry the match; generic trade words only help.
 */
export function matchSupplier(text, suppliers) {
  const words = tokensOf(text).filter((word) => !COMMAND_WORDS.has(word) && !/^\d/.test(word));
  const keys = words.map(phoneticKey);
  // Also try neighbouring words glued together ("kan pur" -> "kanpur").
  const pairs = keys.slice(1).map((key, i) => keys[i] + key);
  const heard = [...keys, ...pairs];
  const normalText = normalizeText(text);

  const scored = suppliers.map((supplier) => {
    const nameTokens = tokensOf(supplier.name);
    if (nameTokens.length && normalText.includes(nameTokens.join(' '))) return { supplier, score: 2 };
    const distinctive = nameTokens.filter((token) => !GENERIC.has(token));
    const core = distinctive.length ? distinctive : nameTokens;
    const best = (token) => Math.max(0, ...heard.map((key) => similarity(phoneticKey(token), key)));
    const coreScore = core.reduce((sum, token) => sum + (best(token) >= 0.7 ? best(token) : 0), 0) / core.length;
    const genericBonus = nameTokens.filter((t) => GENERIC.has(t) && best(t) >= 0.75).length * 0.1;
    return { supplier, score: coreScore + (coreScore > 0 ? genericBonus : 0) };
  });
  scored.sort((a, b) => b.score - a.score);
  const [first, second] = scored;
  if (!first || first.score < 0.6) return { supplier: null, alternatives: [] };
  const close = scored.filter((s) => s.score >= 0.6 && first.score - s.score < 0.1);
  return {
    supplier: second && first.score - second.score < 0.1 && second.score >= 0.6 ? null : first.supplier,
    alternatives: close.length > 1 ? close.map((s) => s.supplier) : [],
  };
}

/* ---------- New supplier ---------- */

// All matched by sound (phoneticKey), so "सप्लायर", "saplaayar" and "supplier" agree.
const STRONG_ADD_VERBS = [
  'add', 'aid', 'jodo', 'joro', 'jod', 'jor', 'jodiye', 'joriye', 'jodna', 'daalo', 'daal', 'banao',
  'banaao', 'bana', 'banaiye', 'register', 'create',
];
const ADD_VERBS = [...STRONG_ADD_VERBS, 'naya', 'nayi', 'naye', 'new'];
const SUPPLIER_NOUNS = [
  'supplier', 'suppliers', 'saplaayar', 'supplayar', 'party', 'paartee', 'distributor', 'distreebyootar',
  'vyapari', 'vyaapaaree', 'wholesaler', 'dealer', 'deelar', 'vendor', 'seller', 'merchant',
  'dukaan', 'dukan', 'dukandar',
];
// "trader"/"traders" can be either the role ("Trader add karo") or part of a name ("Radha Raman Traders").
const TRADER_WORDS = ['trader', 'traders', 'tredar', 'tredars'];
// Words around a name in "ek naya supplier add karo X ke naam se" that are never part of it.
const FILLERS = [
  'ek', 'a', 'an', 'do', 'dijiye', 'de', 'karo', 'kar', 'kare', 'karna', 'kardo', 'karde', 'kariye', 'kijiye',
  'please', 'plz', 'khata', 'khate', 'khaate', 'account', 'mein', 'me', 'main', 'ko', 'ka', 'ki', 'ke',
  'naam', 'name', 'named', 'called', 'se', 'wala', 'wali', 'vaala', 'hai', 'aur', 'and', 'with',
  'number', 'nambar', 'nanbar', 'numbar', 'phone', 'fon', 'mobile', 'mob', 'whatsapp', 'no',
  'to', 'my', 'list', 'in', 'is', 'the', 'bhi', 'abhi', 'ji', 'sir', 'yaar', 'ok', 'okay', 'haan', 'achha',
];
const NON_SUPPLIER_OBJECTS = /\b(bill|bills|payment|payments|entry|entries|item|items|paisa|paise)\b/;
const MOBILE_PATTERN = /(?:\+?\s*91[\s-]*|0)?[6-9](?:[\s-]*\d){9}(?!\d)/;
const keySet = (words) => new Set(words.map(phoneticKey));
const STRONG_VERB_KEYS = keySet(STRONG_ADD_VERBS);
const VERB_KEYS = keySet(ADD_VERBS);
const NOUN_KEYS = keySet(SUPPLIER_NOUNS);
const TRADER_KEYS = keySet(TRADER_WORDS);
const FILLER_KEYS = new Set([...keySet(FILLERS), ...VERB_KEYS, ...NOUN_KEYS]);
const NAME_KEYS = keySet(['naam', 'nam', 'name']);
const isCoreNoun = (token) => {
  const key = phoneticKey(token);
  return NOUN_KEYS.has(key) || [...NOUN_KEYS].some((noun) => noun.length > 4 && similarity(key, noun) >= 0.75);
};
const isTraderRole = (token) => TRADER_KEYS.has(phoneticKey(token));
const isAnyNoun = (token) => isCoreNoun(token) || isTraderRole(token);
const isFiller = (token) => FILLER_KEYS.has(phoneticKey(token)) || isCoreNoun(token);

// Trade words heard in Devanagari ("ट्रेडर्स" -> "tredars") get their usual English spelling.
const TRADE_WORDS = [
  'Traders', 'Trading', 'Garments', 'Cosmetics', 'Hosiery', 'Enterprises', 'Agency', 'Agencies', 'Store', 'Stores',
  'Sons', 'Brothers', 'Textiles', 'Fashion', 'Collection', 'Emporium', 'Distributors', 'Marketing', 'Sales',
  'Wholesale', 'Mart', 'Centre', 'Corporation', 'Industries', 'Hosiery House', 'Beauty', 'Fabrics', 'Creations',
];
// How common trade words come out of Hindi script, when sound-alike matching is not enough.
const HINDI_TRADE_SPELLINGS = Object.fromEntries(
  [['hojree', 'Hosiery'], ['hojaree', 'Hosiery'], ['hauzaree', 'Hosiery'], ['kapda', 'Kapda'], ['vastr', 'Vastra'],
    ['bhandaar', 'Bhandar'], ['kendr', 'Kendra']].map(([heard, word]) => [phoneticKey(heard), word]),
);
function displayWord(word, fromDevanagari) {
  const key = phoneticKey(word);
  // Hindi script spellings drift further from English; a typed or English-heard word
  // only snaps on a one-letter slip ("Praders" -> "Traders").
  const close = fromDevanagari ? (key.length >= 6 ? 0.7 : 0.8) : 0.84;
  const trade = (fromDevanagari ? HINDI_TRADE_SPELLINGS[key] : null)
    ?? TRADE_WORDS.find((w) => similarity(phoneticKey(w.toLowerCase()), key) >= close);
  if (trade) return trade;
  if (fromDevanagari) word = word.replace(/aa/g, 'a'); // "raadha" -> "Radha", "shyaam" -> "Shyam"
  return word.charAt(0).toUpperCase() + word.slice(1);
}

/** An Indian mobile number spoken or typed inside a sentence, as "91XXXXXXXXXX". */
export function findMobile(text) {
  const match = String(text).match(MOBILE_PATTERN);
  if (!match) return null;
  const digits = match[0].replace(/\D/g, '').replace(/^(91|0)(?=[6-9]\d{9}$)/, '');
  return /^[6-9]\d{9}$/.test(digits) ? `91${digits}` : null;
}

/** Takes name words walking away from `start`, skipping leading fillers, stopping at the next one. */
function nameRun(tokens, start, step) {
  const run = [];
  for (let i = start; i >= 0 && i < tokens.length; i += step) {
    if (isFiller(tokens[i])) {
      if (run.length) break;
      continue;
    }
    run.push(i);
  }
  return step < 0 ? run.reverse() : run;
}

/**
 * Reads a "new supplier" command, or returns null:
 *   "एक नया supplier add करो राधा रमन traders के नाम से"
 *   "Priye Darshan ke naam se Trader add karo"
 *   "Radha Raman Traders naam se naya party banao"
 *   "add new supplier Radha Raman Traders, number 98765 43210"
 *   "Priye Darshan ko add karo"
 */
export function parseNewSupplier(text) {
  const raw = String(text ?? '');
  const phone = findMobile(raw);
  // Strip any spoken mobile number before extracting name tokens or checking amounts.
  const withoutPhone = phone ? raw.replace(MOBILE_PATTERN, ' ') : raw;
  const source = withoutPhone.split(/\s+/).flatMap((word) => {
    const parts = normalizeText(word).split(' ').filter(Boolean);
    return parts.map((part) => ({ part, devanagari: /[ऀ-ॿ]/.test(word) }));
  });
  const tokens = source.map((t) => t.part);
  const keys = tokens.map(phoneticKey);
  if (!isAddSupplierCommand(tokens, keys, withoutPhone)) return null;
  const picked = pickNameTokens(tokens, keys);
  const name = picked.slice(0, 6).map((i) => displayWord(tokens[i], source[i].devanagari)).join(' ');
  return { name, phone };
}

/**
 * An explicit verb + supplier/trader noun, OR a standalone strong add verb ("Add Priye Darshan")
 * as long as the sentence does not look like a bill, payment or amount entry.
 */
function isAddSupplierCommand(tokens, keys, text) {
  if (keys.some((key) => VERB_KEYS.has(key)) && tokens.some(isAnyNoun)) return true;
  if (!keys.some((key) => STRONG_VERB_KEYS.has(key))) return false;
  const normal = normalizeText(text);
  return !NON_SUPPLIER_OBJECTS.test(normal) && !PAY_WORDS.test(normal) && parseAmount(text) === null;
}

/**
 * Finds the name next to the first anchor that has one, trying in order:
 * "X ke naam se" / "naam X" (before, then after), "named X" (after),
 * the supplier noun, then the add verb (after, then before).
 */
function pickNameTokens(tokens, keys) {
  const coreNoun = tokens.findIndex(isCoreNoun);
  const traderRole = tokens.findIndex((t) => phoneticKey(t) === phoneticKey('trader') || t === 'tredar');
  const anchors = [
    [keys.findIndex((key) => NAME_KEYS.has(key)), [-1, 1]],
    [tokens.findIndex((token) => token === 'named' || token === 'called'), [1]],
    [coreNoun >= 0 ? coreNoun : traderRole, [1, -1]],
    [keys.findIndex((key) => STRONG_VERB_KEYS.has(key)), [1, -1]],
  ];
  for (const [anchor, steps] of anchors) {
    if (anchor < 0) continue;
    for (const step of steps) {
      const run = nameRun(tokens, anchor + step, step);
      if (run.length) return run;
    }
  }
  return [];
}

/* ---------- Intent ---------- */

const PAY_WORDS =
  /\b(diye|diya|dia|dya|diyaa|diyo|dedo|de diye|paid|pay|payment|gave|given|bheje|bheja|bhej|bheji|transfer|transferred|jama|chukaye|chukaya|chuka|clear|send|sent|kiye|kiya|daale|dale)\b/;
const QUESTION = /\b(kitna|kitne|kitni|how|kya|kab|kis|kaun|kiska|kiske|which|who|what|when|batao|bataiye|bata|tell)\b|\?/;
const WEEK = /\b(hafte|hafta|haftah|haphte|haphta|week|weekly|saptah)\b/;
const PAID_TILL = /\b(kab tak|paid till|till when|kis date|kahan tak|tak ka)\b/;
const LAST_PAYMENT = /\b(last payment|aakhri|akhri|pichla|pichli|last time|last paid|previous payment)\b/;
const TOP = /\b(sabse zyada|sabse jyada|sabse jada|most|highest|biggest|maximum)\b/;
const TOTAL = /\b(total|kul|sab|sabka|sabko|overall|all|poora|pura)\b/;
const WANT_TO_PAY = new RegExp(
  [
    'want to pay', 'wanna pay', 'need to pay', 'have to pay', 'going to pay', 'like to pay', 'make a payment',
    'pay karna', 'pay karni', 'pay karne', 'pay karo', 'pay kar do', 'pay kardo', 'pay kar de', 'pay kariye',
    'pe karna', 'pe karni', 'pe karo', 'pe kar do', 'pe kardo', 'payment karna', 'payment karni', 'payment karo',
    'payment kar do', 'bhejna', 'bhejni', 'bhejne', 'bhejo', 'bhej do', 'bhejdo', 'bhej de', 'bhejiye',
    'dena hai', 'dene hai', 'dene hain', 'de do', 'dedo', 'chukana', 'chuka do', 'transfer karo', 'transfer kar do',
  ].map((phrase) => `\\b${phrase}\\b`).join('|') + '|^pay\\b|^send\\b',
);

/** @type {Array<[string, RegExp]>} */
const UPI_APPS = [
  ['phonepe', /\b(phonepe|phone pe|phonpe|fonpe|phone pay|fone pe)\b/],
  ['gpay', /\b(gpay|g pay|google pay|googlepay|gugal pe|google pe|tez)\b/],
  ['paytm', /\b(paytm|pay tm|petm|paytiem|pe tm|ptm|p tm|pe teem)\b/],
  ['bhim', /\b(bhim)\b/],
];

/** Which UPI app the shopkeeper named, if any: "Paytm se", "PhonePe kar do". */
export function parseUpiApp(text) {
  const normal = normalizeText(text);
  return UPI_APPS.find(([, pattern]) => pattern.test(normal))?.[0] ?? null;
}

const HINGLISH = /\b(ko|ka|ki|ke|hai|diye|diya|kitna|se|baaki|baki|hazaar|hazar|nakad|aaj|kal|dena|hafte|kab|kya)\b/;

/** Everything the intent rules below read, worked out once per sentence. */
function readSentence(text, { suppliers, today, currentSupplierKey }) {
  const normal = normalizeText(text);
  const amount = parseAmount(text);
  const mode = parseMode(text);
  const match = matchSupplier(text, suppliers);
  const fallback = suppliers.find((s) => s.key === currentSupplierKey) ?? null;
  const supplier = match.supplier ?? (match.alternatives.length ? null : fallback);
  const language = HINGLISH.test(normal) || /[ऀ-ॿ]/.test(text) ? 'hi' : 'en';
  return {
    text, normal, amount, mode, match, supplier, suppliers, today,
    isQuestion: QUESTION.test(normal) && !(amount && PAY_WORDS.test(normal) && !/\?/.test(text)),
    base: { language, supplier, alternatives: match.alternatives, amount, mode, transcript: text },
  };
}

function addSupplierIntent({ text, suppliers, base }) {
  const newSupplier = parseNewSupplier(text);
  if (!newSupplier) return null;
  const key = tokensOf(newSupplier.name).join(' ');
  const existing = key ? suppliers.find((s) => tokensOf(s.name).join(' ') === key) ?? null : null;
  // A near-identical name is probably the same supplier misheard; say so before adding a duplicate.
  const similar = key && !existing ? matchSupplier(newSupplier.name, suppliers).supplier : null;
  return {
    ...base, intent: 'add_supplier', supplier: existing, newSupplier, existing, similar,
    missing: newSupplier.name ? [] : ['name'],
  };
}

// "I want to pay 2000 to Radha Raman" / "Radha Raman ko 2000 bhejne hain": a payment still
// to be made. It opens the pay screen; "diye" / "paid" (already handed over) only records it.
function makePaymentIntent({ text, normal, amount, mode, supplier, today, base }) {
  if (!(amount && WANT_TO_PAY.test(normal) && !/\b(kitna|kitne|kitni|how much)\b/.test(normal))) return null;
  return {
    ...base,
    intent: 'make_payment',
    date: today,
    mode: parseUpiApp(text) ? 'upi' : mode, // null: the pay screen asks cash or UPI
    upiApp: parseUpiApp(text),
    missing: supplier ? [] : ['supplier'],
  };
}

function recordPaymentIntent({ text, normal, amount, mode, supplier, isQuestion, today, base }) {
  if (isQuestion || !amount || !(PAY_WORDS.test(normal) || mode || supplier)) return null;
  const missing = supplier ? [] : ['supplier'];
  return { ...base, intent: 'record_payment', date: parseDate(text, today) ?? today, mode: mode ?? 'cash', missing };
}

const OWES = /\b(baaki|baki|bacha|owe|due|dues|balance|outstanding|udhaar|udhar|pending|dena)\b/;

function dueQuestionIntent({ normal, match, supplier, isQuestion, base }) {
  if (!(isQuestion || OWES.test(normal))) return null;
  if (TOP.test(normal)) return { ...base, intent: 'top_due' };
  if (WEEK.test(normal) && !match.supplier) return { ...base, intent: 'week_due' };
  if (TOTAL.test(normal) && !match.supplier) return { ...base, intent: 'total_due' };
  if (!supplier) return { ...base, intent: 'total_due' };
  if (LAST_PAYMENT.test(normal)) return { ...base, intent: 'last_payment' };
  if (PAID_TILL.test(normal)) return { ...base, intent: 'paid_till' };
  return { ...base, intent: 'supplier_due' };
}

/**
 * Turns a sentence into an intent:
 *   add_supplier | record_payment | supplier_due | paid_till | last_payment | week_due | total_due | top_due | unknown
 * `currentSupplierKey` fills in the supplier when the shopkeeper is already on that page.
 * The rules run in order and the first one that fits wins.
 */
export function understand(text, { suppliers = [], today, currentSupplierKey = null }) {
  const sentence = readSentence(text, { suppliers, today, currentSupplierKey });
  if (!sentence.normal) return { ...sentence.base, intent: 'unknown' };
  return (
    addSupplierIntent(sentence) ??
    makePaymentIntent(sentence) ??
    recordPaymentIntent(sentence) ??
    dueQuestionIntent(sentence) ?? { ...sentence.base, intent: 'unknown' }
  );
}
