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

All in `index.html`, in this order inside the script:

- **Music theory**: letters, keys, the four strings (C2 G2 D3 A3), levels, clefs and key-signature positions.
- **Fingering**: `computeFingerings` picks a string, finger and hand position for each note, preferring to stay in the current position.
- **Exercise generation**: `generate` builds a line of notes from the level's range and the key's scale.
- **Staff rendering** (`renderStaff`): SVG staff, clefs drawn as paths, key and time signatures, notes, ledger lines.
- **Fingerboard rendering** (`renderBoard`): SVG fingerboard. Note positions follow the string physics, `1 - 2^(-n/12)`.
- **Info panel**, **reference tone** (`playMidi`, Web Audio), **microphone pitch detection** (`yin`, `micLoop`, `evaluate`, `success`), then **controls** and keyboard shortcuts.

Things to keep working:

- The microphone uses `getUserMedia` with echo cancellation, noise suppression and auto gain turned off. It only works when the page is opened directly (from disk or over https), not inside another site's frame.
- The app ignores the microphone while its own reference tone plays (`suppressUntil`).
- Under 760px wide, a compact tuner sits under the staff and the big tuner panel is hidden. Check phone screenshots after any layout change.
- Settings are saved in `localStorage` under `celloSR`.
