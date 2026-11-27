# Utter

**A free voice for people who can't speak aloud. It runs on their own device and keeps up with a real conversation.**

People with ALS, cerebral palsy, autism, stroke-related aphasia and many other conditions talk with AAC
(augmentative and alternative communication) tools. Building a sentence on most AAC tools is slow, often
around 10–15 words a minute, while the person they're talking to speaks at about 150. Conversations move on
before the reply is ready. Dedicated AAC devices can cost thousands. Cloud AI could help, but these tools
see everything a person says, all day, including medical details, family matters and arguments.

Utter is a web app that works in Chrome on a laptop or tablet. A person taps two or three words, and Utter
offers four full sentences in their own voice. It listens to the conversation partner and suggests replies
with one tap. It also turns a photo of where they are (a menu, a pharmacy counter, a ticket desk) into a
ready-made phrase board.

## Why hybrid matters here

Hybrid inference isn't just a fallback in Utter. It's what makes the product honest:

| Need | Where it runs | Why |
|---|---|---|
| Turning keywords into sentences, and suggesting replies | **On-device first** (`PREFER_ON_DEVICE`) | Speed is the whole point. Talking can't wait on a network round trip, and it has to work on a bus, in a hospital basement, or abroad. |
| Anything that uses private "About me" facts or the conversation history | **On-device only** (`ONLY_ON_DEVICE`) | A person's speech and medical details shouldn't go to a server. |
| The same request when there's no local model | **Cloud, with private facts removed** | Utter rebuilds the prompt with only the facts the person marked *Shareable*. Phones and older laptops still get help, and nothing private leaks. |
| Reading a photo of a place | **Cloud first** (`PREFER_IN_CLOUD`), on-device when offline | Vision is heavier work. When offline, the on-device multimodal model still builds the board. |

Every call records where it actually ran (`response.inferenceSource`) and how long it took. The
**Privacy ledger** on the Me tab shows this to the person: the share of calls that stayed local, how many
times private facts were held back from the cloud, average latency for each path, and the average time from
first tap to spoken sentence.

The routing lives in [`src/lib/ai.ts`](src/lib/ai.ts). The private and shareable versions of each prompt are
built in [`src/lib/prompts.ts`](src/lib/prompts.ts).

## Features

- **Talk**: a core-word grid colour-coded with the **Fitzgerald Key**, the convention used on most AAC boards, so AAC users and speech therapists recognise it straight away. Tapped words become removable chips. Suggestions update as you compose, and **tone** buttons (Natural, Polite, Urgent, Funny) reshape them. Tap a suggestion to speak it, or ✎ to edit it first. Quick tiles and an **Emergency** button work with no AI at all.
- **Voice memory**: the sentences you say are remembered on this device only. They fill a "Your usual" row, and they become style examples in *private, on-device* prompts, so suggestions start to sound like you.
- **Reply**: listens to the partner with speech recognition (on-device where Chrome supports it), or the partner types. You get four colour-coded replies: yes, no, ask back, and in your own words. **Hold the floor** phrases keep your turn while you compose. When the partner asks an either/or question ("tea or coffee?"), the choices become one-tap buttons straight away, with no model needed.
- **Partner view**: shows what you said in very large text for noisy rooms or listeners who are hard of hearing, with a flip button for the person sitting opposite.
- **Switch scanning**: someone who can press only one button (a head switch, sip-and-puff, or the space bar) can use every screen. Rows light up in turn: one press picks a row, the next picks a button.
- **Places**: snap a photo and get a board of 10 phrases that name what's actually there. Save it, and it syncs through Firestore and still opens offline.
- **Me**: name, facts (each one *Private* or *Shareable*), speaking style, voice and speed, on-device model download, and the privacy ledger.
- **Offline-first**: a service worker caches the app, speech output uses local system voices, and Firestore uses a persistent offline cache.
- **Accessible**: Atkinson Hyperlegible font, targets of 52 px or more, full keyboard use (Alt+1–4 switches tabs, Enter speaks the top suggestion), visible focus, reduced-motion support, and light and dark themes.

## Design process

The interface was explored in **Google Stitch**: a "Warm Empathy" design system and Talk and Reply screen
concepts. We adopted its warm palette, the Fitzgerald colour coding, word chips, role-coloured reply cards,
turn-holding reactions and either/or option detection. We kept the layout that tested fastest for tapping.

## Firebase products used

- **Firebase AI Logic** (`firebase/ai`) with hybrid inference: Gemini Nano on device, Gemini in the cloud
- **App Check** (required by AI Logic): reCAPTCHA Enterprise in production, the debug provider for local use and judging
- **Authentication**: anonymous, so boards sync across a person's devices with no sign-up form
- **Cloud Firestore**: saved boards at `users/{uid}/boards`, with an offline persistent cache and owner-only security rules
- **Remote Config**: cloud model names and the number of suggestions, so they can be tuned without a release

## Run it

Requirements: Node 20+, a Firebase project (the free Spark plan is enough), and desktop Chrome 139+ for on-device inference.

1. Create a Firebase project and add a **Web app**. Copy its config.
2. In the console, open **AI Logic**, click *Get started*, and choose the **Gemini Developer API**.
3. **Authentication**: enable the *Anonymous* provider. **Firestore**: create a database.
4. **App Check**: register the web app. For local use, run the app once, copy the `AppCheck debug token` from the browser console, and add it under *App Check → Apps → Manage debug tokens*.
5. Set up and run:

```bash
cp .env.example .env.local   # paste your config values
npm install
npm run dev
```

6. Turn on the on-device model in Chrome: enable `chrome://flags/#prompt-api-for-gemini-nano-multimodal-input` and restart Chrome. Then open **Me → Download on-device model**.

Deploy (free, Firebase Hosting):

```bash
npm run build
npx firebase-tools deploy --only hosting,firestore
```

## Testing the hybrid paths

- **On-device**: Chrome with the flag on and the model downloaded. Badges show *On this device*.
- **Cloud fallback**: open the app in another browser, or in Chrome with the flag off. Badges show *Cloud*, and when you have Private facts, *private facts held back*.
- **Offline**: turn off Wi-Fi after the first load. Talk and Reply keep working on-device, and Places still builds boards with the on-device multimodal model.

## License

Apache 2.0
