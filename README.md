# Hisaab (हिसाब): a digital bahi-khata for small shops

**Track: MSME Growth & Productivity (with Financial Inclusion)**

**Live app: <https://hisaab-madedigital.vercel.app>** (sign in with Google; the first load after a quiet spell takes a few seconds while the server wakes up)

Every evening, millions of small shopkeepers in India copy supplier bills by hand into a ledger (*bahi-khata*).
They do it to answer three questions:

1. *How much do I owe each supplier?*
2. *Up to which date have I paid them?*
3. *Am I being overcharged?*

**Hisaab answers all three from a phone photo of the bill**, and lets the shopkeeper pay and record payments by voice in Hindi, Hinglish or English.

> **Hisaab doesn't just record your bills. It audits them.** It checks every bill's maths, cross-checks what the
> supplier claims you owe against your own khata (*khata milan*), watches their prices, learns each supplier's bill
> layout from your corrections, and tells you where money may be leaking.

> Built from a real shop: a cosmetics and hosiery store where the owner pays each supplier a rounded
> amount every week (bills of ₹5,691 + ₹2,479 + ₹1,768 get one ₹10,000 payment) and tracks "paid till" dates in a paper ledger.
> Its real supplier bills (for example a Marg ERP invoice with MRP, discount % and net-rate columns) are what the scanner is tuned on.

**No external AI API is used.** Bill reading (OCR + parser) and speech-to-text (Whisper) run on our own server
from open-source models. Firebase is used only for Google sign-in and storing each shopkeeper's own data.

---

## Who it's for

Hisaab is for the owner of a small wholesale-buying shop (cloth, cosmetics, kirana, hardware) who buys on credit from several suppliers, keeps a paper *bahi-khata*, and is more comfortable speaking Hindi or Hinglish than typing English. They have no accountant, so nobody checks the supplier's bills for them.

**The problem in one line:** a shop that cannot see what it owes, what it has paid, and whether the supplier's bill is right quietly loses money every month.

## How it decides

Hisaab decides what to do from the situation in front of it:

| Situation | What Hisaab decides |
|---|---|
| A bill photo arrives | Straightens it, reads it, then **checks the bill's own arithmetic**. A low-confidence reading is shown for correction, never saved silently. |
| The supplier prints MRP, discount % and net rate | Reads the net rate as what the shop pays and drops a discount % unless the maths confirms it. |
| A payment is made | Settles bills **oldest first** and gives a "paid till" date. A rounded weekly payment keeps its extra as advance. |
| The supplier's balance differs from the khata | Explains the likely reason (for example an unrecorded UPI payment) instead of just showing a gap. |
| A rate rises, or another supplier is cheaper | Flags it as "worth checking", not as an accusation. |
| The shopkeeper speaks | Understands Hindi, Hinglish or English, shows a **confirm card**, and only saves after one tap. |
| A new supplier's bill layout is unfamiliar | Learns its column layout from the shopkeeper's corrections and reuses it next time. |
| The server is unreachable | Everything except scanning and voice keeps working offline. |

## Limits

- Bills are mostly Indian GST or wholesale invoices (Marg, Tally, dot-matrix), photographed on a phone.
- Amounts are kept in whole paise to avoid rounding drift. Currency is INR only.
- The OCR and parser are tuned on a real shop's bills plus **synthetic** bills; the accuracy table below says which is which. Handwritten bills are not supported.
- Voice works best in a quiet shop with one speaker. Every voice action needs a confirm tap, so a mis-heard number is caught before it is saved.
- Hisaab flags what looks wrong; it does not prove a supplier overcharged, and it is not an accounting or GST-filing tool.
- The public demo runs with open access (capped, see [SECURITY.md](SECURITY.md)); real use should turn on Google sign-in.

---

## Contents
- [Who it's for](#who-its-for) · [How it decides](#how-it-decides) · [Limits](#limits)
- [What it does](#what-it-does)
- [Architecture](#architecture)
- [How a bill is read](#how-a-bill-is-read)
- [Hisaab audit: khata milan, price watch, learning](#hisaab-audit-khata-milan-price-watch-learning)
- [Shop knowledge (Google's Open Knowledge Format)](#shop-knowledge-googles-open-knowledge-format)
- [How voice works](#how-voice-works)
- [How payments are settled](#how-payments-are-settled)
- [Sign-in and data sync](#sign-in-and-data-sync)
- [Measured accuracy](#measured-accuracy)
- [Security](#security) · [Accessibility](#accessibility) · [Efficiency](#efficiency) · [Testing](#testing)
- [Project layout](#project-layout) · [Run locally](#run-locally) · [Deploy](#deploy-google-cloud-run)

---

## What it does

| Problem in the paper ledger | Hisaab |
|---|---|
| Copying every bill by hand | **Snap a photo.** The self-hosted OCR pipeline reads supplier, GSTIN, phone, bill no., date, items, GST and total. The shopkeeper checks it on a review screen before anything is saved. |
| Wholesale bills priced as "MRP less discount" (Marg ERP and similar) | Reads **Rate (MRP)**, **DIS %**, **N.RATE (net rate)** and **Qty** into the right fields, and knows GST is already inside the amounts, so nothing is counted twice. Sideways or upside-down photos are turned upright first. |
| Weekly lump-sum payments are hard to match to bills | Payments are applied **oldest bill first**, giving a **"paid till" date** per supplier. |
| "How much should I pay this week?" | **Weekly payment helper**: clears bills up to a date, rounded the way shopkeepers pay (₹9,938 → ₹10,000), with the extra kept as advance. |
| Overcharges slip through | **Bill checks**: qty × rate errors, wrong totals, duplicate bills, and **rate increases** against the supplier's last bill. |
| No time to type payments | **Bol ke hisaab (voice)**: say *"Glamour ko das hazaar UPI se diye"* and confirm with one tap. Ask *"Balaji ka kitna baaki hai?"* and get the answer in Hinglish. |
| New supplier walks in | **Add by voice**: *"एक नया supplier add करो राधा रमन traders के नाम से"* → a confirm card (name + WhatsApp number), then *"Payment likho?"*. |
| Paying is a separate chore from writing it down | **Pay by voice**: *"Radha Raman ko 2000 Paytm se bhejne hain"* opens the pay screen showing which bills it clears. **Cash** saves in one tap; **UPI** opens PhonePe, Google Pay, Paytm or the phone's UPI app chooser with the amount filled in. |
| Supplier needs to know you paid | **One-tap WhatsApp note straight into the supplier's chat.** The number is picked from contacts (only the chosen contact is shared), typed, or read off the bill's letterhead. |
| A new phone, or a lost one | **Sign in with Google.** The khata lives in the shopkeeper's own Firestore account, works offline in the shop and syncs when the network is back. |
| The supplier's account and yours drift apart | **Khata milan**: many bills print the supplier's own figure ("PREV.BAL ₹4,361 · TOTAL O/S ₹9,387"). Hisaab compares it with your khata and explains a gap: *"Your ₹1,752 UPI payment on 11 Nov is probably not credited in their account."* |
| Prices creep up unnoticed | **Price watch**: rate rises from the same supplier, the same item cheaper from another supplier, and your margin on MRP items. A home-screen card adds it up: *"₹2,188 worth checking this month"*. |
| Every supplier's bill software is different | **Saves each new supplier's bill format automatically** from their first bill, and **learns from corrections** ("N.R." was the net rate), so their next bill is read right, even when none of its headings are in the shared vocabulary. The format lives in the shop's own account. |
| OCR slips on item names | **Learns the shop's catalogue**: scanned names snap to items already saved ("348" → "34B"), so accuracy improves with use. |
| English menus are hard to read | **The whole app in English, हिन्दी or Hinglish**, chosen from the language button. Every screen, button, message and spoken reply changes with it. |
| Small text, glare in the shop | **Calm, flat design** with three text sizes, and a **light and dark theme** switched by pulling the lamp cord at the top of the screen. |
| Talking to a form feels odd | **A talking orb**: the voice button raises an orb that listens, shows what it heard, and says the answer out loud, pulsing as it speaks. |
| A laptop at the counter | **Laptop layout**: a side menu, the khata and the voice panel side by side, and bills uploaded or dragged in with the photo shown next to the items. |

---

## Architecture

```mermaid
flowchart LR
    subgraph Phone["Shopkeeper's phone (PWA, works offline)"]
        UI["Screens<br/>khata · scan · pay · voice"]
        Logic["On-device logic<br/>ledger · checks · intent parser"]
        Local[("Local copy<br/>localStorage")]
        UI --> Logic --> Local
    end

    subgraph Server["Our FastAPI server in Docker (a Vercel function, Cloud Run or any container host); stores nothing"]
        API["API + security layer<br/>token check · rate limits · CSP"]
        OCR["Bill reader<br/>PP-OCRv6 + parser + self-check"]
        STT["Speech-to-text<br/>Whisper base / small"]
        API --> OCR
        API --> STT
    end

    subgraph Firebase["Firebase (free Spark plan)"]
        Auth["Authentication<br/>Google sign-in"]
        DB[("Firestore<br/>users/{uid}/...")]
    end

    UI -- "bill photo / voice clip<br/>+ ID token" --> API
    UI -- "Google sign-in" --> Auth
    Local <-- "live two-way sync" --> DB
    UI -. "wa.me link" .-> WA["WhatsApp chat<br/>with the supplier"]
    UI -. "upi:// link" .-> UPI["PhonePe / GPay / Paytm"]
```

- **The phone does the bookkeeping.** Ledger maths, checks and voice-command understanding all run on the phone, so the khata opens instantly and works offline.
- **The server does the heavy AI work** (OCR and speech) with open-source models baked into the container image. It keeps no state, so the host can scale it to zero.
- **Firestore holds each shopkeeper's data** under their own user id, protected by [security rules](firestore.rules).

---

## How a bill is read

```mermaid
flowchart TD
    A["📷 Photo<br/>(in-app camera or gallery)"] --> B["Resize + even out lighting<br/>(CLAHE)"]
    B --> C{"Text running<br/>sideways?"}
    C -- yes --> D["Rotate 90°, keep the turn<br/>the OCR reads best"]
    C -- no --> E
    D --> E["OCR: PaddleOCR PP-OCRv6<br/>on ONNX Runtime"]
    E --> F["Layout: estimate tilt,<br/>straighten, rebuild rows"]
    F --> G["Parser: header → columns → items<br/>totals block · GSTIN · bill no. · date · phone"]
    G --> H["Self-check: does the bill add up?<br/>qty × rate · items vs total · GST in or out"]
    H --> I["Review screen with confidence<br/>+ plain-language notes"]
    I --> J["Shopkeeper confirms → saved"]
```

Domain knowledge built into the parser:
- **Column vocabulary of Indian billing software**: `Qty`, `Rate`, `N.RATE` (net rate), `MRP`, `DIS` (discount %), `SCH` (scheme %), `HSN`, `GST`, `Amount`. When both a rate and a net rate are printed, the net rate is what the shop pays and the rate is the MRP. A discount % is kept only if the bill's arithmetic confirms it (MRP × (1 − DIS%) ≈ net rate).
- **Which totals reading is right** is decided by arithmetic. On MRP-based bills, items + round-off = grand total and the GST is already inside, so the "Sub Total" and "1st Discount" lines are not applied again.
- **GSTIN checksum** (official mod-36 algorithm) verifies the GSTIN and repairs OCR look-alikes by position (O↔0, Z↔2).
- Indian number formats (`1,23,456.00`), OCR misreads (`1.275.00`, `21-0ct-2026`, `COST 0 2.5%` for `CGST @ 2.5%`), and ignoring "previous balance" lines.
- **Tilted photos**: totals labels and amounts are paired by order, which survives perspective; quantities that sit hard against the description column are moved to the Qty column.

Example: a real Marg ERP invoice from one of the shop's suppliers (photographed sideways; supplier details changed here) is read completely, with high confidence:

| Qty | Item | MRP | Disc % | Net rate | Amount |
|---|---|---|---|---|---|
| 2 | FYC Korean Glass Bleach 270 gm | 499 | 45 | 274.45 | 548.90 |
| 2 | FYC R Glow Pop Boba Cream 50 gm | 1,099 | 40 | 659.40 | 1,318.80 |
| … | 3 more items | | | | |
| | **Items ₹5,026.35 − round-off ₹0.35 = Grand total ₹5,026** (GST ₹766.76 included) | | | | |

---

## Hisaab audit: khata milan, price watch, learning

**Khata milan** compares the supplier's printed balance with your khata at the moment of that bill:

```mermaid
flowchart TD
    B["Scanned bill shows<br/>PREV.BAL (or TOTAL O/S − this bill)"] --> Q{"Any earlier bills or<br/>payments in Hisaab?"}
    Q -- no --> O["History from before Hisaab<br/>→ offer it as the opening balance"]
    Q -- yes --> C["Your khata before the bill =<br/>earlier bills − payments up to that date"]
    C --> D{"Their figure − yours"}
    D -- "within ₹1" --> M["✓ Matches"]
    D -- "they say more" --> H["Find a payment of exactly that amount<br/>→ 'probably not credited'"]
    D -- "they say less" --> L["Find a bill of exactly that amount<br/>→ 'missing on their side, or entered twice here'"]
```

**Price watch** looks at the last 90 days: the latest rate against the previous one from the same supplier, each
item's latest rate against the cheapest other supplier, and the margin `(MRP − net rate) ÷ MRP` (only on bills where
both include GST, so they compare fairly). **Money found** adds up the last 30 days: overcharged lines, rate rises,
possible savings and balance gaps. It is shown as "worth checking", never as certain loss, and nothing in the khata is
changed automatically.

**Learning each supplier's layout** closes the loop between the shopkeeper's corrections and the parser:

```mermaid
sequenceDiagram
    actor S as Shopkeeper
    participant P as Phone (Hisaab)
    participant A as Our server (parser)

    P->>A: Bill photo
    A-->>P: Items + the table as read<br/>(headers, kinds, cells per column)
    Note over P: "N.R." column unknown → the MRP was taken as the rate
    S->>P: Fixes the rates, saves
    P->>P: Which printed column holds the saved rates? → "N.R." = net rate<br/>stored with the supplier (their GSTIN) in the shop's own account
    P->>A: Next bill from them + the learned layouts
    A->>A: Match by GSTIN or name → apply "N.R." = net rate
    A-->>P: Rates read right, "read with the layout learned from your earlier bills"
```

A column is learned only when it explains at least 80% of the saved lines, never from a one-line bill, and never when
it fits two fields equally. The server validates every layout it receives and stores none. All three features are
written up as concepts in the knowledge bundle ([khata milan](knowledge/rules/khata-milan.md),
[price watch](knowledge/rules/price-watch.md), [layout learning](knowledge/rules/layout-learning.md)).

**Try it:** tap *Try a sample shop*. The home card shows ₹2,188 worth checking, Radha Raman Traders' latest bill
leaves out a ₹1,752 UPI payment, Glamour's kajal is ₹9 dearer than Radha Raman's, and Radha Raman's page shows the bill
layout Hisaab learned for them.

## Shop knowledge (Google's Open Knowledge Format)

What the app knows about Indian supplier bills and shop speech is kept in [`knowledge/`](knowledge/), a bundle in
Google's [Open Knowledge Format](https://github.com/open-knowledge-format/open-knowledge-format) (OKF v0.3):
one Markdown file per concept, with a small YAML header. People, the code and AI tools all read the same files.

```mermaid
flowchart LR
    subgraph K["knowledge/ (OKF v0.3 bundle)"]
        C["bill-columns/<br/>Qty · N.RATE · MRP · DIS · SCH …"]
        S["billing-software/<br/>Marg ERP layout"]
        R["rules/<br/>GST included · totals · GSTIN · oldest bill first"]
        V["voice/<br/>amounts · modes · UPI apps · dates"]
        E["examples/<br/>Sample Cosmetics Wholesale invoice"]
    end
    C -- "loaded at start-up" --> P["Bill parser<br/>(app/knowledge.py)"]
    V -- "every example row checked" --> J["Voice parser tests<br/>(tests/js/knowledge.test.js)"]
    C -- "every alias checked" --> T["Python tests<br/>(tests/python/test_knowledge.py)"]
    E -. "source of" .-> C
    E -. "source of" .-> R
```

- **The parser runs on it.** Which header words mean *Qty*, *Net rate*, *MRP* or *Disc %* is read from
  `knowledge/bill-columns/` when the server starts. Teaching Hisaab a new supplier's column header means adding
  one word to a Markdown file, not editing code. Switching to the bundle changed nothing measurable: all 98 header
  variants tested classify exactly as before, and accuracy on the 60-bill set is unchanged.
- **The knowledge can't drift from the code.** Tests check that the bundle follows the OKF v0.3 spec (frontmatter,
  links, timestamps, actors), that every header alias is recognised as its column, and that every example row in
  the voice concepts (*"dhai hazaar"* → 2,500, *"PTM se"* → Paytm, *"kal"* → yesterday) is understood by the phone's
  command parser.
- **Trust is recorded honestly.** Each concept lists its sources (e.g. the real sample invoice) and is marked
  `verified` by `process:hisaab-tests`, the machine-confirmed tier. When the shopkeeper confirms a concept, adding a
  `human:` entry raises it to human-reviewed, as the spec defines.

## How voice works

```mermaid
sequenceDiagram
    actor S as Shopkeeper
    participant P as Phone (Hisaab)
    participant W as Our server (Whisper)

    S->>P: Tap mic, speak<br/>"Glamour ko das hazaar UPI se diye"
    loop every few seconds while speaking
        P->>W: audio so far (fast model)
        W-->>P: live caption
    end
    P->>P: Pause detected → stop recording
    P->>W: full clip (fast model, prompted with supplier names)
    W-->>P: transcript
    P->>P: Understand: supplier · amount · mode · date · intent
    P-->>S: Confirm card: Glamour Cosmetics · ₹10,000 · UPI · today
    P->>W: same clip (accurate model)
    W-->>P: second transcript
    P-->>S: "✓ Double-checked" (or corrects the card)
    S->>P: Tap Save → khata, totals and "paid till" update
```

- **Speech-to-text & TTS:** OpenAI's open-source Whisper models (MIT licence; `base` by default for both live captions and the final read; `large-v3-turbo` with beam search and shop hotwords is available on hosts with 4 GB or more) via faster-whisper, plus **Kokoro-82M** (Apache-2.0) via kokoro-onnx for natural Hinglish and English voice replies—all int8 on CPU on our server. No audio is stored and no third-party API is called.
- **Prompting the speech model:** Whisper accepts an initial prompt. We send the shop's own supplier names plus example Hinglish payment sentences, which steers spelling *and script*:

  | Spoken (Hindi) | Without prompt | With our prompt |
  |---|---|---|
  | ग्लैमर कॉस्मेटिक्स को दस हज़ार रुपये यूपीआई से दिए | `Glammer Cosmetics Co.Dars HR Rupel UPICEDIA` | `Glamour Cosmetics ko das hazaar rupaye UPI se diye.` |
  | बालाजी होज़री को पाँच हज़ार नकद दिए | `BALA Ji Hojri Kopan Chhajarna Kaddriye.` | `Balaji Hosiery ko paanch hazaar nakad diye.` |

- **Understanding the command (on the phone, no AI service):** Devanagari transliteration with Hindi schwa deletion; Indian number words (*das hazaar*, *dhai hazaar* = 2,500, *sava do hazaar* = 2,250, *1.5 lakh*); payment modes and UPI apps (*UPI se, nakad, cheque, PhonePe, Paytm*); dates (*aaj, kal, parso, 5 tarikh*); and sound-alike matching of supplier names (*"Balaji Hojri"* → Shree Balaji Hosiery). Replies come back in the language they were asked in, or always in हिन्दी or Hinglish when that is the app's language.
- **Intents:** record a payment · open the pay screen · add a supplier · ask what is due (one supplier, this week, everyone).
- **Measured:** 9 spoken test commands (Hindi, Hinglish, Indian English): the accurate pass got **9/9** fully right; the fast pass got 8/9.
- **Safety:** nothing is saved from speech alone. The confirm card shows every field, and the double-check never overwrites anything the user has edited.

---

## How payments are settled

A payment is applied to the **oldest unpaid bill first**: the same way shopkeepers think about "paid till".
All money maths is done in integer paise, so there are no rounding errors.

```mermaid
flowchart LR
    Pay["Pay ₹2,000 to<br/>Radha Raman Traders"] --> B1
    B1["20 Nov bill ₹1,768<br/>✓ cleared"] --> B2
    B2["24 Nov bill ₹2,479<br/>₹232 paid · ₹2,247 still due"] --> B3
    B3["27 Nov bill ₹5,691<br/>waiting"]
    style B1 fill:#1d6b40,color:#fff
    style B2 fill:#7f4f00,color:#fff
```

Paying by UPI from the pay screen:

```mermaid
sequenceDiagram
    actor S as Shopkeeper
    participant H as Hisaab
    participant U as UPI app (PhonePe / GPay / Paytm)
    participant W as WhatsApp

    S->>H: "Radha Raman ko 2000 Paytm se bhejne hain"
    H-->>S: Pay screen: which bills ₹2,000 clears
    S->>H: Pay ₹2,000 by UPI
    H->>H: Remember the pending payment (survives a reload)
    H->>U: upi://pay link with payee, amount and note
    S->>U: Approve with UPI PIN
    U-->>S: back to Hisaab
    H-->>S: "Did it go through?" (+ optional UPI ref no.)
    S->>H: Yes
    H->>H: Save the payment, update "paid till"
    H->>W: Ready message straight into the supplier's chat
```

UPI apps don't report results back to websites, so the shopkeeper confirms the payment. That is also why nothing is recorded until they do.

---

## Sign-in and data sync

```mermaid
sequenceDiagram
    actor S as Shopkeeper
    participant P as Phone (Hisaab)
    participant A as Firebase Auth
    participant F as Firestore
    participant API as Our server

    S->>P: Open the app
    P-->>S: Sign-in screen
    S->>A: Continue with Google
    A-->>P: Signed in (user id + ID token)
    P->>P: Load this account's copy on the phone (instant)
    P->>F: Upload bills made before sign-in (first time only)
    F-->>P: Live listeners: bills · payments · suppliers
    S->>P: Save a bill
    P->>F: Write (queued while offline, sent when back online)
    S->>P: Scan a bill
    P->>API: Photo + Authorization header (Bearer ID token)
    API->>API: Verify token signature, project, issuer, expiry
    API-->>P: Bill details
```

Firestore data model (each user can only reach their own branch):

```mermaid
erDiagram
    USER ||--o{ BILL : has
    USER ||--o{ PAYMENT : has
    USER ||--o{ SUPPLIER : has
    SUPPLIER ||--o{ BILL : "matched by name"
    SUPPLIER ||--o{ PAYMENT : "matched by name"
    USER {
        string uid "Firebase user id"
        string provider
        timestamp lastSignInAt
    }
    BILL {
        string id
        string supplierName
        string billNumber
        date billDate
        array items "name, qty, rate, mrp, discountPct, amount"
        number tax
        bool taxIncluded
        number total
    }
    PAYMENT {
        string id
        string supplierName
        number amount
        date date
        string mode "cash / upi / cheque / bank"
        string note "UPI ref no."
    }
    SUPPLIER {
        string key
        string name
        string phone "WhatsApp"
        string upi "UPI ID"
    }
```

---

## Measured accuracy

**Real supplier bills from the shop** (5 photos: Marg ERP ×2, Tally, a dot-matrix retail invoice and one more; folded,
sideways, with other bills at the edge of the photo). Answers were checked by hand; the photos stay private.

| | Before tuning on real bills | Now |
|---|---|---|
| Supplier name | 20% | **100%** |
| Bill number | 60% | **100%** |
| Total, subtotal, GST, round-off | 40–80% | **100%** |
| Item lines (precision / recall) | 22% / 23% | **100% / 100%** |
| Bills read perfectly | 20% | **80%** (the miss: a GSTIN and phone printed on a sharp fold the OCR cannot see) |

**Photo size matters.** The same five bills, resized: with the self-checked second reading, every item line is
read right from about 2,000 px up, so the app resizes uploads to 2,000 px (matching the server's `MAX_SIDE`) and its camera takes a
full-resolution still.

| Photo sent (long side) | Item lines right, before | With the second reading |
|---|---|---|
| 1,600 px (the old upload size) | 68% | **100%** |
| 2,000 px | 91% | **100%** |
| 2,400 px (the new upload size) | 96% | **100%** |

What changed is written up in the knowledge bundle: [reading real bill photos](knowledge/rules/reading-real-photos.md),
[Tally](knowledge/billing-software/tally.md) and [dot-matrix invoices](knowledge/billing-software/dot-matrix-invoice.md).
Each format is also rebuilt with made-up names in [`tests/python/test_real_formats.py`](tests/python/test_real_formats.py).

**Bill scanning, synthetic**: 60 synthetic phone photos across 4 Indian bill layouts (tilt, perspective, shadow, blur, JPEG noise):

| Field | Accuracy |
|---|---|
| Supplier, bill no., date, GSTIN | 100% |
| Total, subtotal, GST, discount, round-off | 100% |
| Item lines (precision / recall) | 97.9% / 97.9% |
| Bills read perfectly | 91.7% (the misses are single-letter slips in item names, which the shop's item memory corrects) |

Plus real supplier bills from the shop, e.g. the Marg ERP invoice above: every field correct, high confidence.

Reproduce: `python -m ml.synth.generate_bills --count 60 --out ml/data/eval` then `python -m ml.evaluate ml/data/eval`.
Real bills are evaluated the same way by placing a hand-checked JSON next to each photo (photos are private and never committed).

---

## Security

```mermaid
flowchart LR
    R["Request"] --> H["HTTPS + HSTS<br/>strict CSP · nosniff"]
    H --> T["Firebase ID token<br/>verified on our server"]
    T --> L["Per-user rate limit<br/>+ concurrent-scan cap"]
    L --> V["Upload checks<br/>type allow-list · magic bytes<br/>base64 · size while streaming"]
    V --> M["Models run in memory<br/>nothing stored"]
```

- **Open-demo protection.** With `ALLOW_ANONYMOUS=true` (public demo, no sign-in) every caller is rate limited by address, **and** all callers share one global budget (`GLOBAL_AI_REQUESTS_PER_MINUTE`, default 120) so many addresses cannot add up to unbounded CPU use. Rate-limited replies carry `Retry-After`. See [SECURITY.md](SECURITY.md) for the full threat model.
- **No secrets in the repo.** The Firebase web config is public by design and comes from environment variables. Bill photos and voice clips are processed in memory and never stored.
- **Sign-in:** Firebase Authentication with Google accounts. The scanning and voice APIs verify the Firebase ID token (RS256 signature against Google's cached public keys, project, issuer, expiry) on every request.
- **Data:** [Firestore rules](firestore.rules) give each user access only to `users/{their uid}` and check record shapes and sizes; everything else is denied. Signing out wipes that account's copy from the phone.
- **Uploads:** type allow-list, magic-byte check, base64 validation, 5 MB cap enforced while streaming; voice clips checked by container signature (WebM/Ogg/MP4/WAV), 1.5 MB / 30 s cap, sanitised prompt hints.
- **Browser hardening:** strict CSP (`default-src 'self'`, no inline scripts or styles; only Google sign-in and Firestore origins added), `Permissions-Policy` limits camera and microphone to this site, frame-ancestors none, generic error messages (no stack traces).
- All text is rendered with `textContent` (never `innerHTML`); every record, including cloud data and backups, is re-validated before use.
- The container runs as a non-root user.

## Accessibility
- Semantic landmarks, a skip link that moves focus without disturbing the page route, and a label on every input.
- **Keyboard-only use is tested**: the E2E suite checks that the skip link comes first, works, and that every main navigation link is reachable with a visible focus ring.
- `aria-live` status for scanning, checks and sign-in errors; focus moves to each new page's heading.
- Visible focus rings, 44 px touch targets, WCAG-AA colour contrast, and support for reduced motion.
- **Voice entry in Hindi/Hinglish & Hindi UI toggle** (`हिन्दी / EN`): navigation, headings, forms, and confirmations work in Hindi or English; voice replies come back in the language asked, and saved bills can be edited any time.

## Efficiency
- **The bookkeeping runs on the phone**: no server round-trip to open the khata, check a bill or understand a voice command, and ledger/audit aggregations (`buildLedgers`, `khataMilan`, `priceWatch`, `moneyFound`) are memoized on store updates.
- Photos are resized once on the phone (`2,000 px`, matching the server limit) and uploaded along with voice clips as **raw binary streams** (no `+33%` base64 bloat), while FastAPI applies `GZipMiddleware` to responses.
- **No duplicate voice uploads**: live captions polish incrementally only when audio grows, and finishing reuses live drafts with a single `accurate` pass (plus adaptive `beam_size` for short CPU clips).
- **Sideways detection & downscale-first retries**: a box-only detection pass on a 1,000 px copy decides whether to rotate before full OCR (about 0.8 s instead of 3.2 s per scan, same results), the winning rotation is reused, and retries try `0.8×` before upscaling.
- **Fast cold start**: the OCR model loads at start-up; the speech and text-to-speech models load in the background right after, so the page and bill scanning answer straight away. A voice request that arrives first simply waits for its model. In the Docker image the models are baked in, so nothing is downloaded at start-up.
- **TTS feels instant**: the browser prefetches voice replies in the background with in-flight deduplication.
- The server is stateless, so the host can scale it to zero.
- Network-first service worker; the pinned Firebase SDK is cached for offline starts.

### Measured performance

One CPU thread (the free Vercel function), 2,000 px photos, the four sample bills in `sample-bills/`:

| Step | Time |
|---|---|
| Sideways check (detect only) | 0.8 s (was 3.2 s) |
| Scan of an upright bill | 11-14 s |
| Scan of a sideways bill (two rotations tried) | about 34 s |
| Server ready after start-up | about 2 s (speech and TTS load after) |

Smaller photos were tried and rejected: at 1,600 px or less, results changed on 3 of 4 bills and retries made scans slower, so 2,000 px stays. A faster CPU scales these numbers down almost linearly.

## Testing

```bash
python -m pytest --cov            # 381 tests, 95% line coverage of app/ (CI fails below 85%)
npm install && npm run coverage   # 266 unit tests, ~89% line coverage (CI fails below 80%): ledger, checks, audit, layout learning, export, storage, sync, voice, i18n, config, PWA cache
npm run test:e2e                  # headless Chromium E2E + Axe audit (WCAG 2.2 AA + best practice) across all screens, incl. sign-in + keyboard-only navigation
ruff check . && mypy                # Python: lint, docstrings, annotations, complexity ≤ 10, mypy: all clean
npx eslint . && npm run typecheck  # JavaScript: lint, complexity ≤ 12, functions ≤ 60 lines, tsc --checkJs: all clean
```

What is covered:
- **Bill reading**: parser on many layouts, including the real Marg ERP invoice's layout and sideways/upside-down photos.
- **Money maths**: oldest-first payment settlement, totals checks, GST included vs added.
- **Server**: auth (tokens signed with a throwaway key: valid, expired, other project, tampered), upload validation, rate limits, security headers.
- **Phone side**: voice-command understanding in Hindi/Hinglish/English, storage, per-account copies and sync hooks.
- **Knowledge bundle**: OKF v0.3 conformance, every column alias, every voice example row.
- **Audit and learning**: every khata-milan outcome, price rises / cheaper suppliers / margins, money found on the sample shop, and a bill read wrong without a learned layout and right with it.

---

## Project layout

```
public/              Mobile-first PWA (vanilla JS, no framework, no build step)
  js/app.js          Router, sign-in gate, start-up
  js/firebase.js     Firebase Auth (Google) + Firestore, SDK pinned to one version
  js/cloud.js        Two-way sync: users/{uid}/bills|payments|suppliers, offline queue, live updates
  js/store.js        Instant local copy per account; every record validated
  js/ledger.js       Oldest-first payment settlement, paid-till, weekly suggestion (integer paise)
  js/checks.js       Overcharge / duplicate / rate-change / supplier-balance checks
  js/audit.js        Khata milan, price watch, money found
  js/layoutLearning.js  Learns each supplier's bill layout from corrections
  js/intent.js       Hindi/Hinglish/English command understanding
  js/assistant.js    Answers and payment previews in the language asked
  js/messages.js     Sentences and summaries the screens show (pure, unit-tested)
  js/camera.js       In-app camera (no hand-off to the camera app on low-memory phones)
  js/contacts.js     Contact picker, WhatsApp and UPI links
  js/i18n.js         Hindi/English UI toggle and persistent labels
  js/speech.js       Kokoro neural TTS playback cache with Web Speech fallback
  js/views/          Screens: login, home, audit, add/edit bill, bill form, supplier, pay, voice, voiceCards
app/                 Python FastAPI server (stateless)
  main.py            Assembles the app: pages, security headers, CORS, start-up
  gate.py            Sign-in check and rate limits for the AI endpoints
  routes.py          Bill scan, voice transcription and speech endpoints
  http_io.py         Error responses and bounded request-body reading
  lazy.py            Speech/TTS models that load in the background
  auth.py            Firebase ID token verification
  ocr.py             PP-OCRv6 via RapidOCR / ONNX Runtime
  pipeline.py        Photo clean-up, orientation, OCR → parse → verify
  layout.py          Deskew + row reconstruction
  parser.py          Letterhead parsing & bill orchestration (uses parser_model, parser_headers, parser_items, parser_totals)
  knowledge.py       Reads the OKF knowledge bundle (column vocabulary)
  profiles.py        Validates and matches learned supplier layouts sent with a scan
  verify.py          Arithmetic self-check → confidence + notes
  voice.py           Whisper speech-to-text (base by default, optional turbo) with supplier-aware prompting and hotwords
  tts.py             Kokoro-82M neural Hinglish/English text-to-speech
  security.py        Upload validation, rate limiting, security headers
firestore.rules      Per-user access to the khata
knowledge/           Shop knowledge as an OKF v0.3 bundle: bill columns, Marg ERP, rules, voice, examples
ml/                  Synthetic bill generator + evaluation harness
tests/python, tests/js
```

## Run locally
```bash
python -m venv .venv && .venv/Scripts/pip install -r requirements-dev.txt   # Windows path; use .venv/bin on macOS/Linux
uvicorn --factory app.main:create_production_app --port 8080
# open http://localhost:8080 and tap "Try a sample shop"
```
Without the `FIREBASE_*` variables Hisaab runs locally without sign-in and keeps data on the phone only (in `APP_ENV=production`, pass `ALLOW_ANONYMOUS=true` if deploying a public demo without Firebase Auth).

### Sign-in setup (Firebase, free Spark plan)
1. Create a project at [console.firebase.google.com](https://console.firebase.google.com), add a **Web app**, and put its config in the environment (see [`.env.example`](.env.example)).
2. **Authentication → Sign-in method**: turn on **Google**.
3. **Authentication → Settings → Authorized domains**: add your frontend (Vercel) domain.
4. **Firestore Database → Create database** (production mode, region `asia-south1`), then paste [`firestore.rules`](firestore.rules) into **Rules** and publish.

## Deploy (free: Vercel)
One Vercel project serves the phone app from its CDN and the API as a Python function ([`index.py`](index.py), configured in [`vercel.json`](vercel.json)). The Hobby plan allows 2 GB of memory and 300 seconds per request, enough for the OCR (about 750 MB and 20 seconds per scan). The app and API share one address, so there is no CORS setup.

Step by step, with the environment variables: [`docs/DEPLOY.md`](docs/DEPLOY.md). The same code also runs as a Docker image on Google Cloud Run, which additionally supports the Kokoro voice:
```bash
gcloud run deploy hisaab --source . --region asia-south1 --memory 4Gi --cpu 2 --cpu-boost --concurrency 4   --max-instances 2 --timeout 300 --allow-unauthenticated --set-env-vars ALLOW_ANONYMOUS=true
```
Pass the `FIREBASE_*` variables (without `ALLOW_ANONYMOUS=true`) for Google sign-in and multi-device sync. Whisper `base` is the default; `large-v3-turbo` needs a host with 4 GB or more and the build argument `WHISPER_MODELS="base turbo"`.
