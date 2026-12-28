# Bookworm: full maintainer notes

> The short README is in [../README.md](../README.md). This is the long version it was cut down from: every feature, the Google Drive and Dropbox setup steps, deployment, the sharing protocol, storage, shortcuts and the full list of what has and has not been verified.


A zero-backend reader for PDFs and ebooks. Click **Add books** and choose where
the books are: this device, Google Drive or Dropbox (or just drop files on the
window). You get a shelf of covers and a quiet, book-like reader. Everything runs in the browser, so
it can be hosted as static files on Cloudflare Pages, GitHub Pages or any static host. There is no
server, no database, no analytics and no cookies of its own.

- **Add books window**: tiles for This device, Google Drive and Dropbox, a drop
  area, and a bar showing how much browser storage is left. The Dropbox tile
  appears once the site owner has set it up (below). The Google Drive tile shows
  **Coming soon** (disabled) until Drive is switched on with `VITE_GOOGLE_DRIVE=on`.
- **Google Drive**: Google's own file picker; Bookworm can read only the files you pick,
  never the rest of your Drive. These books are not copied into the browser.
- **Dropbox**: Dropbox's own file chooser; each chosen book is downloaded into this
  browser (Dropbox's links expire after a few hours, so there is nothing to refer back to).
- **Sample books**: ten public-domain EPUBs (about 9 MB) live in `public/sample-books/` and are served from the
  site itself, so adding them contacts no one else. A **Sample books** tile in Add books and a **Try 10 sample books**
  button on the empty shelf copy them into the browser like any book (origin `sample`, labelled "Sample book"),
  and create four genre folders (Mystery & Detective, Science Fiction, Gothic & Horror, Adventure & Fantasy);
  Frankenstein is the one book left on the main shelf. A book is skipped if it is already stored (each saved copy
  carries its `sample` id), a folder with the same name (any capitals) is reused, and pressing the button again
  adds only what is missing. A download whose size is not exactly the size in `src/lib/samples.js` is refused (this
  also catches a host that answers with its web page instead of the file). Leaving the shelf cancels the download;
  no room or no connection stops it with a plain message. The books, where they come from and why they are free to use are in
  `public/sample-books/SOURCES.md`; to swap a book, replace its file, then update `bytes` in `src/lib/samples.js` and the
  SHA-256 in SOURCES.md. `npm run check:samples` (also run before every build) checks that the list and the files agree.
  **The notice**: so people with books already on the shelf find them too, the shelf shows an animated card ("New: 10 free
  books to try", an **Add them** button and a cross) above the Library heading, built in `src/views/sampleNudge.js` and
  `style.css` (CSS only, no image, so it follows all three themes). It shows when no sample book is stored, the setting
  `sampleNudge` is false, and the visitor is not searching or inside a folder. Closing it, or adding the sample books
  (from the notice, the tile or the empty-shelf button), sets `sampleNudge` to true in `bw.settings.v1`, so removing the
  books later does not bring it back. On an empty shelf there is no card (that screen is clean already); the **Try 10
  sample books** button pulses and its icon hops three times instead. Every animation runs a few times and then stops,
  and `prefers-reduced-motion` switches them all off (the global reduced-motion rule is not enough for repeating
  animations, so these have their own `animation: none`).
- **Folders**: **New folder** on the shelf makes a folder (names are tidied, up to 60 characters, no two
  alike). The folder button on a book (or dragging the book onto a folder, on a computer) moves it in; the
  window also offers "New folder…" and "Main shelf". A folder opens as its own page (`#/folder/<id>`, so the
  browser's Back button works) with **Rename** and **Delete folder**; deleting a folder never deletes books,
  they go back to the main shelf. Books added while a folder is open go into it. Searching the main shelf
  looks inside folders too and says where a book is. One level only (no folders inside folders), folders are
  listed A to Z, and a book is in at most one folder. They are kept in the browser, like everything else.
- **Removing books and other questions**: removing a book, deleting a folder, revoking Google access and
  closing a live share window ask in Bookworm's own window (with the book's title, what happens to the
  original and any memos that go with it), never the browser's own "OK / Cancel" box. The safe button has
  the focus, and Escape or a click outside means no.
- **Shelf**: responsive grid, covers made from page 1, search, sort, "Continue reading". Under the storage bar a **Files you can add** list shows every supported file type with its extensions (built from `src/lib/formats.js`, so it always matches what the app accepts).
- **Reader**: single page, facing pages, or continuous scroll; page-turn
  animation; fit page / fit width / zoom; light, sepia and dark themes; a ribbon
  scrubber; a drawer with the PDF's own table of contents and a page thumbnail grid.
- **Phones and tablets**: a small round **controls button** in the bottom-right corner never fades: tap it
  to show or hide the controls (it moves above the bottom bar while they are shown). The controls also come
  back with a tap on the middle of the page, and fade again after a few seconds (using a page button gives
  them a few more). Tap the left or right edge, or swipe sideways, to turn pages, or use the previous / next
  buttons that appear with the controls. A short note explains this the first time a book is opened on a
  touch screen. When you have zoomed in past the screen, or
  use continuous scroll, the browser keeps sideways drags for panning and edge taps do not turn pages.
- **Progress**: last page (or place in the text) per book, kept in IndexedDB. It is written a moment
  after every page turn (swipe, tap, button, key or slider), as you scroll, and again when the tab is
  hidden or the page is left, so switching apps on a phone does not lose the place.
- **Memos**: select text in any PDF or ebook and choose **Add memo** to write a note
  on that passage; it stays highlighted (click it to read, edit or delete the memo).
  The side drawer has a **Memos** tab listing the book's memos in reading order;
  choosing one turns to its page or chapter, flashes the passage and opens the memo.
  Memos are kept in IndexedDB next to reading progress, never leave the browser, and
  are deleted with the book (the removal question says how many). Comics (CBZ) have
  no text to select, so they have no memos. On touch screens the phone's own menu
  (Copy, Look Up, ...) opens beside a selection and cannot be moved or hidden, so the **Add memo**
  button is docked in a bar at the bottom of the screen (at the top when the selected text is low
  on the screen) instead of floating next to the words. It stays on screen for a moment if the phone drops the
  selection right after a long press, and tapping a highlight opens its memo.
- **Read aloud** (audiobook style): the headphones button in the top bar (or `R`) reads the book out loud with the
  voices the browser and device already have (the Web Speech API: nothing is sent anywhere by Bookworm). It starts at the
  first sentence on the screen and carries on through the chapters (or PDF pages) until the end of the book. A small player
  appears with previous / pause / next sentence, speed (0.75 to 2x), a voice list and Stop. In ebooks the sentence being
  read is highlighted and the page turns by itself; in PDFs the page turns when the voice gets to the next page (PDFs have no
  sentence highlight). Turning a page or jumping by hand makes it start again from where you went. Voices that run on the
  device are used by default (the best-sounding one for the book's language: names like Natural, Neural, Premium, Enhanced
  or Siri rank first); "online" voices (Chrome's Google voices, Edge's Microsoft Natural voices) are listed separately with a
  note that the text is sent out, and are used only when picked. The voice and speed are remembered in `localStorage`
  (`speechVoice`, `speechRate`). While reading, the screen is kept awake (Screen Wake Lock), because phones stop speaking when
  the screen turns off. Comics, scans and pictures-only pages have nothing to read. Code: `lib/speech.js` (sentences, voices),
  `reader/speechEngine.js` (playing, shared), `reader/bookSpeech.js` and `reader/pdfSpeech.js` (where the text comes from),
  `reader/speechBar.js` (the player), `reader/readAloud.js` (wiring for both readers).
- **Phone corner menu**: on a phone the top bar has no room for Memos, Full screen and Read aloud, so with the controls showing the
  round corner button grows a short stack of labelled buttons (Full screen, Memos with its count, Read aloud / Stop reading).
  Tablets and wider screens keep them in the top bar. The stack is `touchFab.js` (`actions`), shown by CSS only at
  `max-width: 639.98px` on touch screens; a press within 450 ms of the controls appearing is ignored (the browser's click after the tap
  that brought them up). iPhone Safari cannot make one element full screen, so Full screen is left out there. A dot on the corner
  button shows that reading is going on while the controls are hidden.
- **Sharing a book with a friend**: the round share button on a book stored in this browser (not a Google
  Drive one) opens the **Share with a friend** window. One book at a time: tick "I own this book or have
  the right to share it", optionally **Include my memos**, and **Create link**. The friend opens the link,
  taps **Receive**, and you see "Someone opened your link" with their browser and system; the book is sent
  only when you tap **Send the book**. It goes straight from your browser to theirs (no server of ours, no
  relay), up to 25 MB, and lands on their shelf marked "From a friend", with your memos (marked as from a
  friend) if you included them. A link works once; closing the window or leaving the shelf ends it, and
  both sides are told to keep the tab open. Details under "Sharing a book" below.
- **Footer**: links to the Privacy Policy and Terms of Service (new tab), a **Dev info** window (the developer's LinkedIn and GitHub links, and an **Other projects** section) and a **Donations** window (PayPal link, a Zelle QR code and a Venmo link). The links are plain links and the QR code is a local picture (`public/zelle-qr.png`); nothing is contacted until a link is clicked.

## Formats

| Format | Notes |
| --- | --- |
| PDF | Rendered by PDF.js: layouts, zoom, thumbnails, outline. |
| EPUB 2 and 3 | Chapters, contents (nav or NCX), images, internal links and footnotes. |
| MOBI / PRC / PDB | Classic Mobipocket (MOBI 6), including the older HUFF/CDIC compression, and plain PalmDOC `.pdb` text. |
| AZW3 / AZW (KF8) | Kindle's newer format, and the combined MOBI 6 + KF8 files Kindle stores as `.azw` or `.mobi`: contents from the book's own index, images, internal links. If the KF8 half of a combined file is damaged the MOBI 6 half is shown. |
| FB2 and FBZ | FictionBook, with notes, poems, epigraphs and images. |
| CBZ / CBR / CB7 / CBT | Comics: one image per page, natural page order, fit to screen or scroll. Works for ZIP and TAR archives, including the many `.cbr` files that are really ZIP. |
| TXT / TXTZ / TCR | Chapters found from headings; hard-wrapped lines are joined into paragraphs. |
| HTML / HTMLZ | Web pages and Calibre's zipped pages. Chapters are cut at headings; pictures only when embedded in the file. |
| Markdown | Headings, emphasis, lists, quotes, code, tables, links, task lists. |
| RTF, DOCX, ODT | Headings (from styles), bold / italic / underline, lists, tables, links, footnotes and embedded pictures. Headers, footers, text boxes and comments are left out. |

Detection looks inside the file, not at its name: a ZIP called `.cbr` opens as a comic,
a PDF called `.epub` opens as a PDF, and a file of a kind Bookworm cannot read is refused
when you add it, with the reason.

**Not supported**, each with the reason Bookworm shows: **RAR** comics (real CBR) and
**7-Zip** comics (CB7), because Bookworm has no RAR or 7-Zip decompressor; **DjVu**,
**LIT**, **LRF**, **CHM**, eReader / Plucker / iSilo PDB, Rocket eBook, Shanda Bambook and
Apple iBooks files, because no reader has been written for them; **Kindle KFX** (a closed
format, almost always DRM-protected), **Kindle Topaz** and **AZW4** print replicas; and
old binary **.doc** Word files. In most cases converting to EPUB or PDF with the free
Calibre app (or 7-Zip for RAR) solves it. Books with **DRM** are detected and refused;
Bookworm does not try to remove copy protection.

How ebooks are shown: each chapter is cleaned (scripts, the book's own colours,
fonts, positioning and anything that would load from the internet are removed) and
displayed in a sandboxed frame that cannot run scripts. Text size, typeface, spacing,
pages or scroll, and the light / sepia / dark themes are the reader's, not the book's.
An ebook from Google Drive is downloaded whole into memory when you open it and is
not saved on the device; only its cover and your place are kept.

## Run it

Needs Node 22.13 or newer.

```bash
npm install
cp .env.example .env.local      # then paste your keys (see "Cloud sources" below)
npm run dev                     # http://localhost:5173
```

Commit the `package-lock.json` that `npm install` creates, so the deploy
workflow installs exactly the same versions.

The keys are read when the site is built (`.env.local` while developing, the
repository variables on GitHub). Visitors are never asked for anything. Without
keys the site still works with "This device"; the Google Drive and Dropbox tiles
and the cloud icon simply do not appear.

**A tile is missing?** Open the browser console (F12). The page prints one line such as
`[Bookworm] Google Drive: off (the build is missing GOOGLE_CLIENT_ID and GOOGLE_API_KEY); Dropbox: off.`
(no values are printed). If it says off, the build did not receive the variable: check the
spelling (names are case-sensitive), that they are *Variables* and not *Secrets*, that
`.github/workflows/deploy.yml` is the current one, and re-run the workflow after saving them.

## Cloud sources (once, by whoever runs the site)

### Google Drive (about ten minutes)

**Switch.** Even with the keys below in place, Drive stays "Coming soon" (a disabled tile, no contact with
Google, no cloud icon, saved Drive books hidden but not deleted) until the build has `VITE_GOOGLE_DRIVE=on`.
That keeps it off while the OAuth app is still in Testing, when only your listed test users can sign in and
everyone else would hit "Access blocked". To launch Drive: finish Google's verification, add
`VITE_GOOGLE_DRIVE` = `on` next to the other variables, redeploy, and delete the "coming soon" notices in
`public/privacy.html` and `public/terms.html`.

Visitors never see Google Cloud. The site owner creates **one** OAuth client ID
and **one** API key and builds them into the site. Everyone else opens
**Add books**, chooses **Google Drive**, signs in with Google's normal "Allow
access?" screen and picks files.

1. Open the [Google Cloud Console](https://console.cloud.google.com/) and create a project.
2. **APIs & Services > Library**: enable the **Google Drive API** and the **Google Picker API**.
3. **OAuth consent screen** (Google Auth Platform):
   - User type **External**, fill in the app name and your email.
   - Add the scope `https://www.googleapis.com/auth/drive.file`.
   - Leave the publishing status on **Testing** and add your own Google account
     under **Test users**. In Testing mode only listed accounts (up to 100) can
     sign in, they see an "unverified app" warning, and Google expires their
     authorization after 7 days, so expect to approve again about weekly.
4. **Credentials > Create credentials > OAuth client ID**, type **Web application**.
   Under **Authorized JavaScript origins** add (origins only, no path, no trailing slash):
   - `http://localhost:5173`
   - your live site, for example `https://<your-project>.pages.dev` and/or your custom domain
     (add every address the site can be opened from)
5. **Credentials > Create credentials > API key**. Restrict it:
   - Application restriction: **Websites**, with `https://<your-domain>/*` for each live address,
     `http://localhost:5173/*` and `https://docs.google.com/*` (the picker window is a docs.google.com frame).
   - API restriction: **Google Picker API**.
6. Keep the client ID (`1234567890-abc...apps.googleusercontent.com`) and the key (`AIza...`).
   Do not create or copy a client secret; this app has none. The number at the
   start of the client ID is your project number, which the picker needs, so it
   is read from the client ID and is not a third setting.

Locally: put them in `.env.local` as `VITE_GOOGLE_DRIVE=on`, `VITE_GOOGLE_CLIENT_ID=...` and `VITE_GOOGLE_API_KEY=...`.

### Dropbox (optional, about five minutes)

1. Open the [Dropbox App Console](https://www.dropbox.com/developers/apps) and create an app
   (Scoped access; the Chooser needs no special permissions, so the smallest access type is fine).
2. On the app's **Settings** tab, add your site's domain (for example
   `<your-project>.pages.dev` or your custom domain) to **Chooser / Saver domains**.
3. Copy the **App key** (not the app secret).

Locally: `VITE_DROPBOX_APP_KEY=...` in `.env.local`. Leave it empty and the Dropbox tile is hidden.

Phones and tablets only allow the Dropbox window to open straight from a tap, and only once Dropbox's
script has loaded. On screens without a hover (touch screens) Bookworm therefore loads that script when
the Add books window opens, so the first tap on the Dropbox tile works. If the tap comes before the
script has arrived, the tile says "Getting Dropbox ready..." and then "Ready. Tap again to open
Dropbox". On computers with a mouse the script is still loaded only when the tile is pointed at or
focused.

### Privacy policy and terms

`public/privacy.html` and `public/terms.html` are single-file pages, published with the site at
`https://<your-domain>/privacy` and `/terms` (the `.html` addresses work too). They are the
pages to link from Google's **Branding** screen (Home page, Privacy policy and Terms of service links)
when you move the app out of Testing; Google expects all three on the same domain, and that domain
must be one you have verified in Search Console. The shelf footer links to both (they open in a new
tab, so a book, an upload or a transfer in progress is never interrupted); the links use
`import.meta.env.BASE_URL`, and the "Back to Bookworm" links on the pages are relative (`./`), so
they stay on whatever host serves the site.

**Cookies.** The app sets none. It stores books, progress, memos and settings in IndexedDB and
`localStorage` (strictly necessary, never sent anywhere), so it shows no cookie banner. Google's and
Dropbox's scripts can set their own cookies once you use them, and the app loads them only when you
open a Google Drive or Add books entry point (or if you connected Drive before), never while you just browse
the shelf. (Dropbox's script is loaded when you point at or focus the Dropbox tile, or on a touch screen
when the Add books window opens.) The policy has a "Cookies and Similar Technologies" section that says this. Keep it true:
if you ever add analytics, ads, a font CDN or any other third-party script, update the policy and add
a consent prompt first. (This is not legal advice; check the rules that apply to your visitors.)

If you change what the app stores or which hosts it talks to, update `privacy.html` and its
"Last updated" date. (Book sharing talks to the PeerJS service and Google's STUN server only after
someone taps Share or Receive; the policy's "Sharing a Book with a Friend" section says so. Read aloud uses
the browser's own speech voices; a voice marked online sends the text it speaks to its provider, which is why those are never picked
automatically; the policy's "Reading Aloud" section says so.) Add your own email to the Contact section of either page if you want one
listed (a comment shows where). Google's verification review usually expects a way to contact you.

## Deploy to Cloudflare Pages

1. Push this folder to a GitHub repository (default branch `main`).
2. In Cloudflare: **Workers & Pages > Create > Pages > Connect to Git**, pick the repository.
3. Build settings: framework preset **None** (or Vite), build command `npm run build`,
   output directory `dist`. Add the build variable `NODE_VERSION` = `22`.
4. **Settings > Variables and Secrets > Build**: add plain-text variables (they are public identifiers, not
   secrets). `VITE_DROPBOX_APP_KEY` turns Dropbox on. Google Drive needs `VITE_GOOGLE_DRIVE` = `on` plus
   `VITE_GOOGLE_CLIENT_ID` and `VITE_GOOGLE_API_KEY`; leave `VITE_GOOGLE_DRIVE` out and Drive stays
   "Coming soon". They are read when the site is built, so retry the deployment after changing one.
5. Open the `*.pages.dev` address (or attach a custom domain under **Custom domains**) and add it to
   the Google and Dropbox settings above.
6. Leave **Web Analytics** off for the project. The privacy policy says there is no analytics, and the
   site's Content-Security-Policy would block Cloudflare's beacon script anyway.

`public/_headers` is picked up by Cloudflare Pages automatically: it adds `nosniff`, no framing,
`Referrer-Policy: no-referrer`, a locked-down `Permissions-Policy` and long caching for hashed files.
Do not add a `Cross-Origin-Opener-Policy: same-origin` header; it breaks Google's sign-in popup.

The build uses relative asset paths and hash routing (`#/read/drive/<id>`), so it works at a domain
root or under a sub-path with no 404 tricks.

## Deploy to GitHub Pages (alternative)

1. Push this folder to a GitHub repository (default branch `main`).
2. **Settings > Pages > Source: GitHub Actions**.
3. **Settings > Environments > github-pages**: the deployment branch rule must allow `main`.
4. **Settings > Secrets and variables > Actions > Variables**: add *variables*
   (not secrets) named `GOOGLE_CLIENT_ID` and `GOOGLE_API_KEY`, and optionally `DROPBOX_APP_KEY`.
5. Push to `main`. `.github/workflows/deploy.yml` builds and publishes. The
   site lives at `https://<user>.github.io/<repo>/`; add `https://<user>.github.io` as an
   origin in the Google and Dropbox settings above (origins ignore the path). The values are read when
   the site is built, so re-run the workflow after changing a variable.

If the site is served from Cloudflare instead, delete `.github/workflows/deploy.yml` (or disable the
workflow) so a failing Pages job does not keep reporting errors. GitHub Pages does not read `_headers`.

## Project structure

```
index.html                  entry; theme bootstrap script; CSP placeholder
vite.config.js              base './', Tailwind plugin, build-time CSP plugin
build/csp.js                the Content-Security-Policy (shared by the build and tests)
scripts/copy-pdfjs-assets.mjs   copies PDF.js cmaps/fonts/wasm into public/pdfjs
scripts/check-sample-books.mjs  checks the sample-book list against the files (sizes, EPUB header, SOURCES.md rows)
public/privacy.html         the privacy policy page (served as /privacy)
public/terms.html           the terms of service page (served as /terms)
public/_headers             Cloudflare Pages security and cache headers
public/logo.webp            the Bookworm Ahoy logo (shelf header, empty-shelf hero, legal pages)
public/sample-books/        the ten sample EPUBs, plus SOURCES.md (sources, licences, hashes)
public/zelle-qr.png         the Zelle QR code shown in the Donations window
public/favicon.ico, favicon-32.png, apple-touch-icon.png   browser tab and home-screen icons
.github/workflows/deploy.yml    optional GitHub Pages deploy (not needed on Cloudflare)
src/
  main.js                   hash router; lazy-loads the reader
  config.js                 client ID, API key, Dropbox key (build-time), project number, Drive scope
  style.css                 Tailwind v4 + theme tokens (light / sepia / dark)
  lib/
    auth.js                 Google Identity Services token flow, silent refresh
    picker.js               Google Drive source: loads and runs the Google Picker
    dropbox.js              Dropbox source: the Chooser window, then downloads the PDFs
    storage.js              browser storage estimate, "keep my files" request, room checks
    drive.js                Drive v3 calls (file metadata, media URL, account name)
    pdfdoc.js               PDF.js setup: open a book, covers, outline
    formats.js              which file types are supported, how to detect them
    ebook/                  dependency-free readers for EPUB, MOBI/AZW3, FB2, comics, TXT, HTML,
                            Markdown, RTF, DOCX and ODT (sniff.js looks inside a file to pick the reader)
                            (zip.js reads zip files with the browser's own inflate;
                            html.js cleans chapters; index.js is the entry point)
    covers.js               cover queue + IndexedDB cache
    memos.js                memo storage (IndexedDB store `memos`, one record per memo)
    folders.js              folders: one record in the `meta` store; plain functions for names, moving, deleting
    samples.js              the ten sample books (id, name, folder, size) and the download of one
    sampleBooks.js          adds the sample books: skips ones you have, makes or reuses folders, stops on no room
    anchor.js               finds a memo's passage in a chapter again: character offsets plus
                            quote and surrounding text; draws and removes the highlights
    speech.js               helpers for read aloud: sentence splitting, voice ranking (no page code)
    books.js  progress.js  settings.js  db.js  dom.js  icons.js
  views/library.js          first screen, shelf, search, sort, continue reading, adding books
  views/shareDialog.js      the Share with a friend window (loaded when a Share button is first pressed)
  views/receive.js          the screen a share link opens (#/receive/<id>); nothing is contacted until Receive
  share/                    sending a book to a friend (see "Sharing a book"); loaded only when used
    config.js               the limits (25 MB, 64 KB slices, 8 MB high-water mark), STUN server, link format
    peer.js                 the only file that imports PeerJS; ids, error messages, flush-then-close
    wire.js                 the messages between the two browsers; name and metadata checks
    sender.js               one book, one link, one approval; slices, back-pressure, progress
    receiver.js             takes the book in, trusting nothing the sender says; hands it to the shelf
    memoPack.js             memos as a small JSON file; every field checked on arrival
    errors.js               ShareError (messages meant for people)
  lib/shelf.js              saves a book into the browser (shared by Add books and receiving)
  views/addDialog.js        the Add books window (tiles, drop area)
  views/infoDialog.js       the small window shared by Dev info and Donations, and the link card
  views/dialogs.js          confirmDialog() and promptDialog(): the app's own replacements for confirm() and prompt()
  views/moveDialog.js       the "Move to a folder" window
  views/sampleNudge.js      the animated "10 free books to try" notice on the shelf (CSS in style.css)
  views/devDialog.js        the Dev info window (LinkedIn, GitHub and other projects; edit DEVELOPER at the top)
  views/donateDialog.js     the Donations window (PayPal, Zelle QR, Venmo; edit DONATE at the top)
  views/fileTypes.js        the "Files you can add" list under the storage bar
  views/storageMeter.js     the storage bar
  reader/
    index.js                picks the PDF reader or the book reader for a book
    reader.js               the PDF reader: layouts, zoom, page turns, drawer, keys, progress
    bookReader.js           the reader for every other format: chrome, contents, text settings, progress
    bookView.js             shows one chapter at a time in a sandboxed frame, as pages or scroll
    outline.js              table of contents tree
    memoUi.js               the Add memo button, the memo window and the drawer list (shared)
    touchFab.js             the round controls button that stays on screen on touch screens, and its menu on phones
    speechEngine.js         read aloud: one utterance per sentence, pause/resume/skip, page-turn handling (no page code in it)
    bookSpeech.js           read aloud for ebooks: chapter text into sentences, highlight, following chapters
    pdfSpeech.js            read aloud for PDFs: a page's text into paragraphs and sentences, turning pages
    speechBar.js            the read-aloud player (buttons, speed, voice list)
    readAloud.js            connects the engine, the player and a reader (button, key, wake-up of the controls)
    tapGuard.js             swallows the click a browser sends after a tap that was already acted on
    bookMemos.js            memos in ebooks: selection, highlights in each chapter, jumping to one
    pdfMemos.js             memos in PDFs: line rectangles stored as fractions of the page, highlight layer
    thumbnails.js           lazy page thumbnail grid
```

## Sharing a book

How it works, for whoever maintains the site (the same points are promised in `privacy.html` and
`terms.html`, so keep them true):

- **No server of ours, no relay.** The two browsers connect directly (WebRTC data channel, encrypted).
  The free public PeerJS service (`0.peerjs.com`) only introduces them with a few small setup messages, and
  Google's STUN server (`stun.l.google.com:19302`) tells each side how it looks from the internet.
  `config.js` lists only that STUN server on purpose: PeerJS's own default also lists a free relay (TURN)
  server that would carry the encrypted book through a third party when a direct connection is
  impossible. Without it some pairs of networks (mobile data, strict Wi-Fi) cannot connect and the app says
  so. To allow the relay, drop the `config` option in `share/peer.js` and change `privacy.html` (it says
  "sets up no relay").
- **Nothing is contacted until someone taps.** Opening a share link, the Share window, or the shelf contacts
  no one. PeerJS is imported lazily inside `peer.js`, so its code is fetched only on first use. CSP
  `connect-src` gained `https://0.peerjs.com` and `wss://0.peerjs.com` (WebRTC itself is outside CSP).
- **Protocol** (`wire.js`): receiver sends `hello`; sender asks its owner; on Send, `metadata`; receiver
  checks it (name, size, file type, room) and answers `ready` or `reject`; the sender then sends 64 KB
  chunks (4-byte sequence number + bytes), pausing whenever `dataChannel.bufferedAmount` is above 8 MB until
  `bufferedamountlow` (a 250 ms poll is the fallback); then optional `memos-begin` + chunks, `complete`; the
  receiver saves and answers `stored`. Either side can `cancel`. The receiver checks sizes, chunk order and
  totals and saves nothing unless everything adds up; memos are validated field by field and anything
  malformed is dropped.
- **Rules** (client-side friction, not locks; the terms say so): one book per link, 25 MB, rights
  checkbox, link works once and only after the owner approves, a second visitor is told it is busy, a
  visitor who leaves unanswered frees the link, closing the window or leaving the shelf ends it. Received
  books can be shared onward (by design). A link carries only a random id; there are no accounts, so "who"
  is whoever the owner approves.
- **Memos**: sent as JSON, saved as the receiver's own memos (new ids) with `fromFriend: true`. They line up
  because the receiver gets the identical file bytes.
- **Limits**: the sender's tab must stay open (a phone that backgrounds the tab stalls the transfer; both
  sides give up after 25 s of silence). Books over 25 MB, Google Drive books and several books at once are
  not offered.
- **Dependency**: `peerjs` (`^1.5.4`) in `package.json`. The test harness replaces it with a stand-in.

## How sign-in and the token work

- Sign-in uses **Google Identity Services' token model** (OAuth 2.0 for browser
  apps). It needs no backend and no client secret.
- The only permission asked for is `drive.file`: access to the files you pick in
  the Google window, nothing else. Picked files are remembered on the shelf
  (their IDs and names live in this browser's IndexedDB).
- The access token lives in `localStorage` (`bw.token.v1`). It is only ever sent
  in an `Authorization` header to `www.googleapis.com` and given to the Picker.
- Tokens last about an hour, and without a backend there are no refresh tokens.
  Near expiry the app asks Google for a new one silently; if the browser
  blocks that (popup blockers, third-party-cookie settings) a **Reconnect**
  button appears. Your place in the book is kept.
- **Disconnect** forgets the sign-in on this device. **Disconnect and revoke
  access** also tells Google to cancel the app's access; after that you pick the
  Drive files again.
- `localStorage` is readable by any script on the page, so the production build
  ships a strict CSP: scripts only from the site itself, Google's sign-in script
  and Google's script loader (for the picker), network only to `googleapis.com`
  and Google sign-in, no inline script except the one theme bootstrap (allowed
  by hash). File names from Drive are always inserted as text, never as HTML.

## Storage

Browsers give each website a limited amount of room. The bar in the Add books
window and at the bottom of the shelf shows how much of it is left (the browser's
own estimate for this site). What counts:

- Books added from **this device** or **Dropbox**, the **sample books**, or books received from a friend, are copied into the browser, so they take space (the ten sample books are about 9 MB).
- Books from **Google Drive** are not copied; only a small cover image is kept.
- Covers are small and are kept for every book.
- Memos are small text records; they are removed together with their book.
- Folders are one small record (names and which book is in which folder); it does not take noticeable space.

Bookworm refuses a file that clearly will not fit and says so; remove books with
the ✕ on the shelf to make room. Browsers may clear a site's data when the disk
is nearly full, so the bar has an **Ask it to keep them** button, which requests
"persistent storage" (the browser decides; it is more likely to agree for a site
you use often). Private or incognito windows have little room and forget everything when closed.

## Keyboard (reader)

`←` `→` turn pages · `Space` / `Shift+Space` next / previous · `Home` `End` ·
`+` `-` zoom · `0` reset fit · `t` contents drawer · `m` add a memo to the selected
text (or open the memo list when nothing is selected) · `r` read aloud (start, pause, resume) · `f` fullscreen · `Esc` close the
memo window or the drawer.
On touch screens: swipe sideways, or tap the left or right edge, to turn pages; tap the middle to show or
hide the controls (previous / next buttons show with them).

Ebooks use the same keys, plus `+` / `-` for text size (in a book these change the
text size, not the zoom). In the scroll layout `←` `→` move between chapters.

## What has and has not been verified

Tested in headless Chromium with PDF.js, using stand-ins for Google:

- Shelf, adding local PDFs, covers, search/sort, continue reading, progress restore.
- Reader: all three layouts, page turns, zoom presets, table of contents,
  thumbnails, three themes, phone-width layout, landscape PDFs, reload at saved page.
- The Google Drive source against a mocked Google sign-in and Picker plus a local
  HTTPS server pretending to be the Drive file endpoints (it refuses files that
  were not picked): sign-in with the `drive.file` scope, the picker receiving
  the token, API key and project number, picked files on the shelf and
  persisted, covers via HTTP range requests, opening a book and saving progress,
  reloading the reader URL, silent refresh, expired session and Reconnect,
  removing a book, disconnect with and without revoke, denied consent, a hostile
  file name that must not inject HTML, and the token appearing in requests to
  `googleapis.com` only.
- The Add books window: tiles per configured source, drop area, closing by Escape or the backdrop,
  dropping files on the window and anywhere on the shelf, refusing non-PDFs, phone width.
- The storage bar (with a faked browser quota): space left, warning colour above 80%,
  "keep my files" request, refusing a file that does not fit.
- Dropbox against a faked Dropbox window and faked download links: several PDFs at once,
  folders ignored, a saved book opening in the reader, and clear messages when a download
  fails, is not a PDF or is blocked.
- The first screen with and without keys: no setup text, no input fields, no demo covers,
  and the cloud icon and Drive tile only when the keys are present.
- Ebooks (EPUB 2 and 3, FB2, FBZ, CBZ, TXT, MOBI) in headless Chromium: adding by file chooser,
  drag and drop, Drive and Dropbox; covers on the shelf; refusal messages for RAR comics, DjVu and
  plain zip files; DRM and damaged books explained; chapters, nested contents, internal
  links and footnotes, images, paging on desktop (two-page spread) and phone (one page), scroll
  layout, text size / typeface / spacing, themes, keys, slider, remembered place after
  reopening; scripts, inline handlers, the book's own styles and remote images being blocked
  (nothing was requested from a tracker host); a Drive ebook downloaded whole, never just for
  its cover.
- AZW3 / KF8: files generated from the format description were also unpacked with the reference
  tool KindleUnpack, and Bookworm's text, contents, links and images agree with it (45 of 45
  comparisons per file); combined MOBI 6 + KF8 files; a damaged KF8 half falling back to the MOBI 6
  half; DRM and damaged files refused; HUFF/CDIC compression checked against KindleUnpack's own output.
- DOCX, ODT, RTF, HTML and Markdown written by pandoc and LibreOffice from one source: every
  chapter, picture, list, table, link and footnote checked in the browser, plus the Markdown
  converter diffed against a reference implementation; HTMLZ, TXTZ, TCR, CBT and mislabelled files.
- The production CSP is applied during those tests.
- Phones, with real touch input sent to headless Chromium (taps, swipes and long presses go through the
  browser's own gesture handling, not through simulated clicks): PDF swiping, edge taps, the
  controls toggling and the previous / next buttons, zoomed and continuous layouts, place saved after every
  kind of page turn and when the tab is hidden, EPUB swiping (including a swipe the browser cancels halfway
  and one that starts at the very edge), a phone that sends no click for a tap on plain content (as iPhone
  Safari does), the corner controls button in both readers, scrolling layout with scroll events turned off,
  the docked Add memo bar for PDFs and ebooks (selection near the top and the bottom, selection dropped while
  the button is pressed or just after a long press, selection events not delivered at all, saving a memo,
  tapping a highlight), and Dropbox's first tap with a script that loads quickly, slowly
  or not at all, with and without a mouse.

- Folders and the removal questions (84 checks, plus a 12-check stress test of the folder rules with 7,000
  random steps), in headless Chromium: no browser confirm box anywhere; the window's wording for device,
  Dropbox, shared and Google Drive books, memos, a very long title, Escape, Enter, backdrop click, Tab, leaving
  the screen; making, tidying, refusing (empty, repeated, hostile) and saving folder names, reload; moving
  books by button and by dragging; the folder page, Back, search inside a folder and on the main shelf, adding
  books into an open folder, renaming, deleting (books return, none removed), removing a book from a folder;
  links to folders that do not exist; damaged saved records; the three buttons on a cover not overlapping at
  320 px wide; privacy and terms.
- Sharing a book (144 checks), with two separate Chromium browsers, a real RTCDataChannel between them and a
  stand-in for the PeerJS service: the link, the approval question, Don't send, a second visitor, a visitor who
  leaves, the one-time link, the 25 MB limit on both ends, memos included or not (ebook and PDF), identical bytes,
  24 MB over a throttled link (the buffer stayed within 8 MB plus one slice and sending resumed on
  "buffered amount low"), cancel from either side, closing the window, leaving the shelf, the service down
  and dropping, a receiver with no room, a phone as the sender, nothing contacted before a tap, only the STUN
  server configured, and a "sender" that lies (oversize, wrong sizes, out-of-order chunks, early complete,
  garbage, a different version, a path in the name, a RAR called .cbz, hostile or unreadable memos, silence).

- Read aloud and the phone corner menu (143 checks) in headless Chromium with a **pretend speech engine** (it records
  what it is asked to say and "speaks" each sentence for a set time): sentence splitting (abbreviations like Mr., long
  sentences cut at commas), voice ranking and the on-device-first rule, start / pause / resume / stop / skip / speed / voice
  change, highlight and page following in ebooks (paged layout), PDF page following, a page turned by hand while reading
  (it starts again from there and the page is not dragged back), chapters, a blank chapter, poems and lists, footnote numbers
  skipped, the end of the book, errors (not allowed, network, a sentence that will not play, another page taking the voice, a
  sentence that never ends), leaving the reader, a browser with no speech support, the screen lock request, the `R` key, and the
  phone menu (390 px wide with touch: the stack, its labels, a stray click straight after the controls appear, player and menu not
  overlapping, Memos and Full screen from the menu, no Full screen item where the browser has none, no Read aloud where there are no
  voices, 768 and 844 px wide keep the top bar).

- **Sample books** were tested in headless Chromium against a stand-in build (esbuild plus Tailwind's compiler, because
  `npm install` and `vite build` could not run where this was built): one tap on an empty shelf adds all ten, four
  folders with 3/2/2/2 books, Frankenstein alone on the shelf with a real cover, labels and the removal text, a second
  tap adds nothing, removing two and tapping again brings back exactly those two (folders reused), tapping from inside a
  folder returns to the main shelf, a folder the visitor already had is reused, a book opens in the reader, and failures:
  no connection (one message, stops at once, retry works), a 404, the site's web page instead of a book, a book cut short,
  a nearly full browser, and leaving the shelf mid-download. Phone width has no sideways scroll.
- **The sample-books notice** was tested the same way (45 checks): hidden on an empty shelf (the button pulses instead),
  shown above the Library heading when there are books and no samples, hidden while searching and inside a folder and
  back afterwards, the icon, ring and sparks really change from frame to frame and have all stopped a few seconds later,
  **Add them** adds the books and the card goes, the cross works with the keyboard and a tap, both are remembered after a
  reload, reduced motion removes every animation, a 390 px phone has no sideways scroll and big enough buttons, and
  light, sepia and dark look right. Not checked: how the movement feels in Safari or on a real phone.

Not verified yet (could not be done in the build environment):

- **Sample books in Safari, on a real phone, and on the real host.** Not checked: the covers and the reader for these
  ten files in Safari or on an iPhone, the files with an EPUB validator (epubcheck was not available), and Cloudflare
  Pages serving the `.epub` files (a host that answers with its web page instead of a file is caught by the size check).

- **Read aloud with a real voice, on real phones, and in Safari.** Only the pretend engine above was used: nobody has yet
  heard it. Not yet known: how the real voices sound and which ones each browser offers, whether a sentence's end is reported on
  every browser (a 10 second safety timer tries again), iPhone and Android behaviour (speech starts only inside a tap, and
  stops when the screen locks; the wake lock keeps the screen on while reading but there are no lock-screen controls), and the
  sentence highlight in Safari before 17.2 (it needs the CSS Custom Highlight API; without it the page still follows the voice).

- **Folders and the new windows on a real iPhone or Android phone.** They were tested with a mouse, with
  Chromium's touch emulation in a few places (button sizes, no overlap), and not on real phones. Dragging a
  book onto a folder is a computer feature (phones use the folder button), and it was tested only with
  Chromium's drag and drop.

- **Sharing against the real PeerJS service, the real internet and iPhone Safari.** The tests used a
  stand-in with the same calls, written from PeerJS's source (fetched from GitHub; the npm package could not
  be installed), and two browsers on one machine. Not yet seen: the real `0.peerjs.com` (and that it still
  runs for free), real NAT traversal with only a STUN server (some network pairs will fail), WebRTC in iOS Safari
  (an iPhone that backgrounds the tab stops sending), and that the bundler is happy with `peerjs`.

- **iPhone Safari and Chrome on iOS (and Android browsers).** The phone behaviour was tested
  only in Chromium with emulated touch, because no WebKit was available. In particular untested:
  the real iOS selection menu next to the docked Add memo bar, iOS swipe and edge gestures inside the
  ebook frame, iOS pop-up rules for the Dropbox window, and the on-screen keyboard. If a phone problem
  remains, note the browser, the book format (PDF or ebook) and what happened.

- **MOBI and AZW3 on real files.** The test files were generated by my own writers from the
  public format descriptions (and cross-checked with KindleUnpack), not taken from real Kindle
  books, so a quirk in real files could still break one. The same goes for DOCX, ODT and RTF: they
  were tested on files made by pandoc and LibreOffice, not on documents saved by Microsoft Word.
- EPUBs from real publishers beyond my generated samples (unusual CSS, fixed-layout
  EPUBs, right-to-left text, vertical Japanese). They open as ordinary reflowable text.

- `npm install` and `vite build` with the real dependency versions. The
  versions in `package.json` are my best choice; if one fails to resolve, bump it.
- Real Google sign-in, the real Picker and the real Drive API. In particular:
  the exact CSP hosts the real Picker needs (I allowed `apis.google.com` for
  scripts and `docs.google.com` for the frame; if the picker opens blank, look
  for a "Content-Security-Policy" error in the browser console), and whether
  Drive serves range requests as the stand-in does.
- The real Dropbox Chooser and, above all, whether the browser is allowed to download
  the chosen file from Dropbox's link (a browser cross-origin rule). If Dropbox refuses,
  you will see "Dropbox did not let the browser download this file"; the workaround is
  to download from Dropbox and add the file with "This device". Tell me if that happens
  and I will add a different route.
- Browser storage numbers are estimates and differ by browser; I only tested with a faked quota.
- The Literata and Hanken Grotesk fonts (screenshots used fallbacks).

## Good to know

- Covers: for a large PDF, PDF.js uses range requests when the server
  supports them and fetches only what page 1 needs. If it does not, the whole
  file is downloaded once to make the cover, then cached.
- **If a book stops opening** ("could not find this file"): Google no longer
  gives the app access to it (revoked, moved out of reach, or deleted). Take it
  off the shelf with the ✕ button and pick it again.
- **Opening this to the public**: with `drive.file` visitors only ever share the
  files they pick, which is the lighter route for Google's app review, but
  while the app is in Testing mode only the accounts you list can sign in.
  Moving to production means going through Google's app verification; check
  Google's current requirements before promising anyone a date.
- If an ebook shows an odd layout, try the other layout (Pages or Scroll) or another typeface; if a
  book will not open at all, converting it to EPUB with Calibre usually fixes it.
- Password-protected PDFs prompt for the password. Scanned PDFs without an
  outline show page thumbnails only.
- EPUBs whose cover is an SVG picture (every Standard Ebooks book) also get a shelf cover: `toCoverBlob` in `src/lib/ebook/util.js` falls back to drawing the SVG through an `<img>` (sized from its viewBox) when `createImageBitmap` cannot decode it. Tested in headless Chromium only, not in Safari.
