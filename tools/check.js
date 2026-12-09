// Quick local check of index.html in headless Chromium, with a fake microphone.
// Usage: node tools/check.js [output-folder-for-screenshots]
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

async function run(name, contextOptions) {
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const context = await browser.newContext(contextOptions);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.addInitScript(fakeMic);
  await page.goto(page_url);

  const problems = [];
  const notes = await page.locator('#staff .note-g').count();
  if (notes < 8) problems.push(`expected at least 8 notes on the staff, found ${notes}`);

  // note names: on by default, the Names button hides them, and the choice survives a reload
  const nameCount = () => page.locator('#staff .note-g text').count();
  const namesBefore = await nameCount();
  if (namesBefore < notes) problems.push(`expected a name under each note, found ${namesBefore}`);
  await page.click('#namesBtn');
  if (await nameCount() !== 0) problems.push('note names still showing after pressing Names');
  if ((await page.textContent('#bigNote')).trim() !== '?') problems.push('the Current note box still names the note with names off');
  await page.reload();
  if (await nameCount() !== 0) problems.push('note names came back after a reload');
  await page.keyboard.press('n');
  if (await nameCount() < notes) problems.push('the N key did not turn note names back on');

  await page.click('#micBtn');
  await page.waitForTimeout(300);
  const setPitch = hz => page.evaluate(f => { window.__osc.frequency.value = f; }, hz);
  const targetHz = async () => parseFloat(await page.textContent('#fFreq'));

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

  const shot = path.join(outDir, `check-${name}.png`);
  await page.screenshot({ path: shot, fullPage: true });
  await browser.close();
  return { name, errors, problems, shot };
}

(async () => {
  const results = [
    await run('desktop', { viewport: { width: 1280, height: 900 } }),
    await run('phone', { ...devices['iPhone 13'] }),
  ];
  let ok = true;
  for (const r of results) {
    const bad = [...r.errors.map(e => 'script error: ' + e), ...r.problems];
    console.log(`${r.name}: ${bad.length ? 'FAIL' : 'ok'}  (screenshot: ${r.shot})`);
    bad.forEach(b => console.log('  - ' + b));
    if (bad.length) ok = false;
  }
  process.exit(ok ? 0 : 1);
})();
