# Bookworm Ahoy

A free reader for PDFs and ebooks that runs entirely in your browser. Add your own books, read them in a quiet
book-like page, have them read aloud, and pass one to a friend. There is no server, no account, no tracking and no ads.

**Live test site:** https://bookworm-1rt.pages.dev

Built almost entirely by describing what I wanted to an AI (Claude) in plain language, testing on my own iPhone, and
reporting what broke. The story is [further down](#how-it-was-built-with-ai).

## What it does

- **Reads almost anything you own:** PDF, EPUB, MOBI, AZW3, FB2, comics (CBZ), TXT, HTML, Markdown, RTF, DOCX, ODT.
  A file that cannot be read is refused with a reason. Books with DRM are refused too; copy protection is never removed.
- **Reader:** single page, two pages or scrolling; light, sepia and dark; text size and typeface; table of contents and
  thumbnails; your place is saved on every page turn.
- **Read aloud:** audiobook style, using the voices already in your browser or phone. Voices on the device are used by
  default; an online voice is used only if you pick it, and the app says the text then leaves the device.
- **Memos:** select a passage, write a note, and it stays highlighted. Memos are listed per book and jump to the place.
- **Share a book:** one book at a time, up to 25 MB, straight from one browser to the other. You make a link, your friend
  opens it, you see who it is and tap **Send**. The link works once. Memos can go along.
- **Add from** this device, Dropbox, or by dropping files in. Folders keep the shelf tidy. Google Drive is built but
  shows "Coming soon" until Google approves the app.
- **Sample books:** one tap adds ten free public-domain classics (Standard Ebooks editions) so a first visit has something
  to open. Nine go into four genre folders, Frankenstein stays on the shelf. They ship with the site and contact no one else.
  A small animated notice on the shelf (a hopping book, a pulsing ring) tells visitors they are there; it goes away once
  they add the books or close it, and it stands still for anyone who asked their device for less motion.
- **Made for phones:** a round corner button brings the controls back; swipe or tap an edge to turn pages.

## Privacy, by design

Books, covers, progress, memos and settings stay in your browser (IndexedDB and `localStorage`). Nothing is uploaded.

- No backend, no cookies of its own, no analytics. Dropbox's and Google's scripts load only when you use them.
- Apart from Dropbox or Google when you choose them, sharing is the only thing that contacts a service (PeerJS, to
  introduce two browsers, and Google's STUN server), and only after someone taps Share or Receive. Only STUN is
  configured on purpose, so no third-party relay ever carries a book.
- Strict Content-Security-Policy. Ebook chapters are shown in a sandboxed frame that cannot run scripts, and book text and
  file names are always inserted as text, never as HTML.
- Once Google Drive is switched on, its sign-in token lives only in `localStorage` and goes only to `googleapis.com`.
- `public/privacy.html` and `public/terms.html` say all of this; they are updated whenever storage or outside contact changes.

## How it was built with AI

I started with one request: a book-like PDF reader that needs no backend and opens files from Google
Drive. I do not write the code. I describe what I want, Claude writes it, and I unzip each delivery over my project
folder, test it, commit and push; Cloudflare Pages redeploys. The repository is private, so a zip is how the code travels
between chats.

It grew one request at a time: Drive and the Add books window, a storage bar, EPUB and then every ebook format, Dropbox,
memos, sharing, folders, read aloud, the phone menu. Legal pages and two guides (marketing, and a build guide for a
separate file-sharing project) were requests too.

**The kinds of requests I used**

| Kind | Example |
| --- | --- |
| A feature in plain words | "I want to add like a dictate where you can like sound like a audiobook…" (read aloud) |
| A bug from my own phone | Dropbox fails on the first tap; controls cannot be brought back by touch; the phone's selection menu hides Add memo |
| A decision with a reason | Sharing: one book at a time, one-time link, 25 MB cap ("ebooks aren't heavy"); I rejected blocking re-sharing |
| "Ask me before building" | Sharing a whole folder: the AI argued against it, and I have not built it |
| Writing, not code | Privacy policy, terms, marketing guide, this README |
| Keeping it going | "continue", and "github repo is private try another way" |

I am on the free plan, so the chat ran out of room again and again. Each time I typed **continue** and the next session
picked up from a summary. I typed it at least 7 times in the saved log alone.

## Problems that came up, and what fixed them

- **First deploy failed** ("Branch main is not allowed to deploy to github-pages"): the environment's branch rule still said
  `master`. Changed it to `main`. The site later moved to Cloudflare Pages.
- **Google Drive could not launch.** The Google app stays in Testing, where only listed users can sign in. The tile is
  disabled and reads "Coming soon" until the build has `VITE_GOOGLE_DRIVE=on`.
- **iPhone, Dropbox failed on the first tap.** Phones only allow the pop-up straight from a tap, so the Dropbox script now
  loads when Add books opens on a touch screen.
- **iPhone, controls could not be brought back and pages would not turn.** Added a corner button that never hides, edge taps
  and swipes, and handling for taps that Safari sends no click for.
- **iPhone, the selection menu covered Add memo.** The button now docks in a bar at the screen's edge.
- **Read aloud on phones.** Speech must start inside a tap (a silent warm-up sentence is spoken in the tap), and phones stop
  talking when the screen locks (the screen is kept awake while reading).
- **Sharing.** PeerJS's default setup includes a relay server that would carry the book through a third party. Removed on
  purpose; the cost is that some network pairs cannot connect, and the app says so. The receiver trusts nothing: sizes,
  chunk order and file type are checked and nothing is saved unless it all adds up.
- **The AI could not run the real tools** (`npm install`, `vite build`) or Safari, so it tested with stand-ins and reported
  every time what was not verified. Asking it to say so became part of how I work.

## Honest limits

Tested in headless Chromium with stand-ins: read aloud (143 checks), sharing (144), folders and removal questions (84), plus
the reader, formats, memos and phone behaviour. **Not yet verified:** real voices on a real phone, Safari, the real PeerJS
service and real network traversal, the real Google picker, real Kindle and Word files, and a real `vite build` with the
exact dependency versions. If something breaks, note the browser, the format and what happened.

## Run it

Node 22.13 or newer.

```bash
npm install
cp .env.example .env.local   # optional: Dropbox / Google keys (public identifiers, not secrets)
npm run dev                  # http://localhost:5173
```

**Deploy (Cloudflare Pages):** connect the repo, build command `npm run build`, output `dist`, build variable
`NODE_VERSION=22`. `VITE_DROPBOX_APP_KEY` turns Dropbox on. Leave Web Analytics off. Never add a
`Cross-Origin-Opener-Policy: same-origin` header; it breaks Google sign-in. Keys are read at build time, so redeploy after
changing one. Step-by-step Google Drive and Dropbox setup is in [docs/DETAILS.md](docs/DETAILS.md).

## Where things are

```
src/lib/            storage, formats, ebook readers (EPUB, MOBI, AZW3, FB2, comics, text, Office), memos, folders, speech helpers
src/reader/         the PDF reader, the ebook reader, memos, read aloud, the phone corner menu
src/share/          sending a book to a friend (PeerJS; loaded only when used)
src/views/          shelf, Add books, Share and Receive windows, dialogs
build/csp.js        the Content-Security-Policy
public/             privacy.html, terms.html, logo, Cloudflare _headers, sample-books/ (the ten EPUBs and SOURCES.md)
docs/DETAILS.md     the long version: every feature, setup steps, sharing protocol, full test list
```

## Rules this project keeps

No backend. No cookies, no analytics, no ads. Never remove DRM. The Google token never leaves `localStorage` except to
`googleapis.com`. The first screen stays clean. Update the privacy and terms pages (and their "Last updated" date) whenever
the app stores something new or talks to a new host.
