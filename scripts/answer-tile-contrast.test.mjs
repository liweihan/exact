// `AnswerTile` of `exact:content`: a told tile (`"correct"`, `"wrong"`) is the result a person reads, so its label keeps the
// 4.5:1 a text needs and its mark the 3:1 a symbol needs, in both schemes, whatever palette or theme resolves the system
// hue it is told in: Apple's (the web's and iOS's), the neutral look's (Linux's and Windows', given to the web here as a
// theme) and a house theme that moves a hue. verify's contrast check skips a disabled control and a told tile is disabled,
// so nothing else reads it: this test measures the pixels. At upstream a16980a1 a told tile was dimmed to half (the host's
// disabled dim, which `opacity` written on the tile switches off) and its ink was fixed by the hue's name (black on the
// green, white on the red): 2.6:1 under Apple's palette, and no one ink reads on every solid hue, so the hue is drawn as a
// tint under the label's own ink, as `Badge`'s is (scripts/content-contrast.test.mjs). `bun test ./scripts/answer-tile-contrast.test.mjs`
// builds and drives three apps in Chrome (about a minute).
import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { createApp } from '../game/new.mjs';
import { serveBuildTree } from '../host/web/serve.mjs';
import { open } from './agent.mjs';
import { chromium } from './agent-launch.mjs';
import { decodePng } from './png.mjs';

const { colors } = JSON.parse(readFileSync(new URL('../kernel/tables/schema.json', import.meta.url), 'utf8'));
// Every system hue the kernel names, with its pair in the neutral look's columns.
const HUES = colors.filter(([name]) => name.startsWith('system-')).map(([name, , , , , , light, dark]) => ({ name, neutral: `light-dark(${light}, ${dark})` }));

const view = `use AnswerTile from "exact:content"

routes nav
  home "/"

component Quiz
  state picked = ""
  action pick(a: string)
    picked = a
  view
    main testId="root" navigationKey=\`\${top(nav).id}\` width="100%" height="100%"
      for e in stack(nav) key=e.id
        column navigationKey=\`\${e.id}\` position="absolute" inset=0 padding=12 gap=10
          AnswerTile(label="Paris", status="correct", press=pick("Paris"), testId="correct")
          AnswerTile(label="Rome", status="wrong", press=pick("Rome"), testId="wrong")
          AnswerTile(label="Madrid", status="idle", press=pick("Madrid"), testId="idle")
`;
const THEMES = {
  apple: null,
  neutral: `forma hues\n\ntheme\n${HUES.map(({ name, neutral }) => `  ${name} = ${neutral}`).join('\n')}\n`,
  house: 'forma hues\n\ntheme\n  house.red = light-dark(oklch(0.54 0.15 29), oklch(0.72 0.13 25))\n  house.green = light-dark(#0b5d1e, #0b5d1e)\n  system-red = house.red\n  system-green = house.green\n',
};

const linear = (c) => { const s = c / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
const luminance = ([r, g, b]) => 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
const ratio = (a, b) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
const rgb = (css) => css.match(/[\d.]+/g).slice(0, 3).map(Number);

// The tile as drawn in one scheme: its opacity, its label's and its mark's ink, and the colour of a pixel of its own
// ground, beside the padding, where neither the label nor the mark is.
async function drawn(session, dir, scheme) {
  await session.prefer({ 'prefers-color-scheme': scheme });
  await session.clock('settle');
  const tiles = await session.carrier.evaluate(`(() => {
    const out = {};
    for (const id of ['correct', 'wrong']) {
      const b = document.querySelector('[data-testid="' + id + '"]'), r = b.getBoundingClientRect(), label = b.querySelector('[data-exact-text]'), mark = b.querySelector('img, svg');
      out[id] = { opacity: Number(getComputedStyle(b).opacity), label: getComputedStyle(label).color, mark: getComputedStyle(mark).color, x: r.left + 8, y: r.top + r.height / 2, scale: devicePixelRatio };
    }
    return out;
  })()`);
  const path = resolve(dir, `${scheme}.png`);
  await session.carrier.screenshot(path);
  const png = decodePng(readFileSync(path));
  return Object.fromEntries(Object.entries(tiles).map(([id, t]) => {
    const at = (Math.round(t.y * t.scale) * png.width + Math.round(t.x * t.scale)) * 4;
    return [id, { opacity: t.opacity, label: rgb(t.label), mark: rgb(t.mark), ground: [...png.data.slice(at, at + 3)] }];
  }));
}

test.skipIf(!!chromium().unavailable)('a told AnswerTile reads in both schemes, in every palette and under a theme', async () => {
  const parent = mkdtempSync(resolve(tmpdir(), 'exact-answer-tile-'));
  try {
    const found = [];
    for (const [palette, theme] of Object.entries(THEMES)) {
      const dir = resolve(parent, `${palette}-tiles`);
      createApp(dir);
      writeFileSync(resolve(dir, 'app.contract'), view);
      writeFileSync(resolve(dir, 'app.ts'), "import type { Answer } from './app.contract.d.ts';\n\nexport const grants = '';\n\nexport const answer: Answer = () => { throw new Error('no sources'); };\n");
      if (theme) writeFileSync(resolve(dir, 'app.forma'), theme);
      const build = spawnSync(process.execPath, [resolve(dir, 'exact.mjs'), 'web-build', '--render', 'none', '--json'], { cwd: dir, encoding: 'utf8', timeout: 240_000, env: { ...process.env, EXACT_FEEDBACK: '0' } });
      assert.equal(build.status, 0, `${palette}: ${build.stderr}`);
      const { path: dist } = JSON.parse(build.stdout.trim().split('\n').pop());
      const server = createServer((request, response) => serveBuildTree(dist, request, response));
      await new Promise((done) => server.listen(0, '127.0.0.1', done));
      const session = await open({ host: 'web', url: `http://127.0.0.1:${server.address().port}/`, size: [390, 844] });
      try {
        for (const scheme of ['light', 'dark']) {
          const tiles = await drawn(session, dir, scheme);
          for (const [id, t] of Object.entries(tiles)) {
            const at = `${palette} ${scheme} ${id}`;
            // Not dimmed: the told tile is the result, so it is drawn whole, though it is disabled.
            if (t.opacity !== 1) found.push(`${at}: drawn at ${t.opacity} opacity`);
            const text = ratio(t.label, t.ground), mark = ratio(t.mark, t.ground);
            if (text < 4.5) found.push(`${at}: label ${text.toFixed(1)}:1 (rgb(${t.label}) on rgb(${t.ground}))`);
            if (mark < 3) found.push(`${at}: mark ${mark.toFixed(1)}:1 (rgb(${t.mark}) on rgb(${t.ground}))`);
          }
          // The colour still says what the mark says: the ground leans green when told right, red when told wrong.
          const [right, wrong] = [tiles.correct.ground, tiles.wrong.ground];
          if (!(right[1] > right[0])) found.push(`${palette} ${scheme} correct: the ground is not green (rgb(${right}))`);
          if (!(wrong[0] > wrong[1])) found.push(`${palette} ${scheme} wrong: the ground is not red (rgb(${wrong}))`);
        }
      } finally {
        await session.close();
        server.close();
      }
    }
    assert.deepEqual(found, []);
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
}, 600_000);
