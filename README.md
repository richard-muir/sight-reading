# Cello Sight-Reader

A single-page app for practising cello sight-reading. Everything lives in `index.html`: open it in a browser, or use the GitHub Pages site.

- A Circle of Fifths home page: pick keys on a brass star, then press the centre to sight-read in them, or zoom into one key to practise its scales and arpeggios.

- Generated exercises in bass, tenor and treble clef, in all twelve key signatures, at seven levels from open strings to thumb position.
- A fingerboard showing the string, suggested finger and hand position for each note, plus other places to play it.
- Reference tones for one note or the whole line, and click-to-hear anywhere on the fingerboard.
- Scales and arpeggios in every major and minor key.
- Microphone pitch checking with a tuner meter: hold the right note and it moves on; play a wrong one and it tells you what you played.

The microphone needs the page opened directly (from disk, or over https such as GitHub Pages), not inside another site's frame.

## Working on it

Open `index.html` in a browser to try your changes; there is nothing to install or build. `node tools/check.js <folder>` runs a quick automated check with a fake microphone (it needs Playwright) and saves desktop and phone screenshots to that folder.

Try changes locally first and push them to `main` in batches: see `CLAUDE.md`, which Claude Code follows.

## Deploy

`.github/workflows/pages.yml` publishes `index.html` to GitHub Pages when `main` changes. Changes that only touch Markdown files, `tools/` or `.claude/` don't trigger a deploy.
