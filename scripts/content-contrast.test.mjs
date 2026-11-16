// `Badge` of `exact:content` keeps the 4.5:1 a caption needs on every system hue, in both schemes, whatever palette or
// theme resolves the hue: Apple's (the web's and iOS's), the neutral look's (Linux's and Windows', given to the web
// here as a theme) and a house theme that moves a hue (a red of `oklch(0.72 0.13 25)` in dark, and a green dark enough
// that black fails on it). An ink picked by the hue's name was wrong on one palette or another: white is 3.5:1 on the
// system blue in Apple's palette and 2.6:1 under the house red in dark, black 4.2:1 on the neutral look's green in
// dark; at upstream a16980a1 this test found 20 such pairs. verify's contrast check reads every screen it reaches in
// both schemes; it must find nothing on a badge. `bun test ./scripts/content-contrast.test.mjs` builds and drives three
// apps in Chrome (about a minute).
import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { createApp } from '../game/new.mjs';
import { chromium } from './agent-launch.mjs';

const { colors } = JSON.parse(readFileSync(new URL('../kernel/tables/schema.json', import.meta.url), 'utf8'));
// Every system hue the kernel names, with its pair in the neutral look's columns.
const HUES = colors.filter(([name]) => name.startsWith('system-')).map(([name, , , , , , light, dark]) => ({ name, neutral: `light-dark(${light}, ${dark})` }));

const view = `use Badge from "exact:content"

routes nav
  home "/"

component Hues
  view
    main testId="root" navigationKey=\`\${top(nav).id}\` width="100%" height="100%"
      for e in stack(nav) key=e.id
        column navigationKey=\`\${e.id}\` navigationScroll="content" position="absolute" inset=0 display="flex" flex-direction="column"
          scroll id="content" flex=1 min-height=0 padding=12
            column gap=10
              row flex-wrap="wrap" gap=4 testId="badges"
                Badge(label="Locked", tint=none)
                Badge(label="New", tint=some("AccentColor"))
${HUES.map(({ name }) => `                Badge(label="${name.slice(7)}", tint=some("-exact-${name}"))`).join('\n')}
`;
const THEMES = {
  apple: null,
  neutral: `forma hues\n\ntheme\n${HUES.map(({ name, neutral }) => `  ${name} = ${neutral}`).join('\n')}\n`,
  house: 'forma hues\n\ntheme\n  house.red = light-dark(oklch(0.54 0.15 29), oklch(0.72 0.13 25))\n  house.green = light-dark(#0b5d1e, #0b5d1e)\n  system-red = house.red\n  system-green = house.green\n',
};

test.skipIf(!!chromium().unavailable)('a Badge reads on every system hue, in both schemes, in every palette and under a theme', () => {
  const parent = mkdtempSync(resolve(tmpdir(), 'exact-content-contrast-'));
  try {
    const found = {};
    for (const [palette, theme] of Object.entries(THEMES)) {
      const dir = resolve(parent, `${palette}-hues`);
      createApp(dir);
      writeFileSync(resolve(dir, 'app.contract'), view);
      writeFileSync(resolve(dir, 'app.test.contract'), 'test "every hue is drawn"\n  expect tree has "badges"\n');
      writeFileSync(resolve(dir, 'app.ts'), "import type { Answer } from './app.contract.d.ts';\n\nexport const grants = '';\n\nexport const answer: Answer = () => { throw new Error('no sources'); };\n");
      if (theme) writeFileSync(resolve(dir, 'app.forma'), theme);
      const r = spawnSync(process.execPath, [resolve(dir, 'exact.mjs'), 'verify', 'web', '--json'], { cwd: dir, encoding: 'utf8', timeout: 240_000, env: { ...process.env, EXACT_FEEDBACK: '0' } });
      assert.equal(r.status, 0, `${palette}: ${r.stdout}\n${r.stderr}`);
      const report = JSON.parse(r.stdout);
      assert.equal(report.tests.failed, 0, `${palette}: ${r.stdout}`);
      // Both schemes were checked, at both widths, on the first screen and the test's end.
      assert.deepEqual([...new Set(report.checks.map(c => c.scheme))].sort(), ['dark', 'light'], palette);
      found[palette] = [...new Set(report.checks.flatMap(c => c.findings.filter(f => f.kind === 'contrast')
        .map(f => `${c.scheme}: "${f.text}" ${f.detail.got}:1 (${f.detail.fg} on ${f.detail.bg})`)))];
    }
    assert.deepEqual(found, { apple: [], neutral: [], house: [] });
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
}, 600_000);
