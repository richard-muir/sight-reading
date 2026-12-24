// Quick local check of index.html in headless Chromium, with a fake microphone.
// Pages: the Circle of Fifths home page, #sight-reading?keys=... and #scales?key=...
// Usage: node tools/check.js [output-folder-for-screenshots] [star|sight|scales|stats|sideways]
// Naming a part runs only that part, so the five can run side by side.
// Needs Playwright (pre-installed in Claude Code cloud sessions).
const path = require('path');
const { chromium, devices } = require('playwright');

const page_url = 'file://' + path.resolve(__dirname, '..', 'index.html');
const outDir = path.resolve(process.argv[2] || '.');

// Replaces the microphone with an oscillator the test can tune.
function fakeMic() {
  navigator.mediaDevices.getUserMedia = async () => {
    const ac = new AudioContext();
    const osc = ac.createOscillator();
    osc.type = 'sawtooth';
    const gain = ac.createGain();
    gain.gain.value = 0.3;
    const dest = ac.createMediaStreamDestination();
    osc.connect(gain).connect(dest);
    osc.start();
    window.__osc = osc;
    return dest.stream;
  };
}

// Steps through the whole line and watches the staff's sideways position on every frame:
// it may only move forwards (no judder), the current note stays in the left half until the
// end of the staff is on screen, and there the staff stops with its end at the right edge.
async function checkStaffScroll(page) {
  const problems = [];
  const n = await page.locator('#staff .note-g').count();
  for (let i = 0; i < n; i++) await page.keyboard.press('ArrowLeft');
  await page.waitForTimeout(900);
  await page.evaluate(() => {
    const box = document.querySelector('.staff-scroll');
    window.__seen = [];
    const look = () => { if (!window.__seen) return; window.__seen.push(box.scrollLeft); requestAnimationFrame(look); };
    look();
  });
  const where = i => page.evaluate(i => {
    const box = document.querySelector('.staff-scroll'), b = box.getBoundingClientRect();
    const r = document.querySelector(`#staff .note-g[data-i="${i}"]`).getBoundingClientRect();
    return { at: (r.x + r.width / 2 - b.x) / b.width, left: box.scrollLeft, max: box.scrollWidth - box.clientWidth,
      end: document.getElementById('staff').getBoundingClientRect().right - b.right };
  }, i);
  for (let i = 0; i < n; i++) {
    if (i) await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(600);
    const w = await where(i);
    if (w.at < 0 || w.at > 1) problems.push(`note ${i + 1} of ${n} is off the screen`);
    if (w.at > 0.52 && w.left < w.max - 2) problems.push(`note ${i + 1} of ${n} is on the right before the end of the staff is on screen`);
    if (i === n - 1 && w.max > 0 && Math.abs(w.end) > 12) problems.push(`the staff did not stop at its end (${Math.round(w.end)}px off)`);
  }
  const back = await page.evaluate(() => { const s = window.__seen; window.__seen = null; return s.filter((v, i) => i && v < s[i - 1] - 1).length; });
  if (back) problems.push(`the staff slid backwards while playing forwards (${back} times)`);
  return problems;
}

// Play once and Play continuous on Scales and Arpeggios, listening in on every note that sounds.
// Continuous: the last note is played once, doubles as the first of the next time round,
// and the staff slides back to its beginning while it sounds.
async function checkPlayButtons(page) {
  const problems = [], label = async id => (await page.textContent(id)).trim();
  const setBpm = v => page.evaluate(v => { const b = document.getElementById('bpm'); b.value = v; b.dispatchEvent(new Event('change', { bubbles: true })); }, v);
  if (!/Play once$/.test(await label('#playAllBtn')) || !/Play continuous$/.test(await label('#playLoopBtn'))) problems.push('the buttons should say Play once and Play continuous');
  await page.click('#btnArp'); await page.click('#newBtn'); await setBpm(120);
  const n = await page.locator('#staff .note-g').count();
  await page.evaluate(() => {
    // each note uses exactly one looping noise source, so its start marks one note
    const start = AudioBufferSourceNode.prototype.start;
    window.__played = [];
    AudioBufferSourceNode.prototype.start = function (...a) {
      const t = performance.now(), hz = document.getElementById('fFreq').textContent, seen = { t, hz };
      window.__played.push(seen);
      setTimeout(() => { seen.left = document.querySelector('.staff-scroll').scrollLeft; }, 470);
      return start.apply(this, a);
    };
    // the count-in ticks are the only triangle waves
    const ostart = OscillatorNode.prototype.start;
    window.__ticks = [];
    OscillatorNode.prototype.start = function (...a) {
      if (this.type === 'triangle') window.__ticks.push({ t: performance.now(), label: document.querySelector('#playLoopBtn').textContent });
      return ostart.apply(this, a);
    };
  });
  await page.click('#playLoopBtn');
  await page.waitForTimeout(2200);
  const ticks = await page.evaluate(() => window.__ticks), first = await page.evaluate(() => window.__played[0].t);
  if (ticks.map(t => t.label).join() !== '4,3,2,1') problems.push(`the count-in should tick on 4, 3, 2, 1, found "${ticks.map(t => t.label).join()}"`);
  [...ticks.map(t => t.t), first].forEach((t, i, a) => { if (i && Math.abs(t - a[i - 1] - 500) > 200) problems.push(`the count-in is not at the chosen speed (${Math.round(t - a[i - 1])}ms)`); });
  if (!/Stop/.test(await label('#playLoopBtn')) || !/Play once/.test(await label('#playAllBtn'))) problems.push('only the Play continuous button should turn into Stop');
  await page.waitForTimeout((2 * n + 1) * 500);
  await page.click('#playLoopBtn');
  const heard = await page.evaluate(() => window.__played);
  const line = heard.slice(0, n).map(h => h.hz), lap = n - 1;
  if (heard.length < 2 * n) problems.push(`continuous play stopped after ${heard.length} notes`);
  heard.forEach((h, i) => { if (h.hz !== line[i % lap]) problems.push(`continuous play: note ${i + 1} was ${h.hz}, expected ${line[i % lap]}`); });
  for (let i = 1; i < heard.length; i++) if (Math.abs(heard[i].t - heard[i - 1].t - 500) > 200) problems.push(`continuous play: an uneven gap before note ${i + 1} (${Math.round(heard[i].t - heard[i - 1].t)}ms)`);
  if (heard[lap] && heard[lap].left > 5) problems.push(`the staff was not back at its beginning during the last note (${heard[lap].left}px)`);
  await page.waitForTimeout(1200);
  if (await page.evaluate(() => window.__played.length) > heard.length || !/Play continuous/.test(await label('#playLoopBtn'))) problems.push('Stop did not stop continuous play');
  // Play once: the whole line, then it stops by itself
  await page.click('#newBtn'); await page.evaluate(() => { window.__played = []; });
  await page.click('#playAllBtn');
  await page.waitForTimeout(2000 + (n + 2) * 500);
  const once = await page.evaluate(() => window.__played.length);
  if (once !== n || !/Play once/.test(await label('#playAllBtn'))) problems.push(`Play once played ${once} of ${n} notes, or did not stop`);
  const rest = await page.evaluate(() => ({ score: document.getElementById('score').textContent, left: document.querySelector('.staff-scroll').scrollLeft }));
  if (!/^Note 1 /.test(rest.score) || rest.left > 5) problems.push(`after Play once the staff should be back at the beginning: ${JSON.stringify(rest)}`);
  // changing to the scale while it plays stops it
  await page.click('#playLoopBtn'); await page.click('#btnScale');
  if (!/Play continuous/.test(await label('#playLoopBtn'))) problems.push('changing to the scale did not stop continuous play');
  await setBpm(60);
  return problems;
}

async function run(name, contextOptions) {
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const context = await browser.newContext(contextOptions);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.addInitScript(fakeMic);
  await page.goto(page_url + '#sight-reading');

  const problems = [];
  const notes = await page.locator('#staff .note-g').count();
  if (await page.locator('#board .spot').count()) problems.push('the scale circles showed on the Sight Reading fingerboard');
  if (notes < 8) problems.push(`expected at least 8 notes on the staff, found ${notes}`);

  // note names: on by default, the Names button hides them, and the choice survives a reload
  const nameCount = () => page.locator('#staff .note-g text.nm').count();
  const fingCount = () => page.locator('#staff .note-g text.fg').count();
  const namesBefore = await nameCount();
  if (namesBefore < notes) problems.push(`expected a name under each note, found ${namesBefore}`);
  if (await fingCount() < notes) problems.push(`expected a finger under each note, found ${await fingCount()}`);
  // the Settings pop-up: the gear opens it and the ✕ closes it
  if (await page.isVisible('#level')) problems.push('the Settings pop-up should start closed');
  await page.click('#settingsBtn');
  if (!(await page.isVisible('#level'))) problems.push('the Settings button did not open the control panel');
  if (await page.isVisible('#testMode')) problems.push('the "Hide hints until played" box should be gone from Settings');
  await page.click('#settingsClose');
  // the Note names button under the staff cycles ON, OFF, HIDE UNTIL PLAYED
  if (await page.getAttribute('#namesBtn', 'data-mode') !== 'on' || (await page.textContent('#namesBtn')).trim() !== 'NOTE') problems.push('the NOTE button should start on');
  await page.click('#namesBtn');
  if (await page.getAttribute('#namesBtn', 'data-mode') !== 'off' || !/Note names: OFF/.test(await page.textContent('#hintTip')) || !(await page.isVisible('#hintTip'))) problems.push('the NOTE button did not switch off and say so');
  if (await page.isVisible('#level')) problems.push('the ✕ did not close the Settings pop-up');
  // on a phone, Play note, Play all and New exercise share one line, with Start listening full width below
  if (page.viewportSize().width <= 760) {
    const [a, b, c, mic] = await Promise.all(['#playBtn', '#playAllBtn', '#newBtn', '#micBtn'].map(s => page.locator(s).boundingBox()));
    if (Math.abs(a.y - b.y) > 1 || Math.abs(a.y - c.y) > 1) problems.push('the three buttons under the staff are not on one line');
    if (mic.y < a.y + a.height || mic.width < c.x + c.width - a.x - 1) problems.push('Start listening should be full width below the other buttons');
  }
  if (await page.isVisible('#score')) problems.push('the note count should not show');
  if (!(await page.isVisible('#newBtn'))) problems.push('the New exercise button should sit with the staff, not in Settings');
  if (!/Pitch meter/i.test(await page.textContent('.pitch-row h3')) || !(await page.isVisible('.pitch-row .meter'))) problems.push('the Pitch meter line under the staff is missing');
  if (await nameCount() !== 0) problems.push('note names still showing after pressing Names');
  if ((await page.textContent('#bigNote')).trim() !== '?') problems.push('the current note is still named with names off');
  await page.reload();
  if (await nameCount() !== 0) problems.push('note names came back after a reload');
  await page.keyboard.press('n');
  if (await page.getAttribute('#namesBtn', 'data-mode') !== 'hide' || await nameCount() !== 0) problems.push('Note names did not move on to HIDE UNTIL PLAYED');
  await page.keyboard.press('n');
  if (await nameCount() < notes) problems.push('the N key did not turn note names back on');
  // Fingers: off hides them, hide-until-played hides them (nothing played yet), then back on
  await page.click('#fingersBtn');
  if (await fingCount() !== 0) problems.push('fingers still showing with Fingers OFF');
  await page.click('#fingersBtn');
  if (await fingCount() !== 0 || (await page.textContent('#fFinger')).trim() !== '?') problems.push('fingers showing before playing with HIDE UNTIL PLAYED');
  await page.click('#fingersBtn');
  if (await fingCount() < notes) problems.push('the Fingers button did not come back round to ON');

  await page.click('#micBtn');
  await page.waitForTimeout(300);
  const setPitch = hz => page.evaluate(f => { window.__osc.frequency.value = f; }, hz);
  const targetHz = async () => parseFloat(await page.textContent('#fFreq'));

  // the pitch meter: a whole tone out sits just inside the end, and the green zone matches the tolerance setting
  const meter = () => page.evaluate(() => {
    const m = document.querySelector('.pitch-row .meter'), b = m.getBoundingClientRect(), left = b.x + m.clientLeft, half = m.clientWidth / 2;
    const at = x => (x - left - half) / half;   // -1 = left end, 0 = middle, 1 = right end
    const n = m.querySelector('.needle').getBoundingClientRect(), z = m.querySelector('.zone').getBoundingClientRect();
    return { needle: at(n.x + n.width / 2), needleEnds: [at(n.x), at(n.right)], zone: [at(z.x), at(z.right)] };
  });
  const inTune = await targetHz();
  for (const [semis, side] of [[2, 1], [-2, -1]]) {
    await setPitch(inTune * Math.pow(2, semis / 12));
    await page.waitForTimeout(700);
    const m = await meter();
    if (m.needle * side < 0.9 || m.needleEnds.some(e => Math.abs(e) > 1)) problems.push(`a whole tone ${side > 0 ? 'sharp' : 'flat'} should show just inside the end of the meter (needle at ${m.needle.toFixed(2)})`);
    if (side > 0) await page.locator('.staff-card').screenshot({ path: path.join(outDir, `${name}-meter-tone-sharp.png`) });
  }
  for (const tol of [15, 40, 25]) {
    await page.selectOption('#tol', String(tol), { force: true });
    const m = await meter(), want = tol / 212;
    if (Math.abs(m.zone[0] + want) > 0.015 || Math.abs(m.zone[1] - want) > 0.015) problems.push(`the green zone does not match a tolerance of ${tol} cents (${m.zone.map(v => v.toFixed(3))})`);
  }

  // play three correct notes
  for (let i = 0; i < 3; i++) {
    await setPitch(await targetHz());
    await page.waitForTimeout(1000);
  }
  const score = await page.textContent('#score');
  if (!/^Note 4 /.test(score)) problems.push(`after three correct notes the score reads "${score}"`);

  // a held note with short blips (a moment of silence, then a reading an octave low)
  // should still count, as real cello notes often do this
  await setPitch(await targetHz());
  const blips = setInterval(() => page.evaluate(() => {
    const o = window.__osc, f = o.frequency.value;
    o.frequency.value = 0.0001; setTimeout(() => { o.frequency.value = f / 2; }, 60);
    setTimeout(() => { o.frequency.value = f; }, 110);
  }).catch(() => {}), 170);
  await page.waitForTimeout(1500);
  clearInterval(blips);
  await page.waitForTimeout(150);
  const score2 = await page.textContent('#score');
  if (!/^Note 5 /.test(score2)) problems.push(`a held note with short blips did not count: the score reads "${score2}"`);

  // play a wrong note (two semitones high) and expect feedback
  await setPitch((await targetHz()) * Math.pow(2, 2 / 12));
  await page.waitForTimeout(1200);
  const verdict = await page.textContent('#verdict');
  if (!/too high/.test(verdict)) problems.push(`a wrong note gave the verdict "${verdict}"`);

  // Play all counts in 4, 3, 2, 1 with a tick on each at the chosen speed, then shows Stop, plays once and stays at the end
  await page.click('#micBtn');
  await page.evaluate(() => {
    const b = document.getElementById('bpm'); b.value = 120; b.dispatchEvent(new Event('change', { bubbles: true }));
    const start = OscillatorNode.prototype.start;   // the ticks are the only triangle waves
    window.__ticks = [];
    OscillatorNode.prototype.start = function (...a) {
      if (this.type === 'triangle') window.__ticks.push({ t: performance.now(), label: document.querySelector('#playAllBtn').textContent });
      return start.apply(this, a);
    };
  });
  if (await page.isVisible('#playLoopBtn')) problems.push('Play continuous should only be on Scales and Arpeggios');
  await page.click('#playAllBtn');
  await page.waitForTimeout(2200);
  const ticks = await page.evaluate(() => window.__ticks);
  if (ticks.map(t => t.label).join() !== '4,3,2,1') problems.push(`the Play all count-in should tick on 4, 3, 2, 1, found "${ticks.map(t => t.label).join()}"`);
  ticks.forEach((t, i) => { if (i && Math.abs(t.t - ticks[i - 1].t - 500) > 200) problems.push(`the Play all ticks are not at the chosen speed (${Math.round(t.t - ticks[i - 1].t)}ms)`); });
  if (!/Stop/.test(await page.textContent('#playAllBtn'))) problems.push('Play all did not turn into Stop after the count-in');
  await page.click('#playAllBtn');
  if (!/Play all/.test(await page.textContent('#playAllBtn'))) problems.push('pressing Stop did not stop Play all');
  await page.click('#newBtn'); await page.click('#playAllBtn');
  await page.waitForTimeout(2000 + (notes + 2) * 500);
  const end = await page.textContent('#score');
  if (!end.startsWith(`Note ${notes} of ${notes} `) || !/Play all/.test(await page.textContent('#playAllBtn'))) problems.push(`Play all should finish and stay on the last note, found "${end}"`);

  const shot = path.join(outDir, `check-${name}.png`);
  await page.screenshot({ path: shot, fullPage: true });
  problems.push(...await checkStaffScroll(page));
  await browser.close();
  return { name, errors, problems, shot };
}

// The Scales and Arpeggios page: the right number of notes, the microphone moves along,
// and the link back to the star works.
async function runScales(name, contextOptions) {
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const context = await browser.newContext(contextOptions);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.addInitScript(fakeMic);
  await page.goto(page_url + '#scales');
  const problems = [];
  const count = () => page.locator('#staff .note-g').count();

  // the key comes from the star (the address), shown as a big title; Scale / Arpeggio are two linked buttons
  const setKey = async k => { await page.evaluate(k => { location.hash = 'scales?key=' + k; }, k); await page.waitForSelector(`#khName[data-key="${k}"]`); };
  const setType = async t => { await page.click(t === 'scale' ? '#btnScale' : '#btnArp'); };
  if (!(await page.isVisible('#khName'))) problems.push('the Scales page did not show the key title');
  if (await page.isVisible('#scKey')) problems.push('the Scales page still shows a key dropdown');
  await setKey('C');
  await page.click('#settingsBtn');
  if (await page.isVisible('#level')) problems.push('the Scales tab still shows the Level dropdown');
  await page.selectOption('#scOct', '2');
  if (await page.isVisible('#scMinor')) problems.push('the minor scale form shows for a major key');
  await page.keyboard.press('Escape');
  if (await page.isVisible('#scOct')) problems.push('Esc did not close the Settings pop-up');
  await setType('scale');
  if (await count() !== 29) problems.push(`a two-octave C major scale should have 29 notes, found ${await count()}`);
  await setType('arpeggio');
  if (await page.getAttribute('#btnArp', 'aria-pressed') !== 'true' || await page.getAttribute('#btnScale', 'aria-pressed') !== 'false')
    problems.push('pressing Arpeggio did not release Scale');
  if (await count() !== 13) problems.push(`a two-octave C major arpeggio should have 13 notes, found ${await count()}`);
  // the fingerboard shows every different note of the line, named, with only the current one green
  await setType('scale');
  const spots = await page.locator('#board .spot').count(), green = await page.locator('#board .spot.now text').allTextContents();
  if (spots !== 15) problems.push(`two octaves of C major should put 15 circles on the fingerboard, found ${spots}`);
  if (green.join() !== 'C') problems.push(`the green circle should say C, found "${green.join()}"`);
  await page.keyboard.press('ArrowRight');
  const next = await page.locator('#board .spot.now text').allTextContents();
  if (next.join() !== 'D') problems.push(`after moving on, the green circle should say D, found "${next.join()}"`);
  // every key draws without errors, in every form
  const keys = ['C','Db','D','Eb','E','F','F#','G','Ab','A','Bb','B','cm','c#m','dm','ebm','em','fm','f#m','gm','g#m','am','bbm','bm','Gb','d#m'];
  for (const k of keys) for (const t of ['scale', 'arpeggio']) { await setKey(k); await setType(t); }
  // fingerings checked by Emily (ABRSM): the finger under each note going up two octaves, then the same coming down
  const checked = [
    ['Eb', 'scale', '2 4 0 1 2 4 0 1 2 1 2 4 1 3 4'], ['Eb', 'arpeggio', '2 0 2 1 1 4 2'],
    ['cm', 'scale', '0 1 2 4 0 1 3 4 0 1 2 4 1 3 4'], ['cm', 'arpeggio', '0 2 0 4 1 4 2'],
    ['Bb', 'scale', '2 4 0 1 2 4 0 1 2 1 2 4 1 2 3'], ['Bb', 'arpeggio', '2 1 4 2 1 3 2'],
    ['gm', 'scale', '0 1 2 4 0 1 3 4 0 1 2 4 1 3 4'], ['gm', 'arpeggio', '0 2 0 1 4 1 4'],
    ['F', 'scale', '4 0 1 2 4 0 1 2 4 0 1 2 4 1 2'], ['F', 'arpeggio', '4 1 4 2 1 4 2'],
    ['dm', 'scale', '1 3 4 0 1 2 4 0 1 2 4 0 1 3 4'], ['dm', 'arpeggio', '1 4 1 0 2 0 4'],
    ['C', 'scale', '0 1 3 4 0 1 3 4 0 1 2 4 0 1 2'], ['C', 'arpeggio', '0 3 0 4 1 4 2'],
    ['am', 'scale', '1 3 4 0 1 2 4 0 1 2 1 3 1 3 4'], ['am', 'arpeggio', '1 4 1 0 1 4 4'],
    ['G', 'scale', '0 1 3 4 0 1 3 4 0 1 2 4 1 3 4'], ['G', 'arpeggio', '0 3 0 1 4 1 4'],
    ['em', 'scale', '1 3 0 1 2 3 1 2 4 1 2 4 1 3 4'], ['em', 'arpeggio', '3 0 3 1 1 4 2'],
    ['D', 'scale', '1 2 4 0 1 2 4 0 1 3 4 0 1 3 4'], ['D', 'arpeggio', '1 4 1 0 3 0 4'],
    ['A', 'scale', '1 2 4 0 1 2 4 0 1 3 1 3 1 3 4'], ['A', 'arpeggio', '1 1 4 2 1 3 2'],
  ];
  for (const [k, t, up] of checked) {
    await setKey(k); await setType(t);
    const want = up.split(' '), got = await page.locator('#staff .note-g text.fg').allTextContents();
    if (got.join(' ') !== want.concat(want.slice(0, -1).reverse()).join(' ')) problems.push(`${k} ${t}: expected fingers ${up} and back, found ${got.join(' ')}`);
  }
  // one octave of E minor has a fingering of its own
  const setOct = async o => { await page.click('#settingsBtn'); await page.selectOption('#scOct', o); await page.click('#settingsClose'); };
  await setKey('em'); await setType('scale'); await setOct('1');
  const oneOct = (await page.locator('#staff .note-g text.fg').allTextContents()).join(' ');
  if (oneOct !== '2 4 0 1 3 4 1 2 1 4 3 1 0 4 2') problems.push(`one octave of E minor: found fingers ${oneOct}`);
  await setOct('2');
  await setKey('am'); await setType('scale');
  await page.click('#settingsBtn');
  const minorShown = await page.isVisible('#scMinor');
  await page.click('#settingsClose');
  if (!minorShown) problems.push('the minor scale form does not show for A minor');
  if (keys.length !== 26) problems.push(`expected 26 keys, found ${keys.length}`);
  if (await page.isVisible('#spellToggle')) problems.push('the Sharps / Flats buttons show for A minor');
  // Sharps / Flats: the same sounds written the other way, on the title, the staff and the fingerboard
  const look = () => page.evaluate(() => ({
    title: document.getElementById('khName').textContent, sig: document.getElementById('sigStaff').textContent,
    hz: document.getElementById('fFreq').textContent, spots: [...document.querySelectorAll('#board .spot text')].map(t => t.textContent).join(' '),
    on: ['btnSharps', 'btnFlats'].filter(id => document.getElementById(id).getAttribute('aria-pressed') === 'true').join() }));
  for (const [sharp, flat, sName, fName] of [['F#', 'Gb', 'F♯ major', 'G♭ major'], ['d#m', 'ebm', 'D♯ minor', 'E♭ minor']]) {
    await setKey(sharp);
    if (!(await page.isVisible('#spellToggle'))) problems.push(`no Sharps / Flats buttons for ${sName}`);
    const labels = (await page.locator('#spellToggle button').allTextContents()).join();
    if (labels !== `${sName},${fName}`) problems.push(`the two key buttons should say ${sName} and ${fName}, found "${labels}"`);
    // wide screens: the key pair sits left of Scale / Arpeggio with a clear gap; phones: directly above
    const kb = await page.locator('#spellToggle').boundingBox(), tb = await page.locator('#typeToggle').boundingBox();
    if (page.viewportSize().width > 980 ? !(kb.y === tb.y && tb.x - kb.x - kb.width >= 30) : !(kb.x === tb.x && kb.y + kb.height <= tb.y))
      problems.push(`the key buttons are in the wrong place for ${sName}`);
    const a = await look();
    await page.click('#btnFlats'); const b = await look();
    if (a.title !== sName || a.on !== 'btnSharps' || !a.sig.includes('♯') || a.spots.includes('♭')) problems.push(`${sName} is wrong: ${JSON.stringify(a)}`);
    if (b.title !== fName || b.on !== 'btnFlats' || !b.sig.includes('♭') || b.spots.includes('♯')) problems.push(`${fName} is wrong: ${JSON.stringify(b)}`);
    if (a.hz !== b.hz) problems.push(`${sName} and ${fName} start on different pitches: ${a.hz}, ${b.hz}`);
    await page.reload();
    if ((await look()).title !== fName) problems.push(`a reload lost the choice of ${fName}`);
    await page.click('#btnSharps');
    if ((await look()).title !== sName) problems.push(`Sharps did not go back to ${sName}`);
  }

  // the key's name and signature open a list of every key, in alphabetical order; choosing one stays on the same button
  await setKey('Bb');
  for (const [type, pick, want] of [['#btnArp', 'am', 'A minor'], ['#btnSight', 'Gb', 'G♭ major'], ['#btnScale', 'c#m', 'C♯ minor']]) {
    await page.click(type);
    await page.click('#keyBtn', { position: { x: 20, y: 20 } });
    const names = await page.locator('#keyList button').evaluateAll(bs => bs.map(b => b.lastChild.textContent));
    if (names.length !== 26 || names.slice(0, 7).join() !== 'A major,A minor,A♭ major,B major,B minor,B♭ major,B♭ minor') problems.push(`the key list is wrong: ${names.join()}`);
    const lb = await page.locator('#keyList').boundingBox(), vp = page.viewportSize();
    if (lb.x < 0 || lb.x + lb.width > vp.width || lb.y + lb.height > vp.height) problems.push('the key list does not fit on the screen');
    if (type === '#btnArp') await page.screenshot({ path: path.join(outDir, `check-keylist-${name}.png`) });
    await page.click(`#keyList [data-key="${pick}"]`);
    if (await page.isVisible('#keyList') || await page.textContent('#khName') !== want) problems.push(`choosing ${want} from the key list gave ${await page.textContent('#khName')}`);
    if (await page.getAttribute(type, 'aria-pressed') !== 'true') problems.push('changing key moved off the chosen button');
    if (!page.url().endsWith('key=' + encodeURIComponent(pick))) problems.push(`the address did not follow the key list to ${want}`);
  }
  await page.click('#keyBtn'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter');
  if (await page.textContent('#khName') !== 'D major' || await page.isVisible('#keyList')) problems.push('the arrow keys and Enter did not choose from the key list');
  await page.click('#keyBtn'); await page.keyboard.press('Escape');
  if (await page.isVisible('#keyList')) problems.push('Esc did not close the key list');
  await page.click('#keyBtn'); await page.click('.staff-card', { position: { x: 5, y: 5 }, force: true });
  if (await page.isVisible('#keyList')) problems.push('a tap elsewhere did not close the key list');

  // Sight Reading, the third button: this key only, starting on its key note, with the sight-reading buttons and settings
  await page.click('#btnSight');
  if (await page.getAttribute('#btnSight', 'aria-pressed') !== 'true' || await page.getAttribute('#btnScale', 'aria-pressed') !== 'false') problems.push('pressing Sight Reading did not release Scale');
  if (!/Play all/.test(await page.textContent('#playAllBtn')) || await page.isVisible('#playLoopBtn') || (await page.textContent('#newBtn')).trim() !== 'New exercise') problems.push('Sight Reading on a practice page should have Play all and New exercise, and no Play continuous');
  if (await page.isVisible('.cur-key') || await page.isVisible('#starKeys')) problems.push('a practice page should name its key once, in the title');
  if (!(await page.isVisible('#khName'))) problems.push('the key title went away on Sight Reading');
  const choose = (id, v) => page.selectOption(id, v, { force: true });
  const first = () => page.locator('#staff .note-g text.nm').first().textContent();
  const levels = await page.$$eval('#level option', os => os.map(o => o.value));
  for (const k of keys) {
    await setKey(k);
    const title = await page.textContent('#khName'), tonic = title.split(' ')[0], openOk = ['C', 'am', 'G', 'dm', 'gm'].includes(k);
    if (await page.$eval('#level option[value=open]', o => o.disabled) === openOk) problems.push(`Open strings should ${openOk ? '' : 'not '}be offered in ${title}`);
    for (const lv of levels) for (const style of ['step', 'leaps', 'random']) {
      if (lv === 'open' && !openOk) continue;
      await choose('#level', lv); await choose('#style', style);
      if (await first() !== tonic) problems.push(`${title} sight reading (${lv}, ${style}) starts on ${await first()}`);
      if (await count() !== 12) problems.push(`${title} sight reading (${lv}, ${style}) has ${await count()} notes`);
    }
    if (await page.textContent('#stTitle') !== `${title} sight reading`) problems.push(`the STATS title for ${title} is "${await page.textContent('#stTitle')}"`);
  }
  // a saved Open strings level gives way to the next one up in a key it doesn't suit, and comes back in one it does
  await setKey('C'); await choose('#level', 'open'); await setKey('Eb');
  if (await page.inputValue('#level') !== 'cg1' || await first() !== 'E♭') problems.push('E flat should not use the Open strings level');
  await setKey('C');
  if (await page.inputValue('#level') !== 'open') problems.push('the Open strings level was not kept for C major');
  await choose('#level', 'all1'); await choose('#style', 'step');
  await page.reload();
  if (await page.getAttribute('#btnSight', 'aria-pressed') !== 'true') problems.push('a reload lost the choice of Sight Reading');
  await setKey('F#');   // the widest title panel: five buttons
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  if (wide > 0) problems.push(`the page is ${wide}px wider than the screen with five buttons`);
  await page.screenshot({ path: path.join(outDir, `check-practice-sight-${name}.png`), fullPage: true });

  await setKey('D');
  await setType('scale');
  await page.click('#micBtn');
  await page.waitForTimeout(300);
  const setPitch = hz => page.evaluate(f => { window.__osc.frequency.value = f; }, hz);
  for (let i = 0; i < 3; i++) {
    await setPitch(parseFloat(await page.textContent('#fFreq')));
    await page.waitForTimeout(1000);
  }
  const score = await page.textContent('#score');
  if (!/^Note 4 of 29/.test(score)) problems.push(`after three correct scale notes the score reads "${score}"`);

  const shot = path.join(outDir, `check-scales-${name}.png`);
  await page.screenshot({ path: shot, fullPage: true });

  // a reload stays on the scales page, and the link goes back to the Circle of Fifths
  await page.reload();
  if (!(await page.isVisible('#khName'))) problems.push('the Scales page did not survive a reload');
  problems.push(...await checkStaffScroll(page));
  problems.push(...await checkPlayButtons(page));
  await page.click('#toStar');
  await page.waitForTimeout(200);
  if (!(await page.isVisible('#home .key'))) problems.push('"Back to the Circle of Fifths" did not show the star');
  await browser.close();
  return { name: 'scales ' + name, errors, problems, shot };
}

// The Circle of Fifths home page: picking keys, the centre button, and the two halves of a zoomed diamond.
async function runStar(name, contextOptions) {
  const browser = await chromium.launch();
  const context = await browser.newContext(contextOptions);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(page_url);
  const problems = [];
  const keys = page.locator('#home .key');
  if (await keys.count() !== 12) problems.push(`expected 12 diamonds, found ${await keys.count()}`);
  if (await page.isVisible('#staff')) problems.push('the practice page shows on the home page');
  const shot = path.join(outDir, `check-star-${name}.png`);
  await page.screenshot({ path: shot });
  // nothing picked: the centre button gives every key
  await page.click('#hubcap', { force: true });
  await page.waitForSelector('#starKeys');
  if (!/All 12 keys/.test(await page.textContent('#starKeys'))) problems.push('with nothing picked, the centre button did not give all 12 keys');
  await page.click('#toStar');
  await page.waitForSelector('#home .key');
  // pick C/Am (top) and F/Dm (last), then the centre button: only those two keys
  await keys.nth(0).click({ force: true }); await keys.nth(11).click({ force: true });
  await page.waitForTimeout(500);
  const ops = await keys.evaluateAll(els => els.map(e => +(e.style.opacity || 1)));
  if (!(ops[0] > .9 && ops[11] > .9 && ops[5] < .5)) problems.push(`picked diamonds should stay bright and others fade, got ${ops.map(o => o.toFixed(2)).join(' ')}`);
  await page.click('#hubcap', { force: true });
  await page.waitForSelector('#newBtn');
  const seen = new Set();
  for (let i = 0; i < 50; i++) { await page.click('#newBtn'); seen.add(await page.textContent('#thisKey')); }
  const want = ['C major', 'A minor', 'F major', 'D minor'];
  if ([...seen].some(k => !want.includes(k)) || seen.size !== 4) problems.push(`picking C and F gave the keys: ${[...seen].join(', ')}`);
  // zoom in on G/Em (second click) and click the bottom half: E minor scales
  await page.click('#toStar');
  await page.waitForSelector('#home .key');
  await keys.nth(1).click({ force: true }); await keys.nth(1).click({ force: true });
  await page.waitForTimeout(1700);
  const box = await page.locator('#home .key.on .half[data-half=min]').boundingBox();
  if (!box) problems.push('no zoomed diamond after two clicks');
  else {
    await page.mouse.click(box.x + box.width / 2, box.y + box.height * 0.4);
    await page.waitForSelector('#khName');
    const k = await page.getAttribute('#khName', 'data-key');
    if (k !== 'em') problems.push(`the bottom half of G/Em opened the scales page for "${k}"`);
  }
  // the Help Button stays switched on as you move between screens, until switched off
  await page.click('#helpBtn');
  if (await page.getAttribute('#helpBtn', 'aria-pressed') !== 'true') problems.push('the Help Button did not switch on');
  // on the Scales page, the Help Boxes start with the Scale / Arpeggio buttons and step on with Next
  await page.waitForTimeout(300);
  if (!/^Scale, Arpeggio or Sight Reading\? Tap the one you want to practice$/.test(await page.textContent('#tourText')) || !(await page.isVisible('#tourBox'))) problems.push('the first Scales Help Box did not appear');
  await page.click('#tourNext');
  if (!/Change your settings here/.test(await page.textContent('#tourText'))) problems.push('Next did not move to the second Help Box');
  await page.click('#tourNext'); await page.click('#tourNext');
  if (!/Turn hints on and off here/.test(await page.textContent('#tourText'))) problems.push('the fourth Help Box should be the hints one');
  // the NOTE / FINGER label shows in front of the Help Boxes: at its middle, nothing else is on top
  await page.click('#fingersBtn');
  const tipOnTop = await page.evaluate(() => {
    const t = document.getElementById('hintTip'), box = document.getElementById('tourBox'), r = t.getBoundingClientRect();
    const old = box.style.cssText;                       // put the box right over the label, then see which one is in front
    box.style.left = (r.left + scrollX - 20) + 'px'; box.style.top = (r.top + scrollY - 20) + 'px';
    t.style.pointerEvents = 'auto';
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    t.style.pointerEvents = ''; box.style.cssText = old;
    return t.classList.contains('show') && top === t;
  });
  if (!tipOnTop) problems.push('the NOTE / FINGER label is hidden behind the Help Box');
  await page.click('#fingersBtn'); await page.click('#fingersBtn');   // back to where it was
  await page.click('#tourNext');
  // to the fingerboard (box 6) and on to the last box, the page glides instead of jumping: it passes through places in between
  for (const [n, way] of [[6, 1], [7, -1]]) {
    const ys = await page.evaluate(() => new Promise(done => {
      const seen = [scrollY], t0 = performance.now();
      document.getElementById('tourNext').click();
      const look = () => { seen.push(scrollY); performance.now() - t0 < 5000 && !document.getElementById('tourBox').classList.contains('show') ? requestAnimationFrame(look) : done(seen); };
      requestAnimationFrame(look);
    }));
    const a = ys[0], b = ys[ys.length - 1], between = new Set(ys.filter(y => y > Math.min(a, b) + 2 && y < Math.max(a, b) - 2)).size;
    if ((b - a) * way < 40 || between < 4) problems.push(`the page did not glide to Help Box ${n} (from ${a} to ${b}, ${between} places in between)`);
    if (!(await page.isVisible('#tourBox'))) problems.push(`Help Box ${n} did not appear after the glide`);
  }
  if ((await page.textContent('#tourNext')).trim() !== 'OK!') problems.push('the last Help Box button should say "OK!"');
  await page.click('#tourNext');
  if (await page.$eval('body', b => b.classList.contains('help-on')) || await page.isVisible('#tourBox')) problems.push('"OK!" did not switch Help off');
  await page.click('#helpBtn'); await page.waitForTimeout(200);
  await page.click('#toStar'); await page.waitForSelector('#home .key');
  if (await page.getAttribute('#helpBtn', 'aria-pressed') !== 'true' || !(await page.isVisible('#helpBtn'))) problems.push('the Help Button did not stay on when going back to the star');
  // the star's Help Boxes: three to start with, a fourth once a key is picked
  await page.waitForTimeout(400);
  const shown = () => page.locator('#home .helpbox.show').count();
  if (await shown() !== 3) problems.push(`with help on, the star should show 3 Help Boxes, found ${await shown()}`);
  const cls = id => page.getAttribute(id, 'class');
  if (!/\blit\b/.test(await cls('#hb0'))) problems.push('the "What do you want to do?" box should start lit up');
  // where the boxes start: level with B flat and E on a wide screen; on a phone, sight reading is below the question box
  const bb = await page.locator('#hb1').boundingBox(), eb = await page.locator('#hb2').boundingBox(), qb = await page.locator('#hb0').boundingBox();
  if (page.viewportSize().width > 780) {
    const level = async (box, i) => { const d = await page.locator('#home .key').nth(i).boundingBox(); const m = box.y + box.height / 2; return m > d.y && m < d.y + d.height; };
    if (!(await level(bb, 10)) || !(await level(eb, 4))) problems.push('the Help Boxes are not level with the B flat and E diamonds');
  } else if (bb.y < qb.y + qb.height) problems.push('on a phone the sight reading Help Box is not below the question box');
  if (await page.isVisible('#hb1 .more')) problems.push('the sight reading Help Box should show only its title to start with');
  // tapping a box: the other one goes, and its explanation appears
  await page.click('#hb1'); await page.waitForTimeout(100);
  if (await page.isVisible('#hb2')) problems.push('tapping the sight reading Help Box did not hide the scales one');
  if (!(await page.isVisible('#hb1 .more'))) problems.push('tapping the sight reading Help Box did not show its explanation');
  await page.locator('#home .key').nth(3).click({ force: true }); await page.waitForTimeout(300);
  if (!(await page.isVisible('#hb3'))) problems.push('picking a key with help on did not show the "Now tap here" Help Box');
  // to an Exercise Page and back: the flow chart starts again
  await page.click('#hubcap', { force: true }); await page.waitForSelector('#toStar');
  await page.click('#toStar'); await page.waitForSelector('#home .key'); await page.waitForTimeout(400);
  if (await shown() !== 3 || await page.isVisible('#hb1 .more')) problems.push('coming back to the star did not start the Help Boxes again');
  await page.click('#hb2'); await page.waitForTimeout(100);
  if (!/\blit\b/.test(await cls('#hb2')) || !/\bdim\b/.test(await cls('#hb0'))) problems.push('tapping the scales Help Box did not light it and dim the question box');
  if (await page.isVisible('#hb1')) problems.push('tapping the scales Help Box did not hide the sight reading one');
  if (!(await page.isVisible('#hb2 .more'))) problems.push('tapping the scales Help Box did not show its explanation');
  await page.click('#helpBtn');
  if (await page.$eval('body', b => b.classList.contains('help-on'))) problems.push('the Help Button did not switch off');
  await browser.close();
  return { name: 'star ' + name, errors, problems, shot };
}

// A phone turned on its side: the whole staff panel (staff, pitch meter and buttons) must fit on the screen at once,
// at every level, length, kind of scale and number of octaves. 280px is what a Galaxy S24 has left under Chrome's address bar.
async function runSideways() {
  const ROOM = 280;
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 360, height: 660 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await context.newPage();
  const errors = [], problems = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(page_url + '#sight-reading?keys=C');
  await page.waitForSelector('#staff .note-g');
  await page.setViewportSize({ width: 780, height: ROOM });   // turn the phone while the page is open
  await page.waitForTimeout(400);
  const look = async what => {
    const m = await page.evaluate(() => {
      const box = s => document.querySelector(s).getBoundingClientRect(), card = box('.staff-card'), n = box('#namesBtn'), f = box('#fingersBtn'), s = box('.staff-scroll');
      // the lowest notes and their stems must stay clear of the names under them
      const crowded = [...document.querySelectorAll('#staff .note-g')].some(g => {
        const nm = g.querySelector('.nm'); if (!nm) return false;
        return [...g.querySelectorAll('ellipse, line')].some(e => e.getBoundingClientRect().bottom > nm.getBoundingClientRect().top + 3);
      });
      const cut = [...document.querySelectorAll('#staff .note-g ellipse, #staff .note-g line')].some(e => e.getBoundingClientRect().top < s.top);
      return { h: card.height, wide: document.documentElement.scrollWidth - innerWidth, buttons: f.top >= n.bottom && f.bottom <= s.bottom, crowded, cut,
        outside: [...document.querySelectorAll('.staff-card button, .staff-card .meter')].some(b => b.getBoundingClientRect().right > card.right - 8 || b.getBoundingClientRect().bottom > card.bottom) };
    });
    tallest = Math.max(tallest, m.h);
    if (m.h > ROOM) problems.push(`${what}: the staff panel is ${Math.round(m.h)}px tall, more than the ${ROOM}px there is`);
    if (m.wide > 0) problems.push(`${what}: the page is wider than the screen`);
    if (!m.buttons) problems.push(`${what}: the NOTE and FINGER buttons overlap or stick out`);
    if (m.crowded) problems.push(`${what}: a low note touches its name`);
    if (m.cut) problems.push(`${what}: a high note is cut off`);
    if (m.outside) problems.push(`${what}: something sticks out of the staff panel`);
  };
  let tallest = 0;
  const choose = (id, v) => page.evaluate(([id, v]) => { const s = document.getElementById(id); s.value = v; s.dispatchEvent(new Event('change', { bubbles: true })); }, [id, v]);
  const values = id => page.$$eval(`#${id} option`, os => os.filter(o => !o.disabled).map(o => o.value));
  await look('after turning the phone');
  const shot = path.join(outDir, 'check-sideways.png');
  await page.evaluate(() => document.querySelector('.staff-card').scrollIntoView({ block: 'center', behavior: 'instant' }));
  await page.screenshot({ path: shot });
  for (const level of await values('level')) for (const length of await values('length')) {
    await choose('level', level); await choose('length', length);
    for (let i = 0; i < 4; i++) { await page.click('#newBtn'); await look(`sight reading, level ${level}, ${length} notes`); }
  }
  for (const key of ['c', 'a', 'fs', 'ebm']) {
    await page.goto(page_url + '#scales?key=' + key); await page.waitForSelector('#khName');
    for (const oct of await values('scOct')) for (const type of ['#btnScale', '#btnArp']) {
      await choose('scOct', oct); await page.click(type); await look(`${key} ${type}, ${oct} octaves`);
    }
  }
  await browser.close();
  return { name: `sideways phone (tallest ${Math.round(tallest)}px)`, errors, problems: [...new Set(problems)], shot };
}

// The STATS box: only plays finished with the microphone count, each kind of exercise keeps its own, and they survive a reload.
async function runStats(name, contextOptions) {
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const page = await (await browser.newContext(contextOptions)).newPage();
  const errors = [], problems = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.addInitScript(fakeMic);
  await page.goto(page_url + '#scales?key=C');
  const setPitch = hz => page.evaluate(f => { window.__osc.frequency.value = f; }, hz);
  const at = async () => parseInt((await page.textContent('#score')).slice(5));
  const done = () => page.evaluate(() => document.getElementById('banner').classList.contains('show'));
  // plays to the end, first holding a wrong note on the notes listed in `wrong` (counted from 1)
  const play = async (wrong = []) => {
    for (let i = await at(); !(await done()); i++) {
      const hz = parseFloat(await page.textContent('#fFreq'));
      if (wrong.includes(i)) { await setPitch(hz * Math.pow(2, 3 / 12)); await page.waitForFunction(() => /too (high|low)/.test(document.getElementById('verdict').textContent), null, { timeout: 8000 }); }
      await setPitch(hz);
      await page.waitForFunction(i => document.getElementById('banner').classList.contains('show') || parseInt(document.getElementById('score').textContent.slice(5)) > i, i, { timeout: 8000 });
    }
    await setPitch(0.0001);
  };
  const box = () => page.evaluate(() => {
    const t = id => document.getElementById(id).textContent, none = !document.getElementById('stNone').hidden;
    return [t('stTitle'), t('stSub'), none ? 'none' : [t('stPlays'), t('stLast'), t('stAvg'), document.querySelectorAll('#stGraph .play').length].join(' '),
      none ? '' : [...document.querySelectorAll('#stTricky li')].map(l => l.textContent).join()].join(' / ');
  });
  const expect = async (want, when) => { const got = await box(); if (got !== want) problems.push(`${when}: STATS should show "${want}", found "${got}"`); };
  const choose = (id, v) => page.selectOption(id, v, { force: true });
  await choose('#scOct', '1'); await page.click('#btnArp');
  await expect('C major arpeggio / 1 octave · MEDIUM / none / ', 'before the first play');
  await page.click('#micBtn'); await page.waitForTimeout(300);
  await play([2]);                              // C E G C G E C: 6 of 7 first time
  await expect('C major arpeggio / 1 octave · MEDIUM / 1 86% 86% 1 / ', 'after one play');
  await page.click('#newBtn'); await play([2, 6]);
  await expect('C major arpeggio / 1 octave · MEDIUM / 2 71% 79% 2 / E2missed 75%', 'after two plays');
  // stopping part way, or skipping to the end, does not count
  await page.click('#newBtn'); for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowRight');
  await play(); await page.click('#newBtn');
  await expect('C major arpeggio / 1 octave · MEDIUM / 2 71% 79% 2 / E2missed 75%', 'after skipping to the last note');
  for (const [id, v, what] of [['#tol', '15', '1 octave · HARD'], ['#tol', '40', '1 octave · EASY'], ['#scOct', '2', '2 octaves · EASY']]) {
    await choose(id, v); await expect(`C major arpeggio / ${what} / none / `, `after changing ${id}`);
  }
  // out of tune: 30 cents sharp for a second is a miss (orange) on MEDIUM and HARD but not on EASY; a quick adjustment is never one
  await choose('#scOct', '1');
  const second = async (tol, cents, ms) => {
    await choose('#tol', tol); await setPitch(0.0001); await page.click('#newBtn'); await page.waitForTimeout(450);
    const hz = parseFloat(await page.textContent('#fFreq'));
    await setPitch(hz * Math.pow(2, cents / 1200)); await page.waitForTimeout(ms); await setPitch(hz);
    await page.waitForFunction(() => parseInt(document.getElementById('score').textContent.slice(5)) > 1, null, { timeout: 8000 });
    return page.evaluate(() => document.querySelector('#staff .note-g[data-i="0"] ellipse').getAttribute('fill') === '#c07f0c' ? 'orange' : 'green');
  };
  for (const [tol, cents, ms, want] of [['40', 30, 1000, 'green'], ['25', 30, 1000, 'orange'], ['25', -30, 1000, 'orange'], ['15', 20, 1000, 'orange'], ['25', 20, 1000, 'green'], ['25', 35, 250, 'green'], ['25', 300, 1000, 'orange']]) {
    const got = await second(tol, cents, ms);
    if (got !== want) problems.push(`tolerance ${tol}, ${cents} cents out for ${ms}ms: the note should be ${want}, found ${got}`);
  }
  await setPitch(0.0001);
  await choose('#tol', '25'); await choose('#scOct', '1'); await page.click('#btnScale');
  await expect('C major scale / 1 octave · MEDIUM / none / ', 'on the scale');
  await page.reload(); await page.click('#btnArp');
  await expect('C major arpeggio / 1 octave · MEDIUM / 2 71% 79% 2 / E2missed 75%', 'after a reload');
  const shot = path.join(outDir, `check-stats-${name}.png`);
  await page.locator('#stats').screenshot({ path: shot });
  // Sight Reading: the box follows the key on the stave, whichever keys were picked together
  await page.goto(page_url + '#sight-reading?keys=C,F'); await choose('#length', '8');
  const key = async () => (await page.textContent('#thisKey')).trim(), sub = '1st position — all strings · MEDIUM';
  const until = async k => { for (let i = 0; i < 80 && await key() !== k; i++) await page.click('#newBtn'); };
  await until('D minor');
  await page.click('#micBtn'); await page.waitForTimeout(300); await play();
  await expect(`D minor sight reading / ${sub} / 1 100% 100% 1 / `, 'after sight-reading in D minor');
  await until('F major');
  await expect(`F major sight reading / ${sub} / none / `, 'with its relative major on the stave');
  await page.goto(page_url + '#sight-reading?keys=F,Bb'); await until('D minor');
  await expect(`D minor sight reading / ${sub} / 1 100% 100% 1 / `, 'back in D minor with other keys picked');
  // the practice page for the same key shares those scores
  await page.goto(page_url + '#scales?key=dm'); await page.click('#btnSight');
  await expect(`D minor sight reading / ${sub} / 1 100% 100% 1 / `, 'on the D minor practice page');
  await browser.close();
  return { name: 'stats ' + name, errors, problems, shot };
}

(async () => {
  const desk = { viewport: { width: 1280, height: 900 } }, phone = { ...devices['iPhone 13'] };
  const parts = {
    star: [() => runStar('desktop', desk), () => runStar('phone', phone)],
    sight: [() => run('desktop', desk), () => run('phone', phone)],
    scales: [() => runScales('desktop', desk), () => runScales('phone', phone)],
    stats: [() => runStats('desktop', desk), () => runStats('phone', phone)],
    sideways: [() => runSideways()],
  };
  const only = process.argv[3];
  if (only && !parts[only]) { console.error(`unknown part "${only}": use ${Object.keys(parts).join(', ')}`); process.exit(2); }
  const results = [];
  for (const test of only ? parts[only] : Object.values(parts).flat()) results.push(await test());
  let ok = true;
  for (const r of results) {
    const bad = [...r.errors.map(e => 'script error: ' + e), ...r.problems];
    console.log(`${r.name}: ${bad.length ? 'FAIL' : 'ok'}  (screenshot: ${r.shot})`);
    bad.forEach(b => console.log('  - ' + b));
    if (bad.length) ok = false;
  }
  process.exit(ok ? 0 : 1);
})();
