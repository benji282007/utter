# Utter

**A free communication aid for people who can't speak aloud. On-device AI helps them keep up with conversation, and their private details stay on their device.**

Live: **https://utter-aac.web.app** · Built for #BuildHybridAI 2026 with Firebase AI Logic hybrid inference.

![Utter: tap a few words, say the whole sentence. A real self-test run shows the private and fast paths ran on Gemini Nano.](docs/hero.png)

> Utter is a free, open-source prototype. It is **not a replacement for a clinically prescribed AAC system** or
> an assessment by a speech-language pathologist.

## The problem

People with ALS/MND, cerebral palsy, autism, aphasia after a stroke and many other conditions communicate with
AAC (augmentative and alternative communication). Building a message on AAC is slow: AAC research commonly reports
rates of around 8–15 words per minute, against roughly 130–200 for natural speech (Beukelman & Light, *Augmentative
and Alternative Communication*, 5th ed.). Conversations move on before a reply is ready. Dedicated devices and apps
can cost hundreds to thousands of dollars.

Language models can help: Google's SpeakFaster study found that expanding abbreviated input with a language model
made text entry 29–60% faster for two users with ALS (Cai et al., *Nature Communications*, 2024). But an AAC app
hears everything a person says, all day: medical details, family matters,
arguments. Utter's answer is to keep anything personal on the device and send only what the person has said may be
shared.

## What it does

![Tapping want, drink, water, cold gives four sentences; Sam checks the first and speaks it.](docs/talk.gif)

- **Talk**
  - Tap a few words. Utter suggests four short sentences that **keep the meaning of those words**: the model is instructed to change only the phrasing and not to add requests, facts or feelings the person didn't express, and nothing is spoken until the person confirms.
  - Nothing is spoken until the person chooses. Tap a card to check or edit it in the speak bar, or press ▶ (or a number key 1–4) to say it now.
  - **Say as is** and Enter always speak exactly what was typed.
- **Core vocabulary**
  - 40 high-frequency core words in **fixed positions at every screen width**, so motor memory stays reliable. They are colour-coded with the **Fitzgerald Key** used on most AAC boards.
  - A "More words" page holds topic words.
  - An **ABC spell** board works with switch scanning, for people who can spell.
- **Reply**
  - Utter listens to the conversation partner (or the partner types) and offers four colour-coded replies in a fixed order: Yes, No, Ask back, and one using only facts the person gave it.
  - **Hold the floor** phrases keep the person's turn while they compose.
  - Either/or questions ("tea or coffee?") become one-tap answers straight away, with no model needed.
- **Places**: photograph a menu, pharmacy counter or ticket desk to get a board of phrases naming what's there. Remove any phrase before saving. Boards are saved to Firestore and cached for offline use; Backup moves them to another device.
- **My phrases**: saved by the person, kept in the order they arrange, editable, and never re-sorted automatically.
- **Help button**
  - It sits in the speak bar on every screen.
  - A deliberate action triggers it: hold it for 0.8 seconds, or, with a keyboard or switch, press it twice.
  - It shows a full-screen message and repeats it aloud until stopped. The message is editable.
- **Partner view**: the last message in very large text, with a flip button for someone sitting opposite.
- **Switch scanning**
  - One switch (timed) or two switches (step and select).
  - Optional spoken cues, a "back" stop in every row, a start delay, and protection against a held key repeating.
  - Works on every screen, including the ABC board.
- **Natural on-device voices** (Me → My voice): George, Lewis, Michael, Emma and Heart, from the open Kokoro-82M model running in the browser.
  - The text is spoken on the device and is never sent anywhere. Only the model is downloaded, once: about 330 MB where WebGPU is available, about 90 MB otherwise. After that it works offline.
  - On WebGPU a new sentence starts in about 0.6–0.9 s. Suggestions, quick replies, My phrases and the emergency message are prepared in the background, so tapping one starts in under 0.1 s.
  - Until the model is ready, or if it can't load, the system voice speaks instead. Speech is never delayed waiting for it.
- **Say names like** (Me → My voice): one rule per line, e.g. `Priya = Preeya`, fixes how any voice says a name. It changes only the audio, never the text shown, saved or sent.
- **Voice memory**: sentences the person **wrote or edited themselves** become style examples for private, on-device prompts. AI sentences picked unchanged are not included.
- **Backup**: export and import phrases, facts, voice memory and settings as a JSON file.
- **Offline-first**: a versioned service worker, local speech voices, and Firestore's persistent offline cache.

## Core vocabulary and customising it

The 40 core words come from published core-vocabulary research. That work shows a few hundred high-frequency words
(pronouns, verbs, describing and "little" words) make up most of everyday speech. The list overlaps closely with
Project Core's *Universal Core* (Center for Literacy and Disability Studies, UNC) and with the core-word studies
summarised in Beukelman & Light. It's arranged with the Fitzgerald Key colours used on most AAC boards.

To customise Utter for a client (with their speech-language pathologist):

- **Me → More words**: add their own topic words (names, places, interests), choose a word type for each, and set the order. That page is theirs.
- **Me → My phrases**: add, edit and reorder whole phrases. Positions never change on their own.
- **Me → About me**: add facts and mark each one *Private* or *Shareable*.
- **Me → Access**: switch scanning (one or two switches), scan speed, start delay and spoken cues.
- **Me → Backup**: save everything as a file and restore it on another device.

The core grid is fixed on purpose, so motor plans transfer between devices. On phones, the default **compact
board** shows the left half of the full board: 20 words, 5 across, with no scrolling. Each of those words sits in
exactly the same row and column as on a tablet. Me → Access → *Phone board* switches to the full 40-word board,
which scrolls sideways on a phone and never reflows. Personal words belong on the *More words* page, which is fully
editable.

## Why hybrid matters here

| Need | Where it runs | Why |
|---|---|---|
| Sentence and reply suggestions | **On-device first** (`PREFER_ON_DEVICE`) | Speed: talking can't wait on the network, and it has to work in a hospital basement or abroad. |
| Anything that includes the person's name, private facts, voice memory or conversation history | **On-device only** (`ONLY_ON_DEVICE`) | A person's speech and medical details shouldn't go to a server. |
| The same request when no local model is ready | **Cloud, with private details removed** | Phones and older laptops still get help. The prompt is rebuilt with only the details marked *Shareable*, and private names or terms the person types or hears (e.g. "Priya", "ALS") are swapped for placeholders like `[private 1]` before sending, then swapped back in the answer. |
| Reading a photo of a place | **Cloud first** (`PREFER_IN_CLOUD`), on-device multimodal when offline | Vision is heavier work. Offline, Gemini Nano still builds the board. |

Every call records where it really ran (`response.inferenceSource`; anything unknown counts as cloud) and how long
it took. The **Privacy ledger** on the Me tab shows:

- the share of calls that stayed on the device;
- how often private details were held back;
- average latency for each path;
- time from first tap to spoken sentence;
- **keystroke savings**: taps used compared with spelling the message out, the standard AAC efficiency measure.

For every cloud call it also shows **exactly what left the device**, with the held-back items crossed out.

Suggestions **stream**: each card appears as soon as its sentence is complete, on either path, so the first
option shows before the rest are written. **Latency cap:** when the on-device model is ready but hasn't produced
its first suggestion within 800 ms, the *shareable* prompt is raced in the cloud and whichever finishes first wins.
Private prompts are never raced. The ledger marks raced calls. Both paths share one structured-output contract: `responseConstraint`
on the device and `responseSchema` in the cloud, with the same item limits.

**Hybrid self-test** (Me tab): sends one fixed, non-private prompt down every path and shows where each really
ran, with timings: `ONLY_ON_DEVICE`, `PREFER_ON_DEVICE`, `ONLY_IN_CLOUD`, plus a multimodal check that reads a
generated menu image. It also works with Wi-Fi off. Without a local model, the private path refuses instead of
falling back to the cloud.

<img src="docs/nano-selftest.png" width="520" alt="Self-test in Chrome with Gemini Nano: the private (ONLY_ON_DEVICE) and fast (PREFER_ON_DEVICE) paths ran on the device and answered 'I want cold water.'; the comparison and photo paths ran in the cloud.">

*A real run in Chrome on a MacBook with Gemini Nano, once the model was loaded: private 2.2 s and fast 1.9 s on the
device, against 3.0 s in the cloud. The first on-device request after Chrome loads Nano takes longer (9–11 s here),
so Utter loads it in the background when the page opens.*

The routing is in [`src/lib/ai.ts`](src/lib/ai.ts). The private and shareable prompt versions are built in
[`src/lib/prompts.ts`](src/lib/prompts.ts).

**Honest limits**

- Masking catches the person's name and capitalised names and terms in Private facts (e.g. "Priya", "ALS"). A lowercase private detail such as "diabetes" is held back from the prompt's context, but if the person types that word it is sent as typed.

- In Reply, the partner's words themselves go to the cloud when there's no on-device model. That's the request.
- Speech recognition uses Chrome's on-device recognition when the language pack is installed. Otherwise the browser may send audio to Google's speech service, and the Reply screen says which happened.

## For conversation partners

- Wait. Don't finish the person's sentences, and don't guess out loud.
- Ask one question at a time, and offer clear choices ("tea or coffee?") when you can.
- When the person says "Hold on, I'm answering…", give them the time.
- Speak to the person, not to their companion.

## Design process

The interface was explored in **Google Stitch**: a "Warm Empathy" design system, plus Talk and Reply screen concepts.
We adopted its warm palette, the Fitzgerald colour coding, word chips, role-coloured reply cards, turn-holding
reactions and either/or option detection.

Structured design reviews then shaped the build, each against its own checklist: the hackathon's judging criteria,
AAC clinical practice, WCAG accessibility and engineering quality. These were reviews of the design, not testing
with AAC users, which is still to come. That work led to:

- the meaning-preserving prompts;
- the authored-only voice memory;
- the fixed-position core vocabulary;
- the deliberate-press Help button;
- the scanning improvements;
- the "what left this device" ledger.

## Firebase products used

- **Firebase AI Logic** (`firebase/ai`) with hybrid inference: Gemini Nano on device, Gemini in the cloud
- **App Check**, required by AI Logic: **reCAPTCHA Enterprise** (score-based and invisible) protects the live site. A debug token is used only in local development builds and never ships in production (`.env.production.local` blanks it)
- **Authentication**, anonymous, so boards sync across a person's devices with no sign-up form
- **Cloud Firestore**: boards at `users/{uid}/boards`, with an offline persistent cache and owner-only, schema-checked security rules
- **Remote Config**: cloud model names and the number of suggestions
- **Hosting**: the live site

## Run it

Requirements: Node 20+, a Firebase project (the free Spark plan is enough), and desktop Chrome 139+ for on-device inference.

1. Create a Firebase project and add a **Web app**.
2. In **AI Logic**, choose the **Gemini Developer API**.
3. **Authentication**: enable the *Anonymous* provider.
4. **Firestore**: create a database.
5. **App Check**: register the web app and add a debug token (*Manage debug tokens*).
6. Set up and run:

```bash
cp .env.example .env.local   # paste your config values and debug token
npm install
npm run dev
```

7. For Gemini Nano: in `chrome://flags`, enable **Prompt API** and **Prompt API Multimodal Input**, then relaunch
   Chrome. Open **Me → Download on-device model**. The download is about 4 GB. Progress shows in
   `chrome://on-device-internals` → Broker State; turn on internal debug pages in `chrome://chrome-urls` first.

Unit tests (Vitest) cover the streaming parser, positional reply slots, either/or detection and backup
validation:

```bash
npm test
```

Deploy (free, Firebase Hosting):

```bash
npm run build && npx firebase-tools deploy --only hosting,firestore:rules
```

## Testing the hybrid paths

- **On-device**: Chrome with the flag on and the model downloaded. Badges show *On this device*.
- **Cloud fallback**: any other browser. Badges show *Cloud*, and with Private details set, *private details held back*.
  To try it quickly, tap **Me → About me → Try an example person (Sam)**, then type `call priya tonight` in Talk. Open Me → Privacy ledger → *What left this device* to see the exact prompt sent.
- **Offline**: turn off Wi-Fi after the first load. Quick phrases, My phrases, saved boards and speech keep working. With the on-device model, suggestions keep working too.

## License

Apache 2.0
