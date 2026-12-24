# Cello Sight-Reader: notes for Claude

A practice app for cello sight-reading. The whole app is one file, `index.html`, with inline CSS and JavaScript: no build step, no libraries, no network requests, so it works offline. It goes live at https://richard-muir.github.io/sight-reading/ whenever `main` changes.

## Who you're working with

The people working on this may be new to coding and to Git. Explain things in plain words, one step at a time, and avoid jargon (or say what it means). Don't assume they know what a branch, commit, pull request or deploy is: say what you are about to do and why in everyday terms. Ask what they want rather than guessing when a request is unclear.

## Local first, go live rarely

Every change that reaches `main` runs a GitHub Actions deploy, which uses the owner's Actions allowance. So build and review changes locally, and go live in occasional batches, not after every tweak.

For each change:

1. **Edit `index.html`.**
2. **Check it yourself** before showing anyone:
   `node tools/check.js /path/to/your/scratchpad`
   It opens the page in headless Chromium on a desktop and a phone screen, plays notes through a fake microphone, and reports script errors or broken behaviour. Look at the two screenshots it saves. Fix anything it reports before going on. If you change something it tests (element ids, the verdict wording, the score text), update the script too.
3. **Show the person the result** by sending them `index.html` as a file to view (SendUserFile with `display: "render"`), so it opens in their preview panel. Tell them:
   - what changed and what to try;
   - that the preview panel can't use the microphone, so to test listening they should download the file and open it in Chrome, Edge or Firefox, then click "Start listening";
   - to check it on a phone too if the change affects layout (they can download the file on their phone, or describe what they see).
4. **Ask for their feedback** and iterate. Keep collecting changes until they are happy with the batch.
5. **Commit and push to your working branch** as you go so nothing is lost. Pushing a branch other than `main` does not deploy and costs nothing.

### Going live

The site isn't in production, so pushing straight to `main` is fine: no pull request or review is needed. Just do it in batches:

- When the person says the batch is ready to go live, summarise in plain words what will change on the live site and ask them to confirm. Their yes is permission to push to `main`.
- Then merge your working branch into `main` (or push your commits to `main`) and push once. That starts one deploy; the site updates a minute or two later.
- Don't push to `main` after each small change, and don't re-run or manually start the deploy workflow unless asked.
- Don't change `.github/workflows/pages.yml` without the owner's say-so: it is set to deploy only from `main` and to skip changes that don't affect the site (Markdown files, `tools/`, `.claude/`).

## How the code is laid out

All in `index.html`, which holds three pages, chosen by the part of the address after `#`:

- **Home (no `#`)**: the menu, titled "Sight Reading Star: Cello" (Emily calls the other two the Exercise Pages; they have a chevron-and-star back button, `#toStar`), a Circle of Fifths as a brass 12-pointed star of diamonds (`<section id="home">`, its own `<style>` block scoped to `#home` and its own script at the end). Click a diamond once to pick it (the rest fade), again to zoom in on it; when zoomed, the top half opens that major's scales and the bottom half the relative minor's. The centre button opens sight-reading in the bright keys. Its typeface ("IM Fell English", SIL Open Font License) is embedded in the page as base64.
- **`#sight-reading?keys=C,F`**: sight-reading in those keys only (one at random per exercise; `F#/Gb` means both spellings; no list means every key). Each diamond is a key signature, so it can give its major or its relative minor (`sightKeys`).
- **`#scales?key=am`**: the Practice Pages (Emily's name; formerly Scales and Arpeggios), one key at a time (ids as in `SCALE_KEYS`). The key comes from the star, or from the list that drops down when the key's name and signature (`#keyBtn`) are clicked: all 26 keys, alphabetical, each with its signature (`openKeyList`, `changeKey`). Scale, Arpeggio and Sight Reading are three linked buttons (`#btnScale`, `#btnArp`, `#btnSight`). The body has class `practice` on these pages, and `mode-scales` only while a scale or arpeggio is on the stave (`showPage`). For the keys with two spellings (F♯/G♭ major, D♯/E♭ minor; `SPELLINGS`) a second pair (to their left on wide screens, above them under 981px), labelled with the two key names (`#btnSharps`, `#btnFlats`), switches between the two.

The Help Button (`#helpBtn`, top right on every screen) switches the class `help-on` on the body, for the Help Boxes Emily will describe screen by screen; its on/off state is kept in `localStorage` under `celloSRhelp`.

Both exercise pages are styled like panels of an old petrol-blue and brass instrument (CSS under `#app` at the end of the first `<style>` block). Each has a title panel (`.keyhead`) with the key signature drawn by `drawKeySig`.

`route()` at the end of the app script reads the address and shows the right page. They are inside `<div id="app">`; the body has class `view-home` on the star. Old links to `#sight-reading` and `#scales` still work.

The practice app's script, in this order:

- **Music theory**: letters, keys, the four strings (C2 G2 D3 A3), levels, clefs and key-signature positions.
- **Fingering**: `computeFingerings` picks a string, finger and hand position for each note, preferring to stay in the current position. `CHECKED_FINGERINGS` holds the ones Emily has checked (ABRSM); they win on Scales and Arpeggios (one and two octaves), and `sightFingerings` reuses them on Sight Reading in the same key signature, with the fewest hand moves.
- **Exercise generation**: `generate` builds a line of notes from the level's range and the key's scale. Emily's rules: every sight-reading exercise is in one named major or minor key and begins on its key note; minor ones use the key signature's notes, with no raised 7th. Open strings is only offered in keys it suits (`levelFits`).
- **Staff rendering** (`renderStaff`): SVG staff, clefs drawn as paths, key and time signatures, notes, ledger lines.
- **Fingerboard rendering** (`renderBoard`): SVG fingerboard. Note positions follow the string physics, `1 - 2^(-n/12)`. On Scales and Arpeggios, `renderScaleSpots` draws every note of the line as a named blue circle, the current one green; Sight Reading shows only the current note's finger.
- **Stats** (`renderStats`, `#stats`): the STATS box. `recordPlay` saves each play finished with the microphone (every note played) in `localStorage` under `celloSRstats`, one record per `statsFor` id: key, scale/arpeggio, minor form, octaves and tolerance; on Sight Reading the exact major or minor key on the stave, level and tolerance. A note is missed (orange on the stave) when a wrong note, or the right one outside the tolerance, is held for over `MISS_AFTER`. Changing those ids or the record's shape would lose people's scores.
- **Info panel** (now hidden readouts, which `tools/check.js` reads), **reference tone** (`playMidi`, Web Audio), **microphone pitch detection** (`yin`, `micLoop`, `evaluate`, `success`), then **controls** and keyboard shortcuts.

Things to keep working:

- The microphone uses `getUserMedia` with echo cancellation, noise suppression and auto gain turned off. It only works when the page is opened directly (from disk or over https), not inside another site's frame.
- The app ignores the microphone while its own reference tone plays (`suppressUntil`).
- Under 760px wide, a compact tuner sits under the staff and the big tuner panel is hidden. Check phone screenshots after any layout change.
- On a phone turned on its side, the whole staff panel (`.staff-card`) must fit on one screen (under 280px tall). The same media test is in the CSS and in the script (`SIDEWAYS`); `node tools/check.js <folder> sideways` checks it.
- Scales and Arpeggios has "Play once" (`#playAllBtn`, which says "Play all" on Sight Reading) and "Play continuous" (`#playLoopBtn`). All count in with four ticks at the chosen speed. Going round, the last note is played once and doubles as the first, and the staff slides back while it sounds. Play once goes back to the beginning when it ends; Play all on Sight Reading stays at the end.
- Settings are saved in `localStorage` under `celloSR` (the sight-reading key now comes from the star, not from settings).
- `tools/check.js` also tests the star: picking, the centre button and the halves of a zoomed diamond. Its held-note-with-blips test sometimes fails on a busy machine (it did on the old app too); run it again before assuming a bug.
