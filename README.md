# Cello Sight-Reader

A single-page app for practising cello sight-reading. Everything lives in `index.html`: open it in a browser, or use the GitHub Pages site.

- Generated exercises in bass, tenor and treble clef, in nine keys, at seven levels from open strings to thumb position.
- A fingerboard showing the string, suggested finger and hand position for each note, plus other places to play it.
- Reference tones for one note or the whole line, and click-to-hear anywhere on the fingerboard.
- Microphone pitch checking with a tuner meter: hold the right note and it moves on; play a wrong one and it tells you what you played.

The microphone needs the page opened directly (from disk, or over https such as GitHub Pages), not inside another site's frame.

## Deploy

`.github/workflows/pages.yml` publishes `index.html` to GitHub Pages on every push to the default branch.
