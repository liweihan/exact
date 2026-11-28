// @ref LLP 1057.001.000 §5 — a zoomable scroller's offsets written with the commit that moves what they are measured in. A zoom and
// the offsets of where it looks, written in one action, land at those offsets (the Apple hosts settle a batch's zoom, then its
// offsets); a child grown in the commit that writes an offset only its new size has room for keeps that offset. The web applied the
// offsets first, before the zoom or the child's new size was in the scroller's extent, so the browser clamped them to the old one.
import { afterAll, test, expect } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { open } from '../../scripts/agent.mjs';
import { serveBuildTree } from './serve.mjs';

const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const compiler = resolve(process.env.CARGO_TARGET_DIR ?? resolve(ROOT, 'target'), 'debug', process.platform === 'win32' ? 'contract.exe' : 'contract');
const fixtures = [];
afterAll(() => { for (const dir of fixtures) rmSync(dir, { recursive: true, force: true }); });

// A 360×400 port on a child 360 wide (zoomed 4× it is 1440×1600). `seen` shows the last `scroll` the app heard: its offset and zoom.
const APP = `component ZoomOffsets
  state z = 1
  state left = 0
  state top = 0
  state wide = 360
  state seenLeft = -1
  state seenZoom = -1
  action moved(x: number, y: number, e: ScrollEvent)
    seenLeft = x
    seenZoom = e.scrollZoom
  action zoomTo
    z = 4
    left = 900
    top = 900
  action zoomAndBack
    z = 1
    left = 0
    top = 0
  action grow
    wide = 720
    left = 200
  action growThenShrink
    wide = 360
    left = 0
  view
    column width="100%" height="100%"
      row
        button press=zoomTo testId="zoom-to"
          text "zoom to"
        button press=zoomAndBack testId="zoom-back"
          text "zoom back"
        button press=grow testId="grow"
          text "grow"
        button press=growThenShrink testId="shrink"
          text "shrink"
      text testId="seen" \`\${seenLeft} \${seenZoom}\`
      scroll testId="s" width=360 height=400 -exact-max-zoom=8 scrollZoom=z scrollLeft=left scrollTop=top scroll=moved
        column width=wide height=400 background-color="#cde"
`;

let url = null;
async function built() {
  url ??= (async () => {
    const dir = mkdtempSync(join(tmpdir(), 'exact-zoom-offsets-'));
    fixtures.push(dir);
    const contract = join(dir, 'app.contract'), plan = join(dir, 'app.plan'), dist = join(dir, 'dist');
    writeFileSync(contract, APP);
    const compile = spawnSync(compiler, ['build', contract, '-o', plan], { encoding: 'utf8' });
    if (compile.status !== 0) throw new Error(compile.stderr);
    const build = spawnSync(process.execPath, ['host/web-js/build.mjs', 'caltrain', '--plan', plan, '--out', dist, '--render', 'none'], { cwd: ROOT, encoding: 'utf8' });
    if (build.status !== 0) throw new Error(build.stderr);
    const server = createServer((request, response) => serveBuildTree(dist, request, response));
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    server.unref();
    return `http://127.0.0.1:${server.address().port}/`;
  })();
  return url;
}

// The scroller's own offsets and the app's last scroll, read off the page.
const read = (session) => session.carrier.evaluate(`(() => { const s = document.querySelector('[data-testid="s"]'); return JSON.stringify({ left: s.scrollLeft, top: s.scrollTop, seen: document.querySelector('[data-testid="seen"]').textContent.trim() }); })()`).then(JSON.parse);

test('a zoom and the offsets of where it looks, written in one action, land at those offsets', async () => {
  const session = await open({ host: 'web', url: await built(), size: [390, 844] });
  try {
    await session.tap('zoom-to');
    await session.clock('settle');
    // 900 is inside the 4× extent (1440 − 360 and 1600 − 400): the offsets are the author's, not the zoom's own about the centre.
    expect(await read(session)).toEqual({ left: 900, top: 900, seen: '900 4' });
  } finally { await session.close(); }
}, 120_000);

test('the offsets of a zoom back land in the shrunk extent, and are the author\'s too', async () => {
  const session = await open({ host: 'web', url: await built(), size: [390, 844] });
  try {
    await session.tap('zoom-to');
    await session.clock('settle');
    await session.tap('zoom-back');
    await session.clock('settle');
    expect(await read(session)).toEqual({ left: 0, top: 0, seen: '0 1' });
  } finally { await session.close(); }
}, 120_000);

test('an offset written as the child grows, one only its new size has room for, lands', async () => {
  const session = await open({ host: 'web', url: await built(), size: [390, 844] });
  try {
    await session.tap('grow');
    await session.clock('settle');
    expect(await read(session)).toEqual({ left: 200, top: 0, seen: '200 1' });
  } finally { await session.close(); }
}, 120_000);

test('an offset written as the child shrinks lands within the smaller extent', async () => {
  const session = await open({ host: 'web', url: await built(), size: [390, 844] });
  try {
    await session.tap('grow');
    await session.clock('settle');
    await session.tap('shrink');
    await session.clock('settle');
    expect(await read(session)).toEqual({ left: 0, top: 0, seen: '0 1' });
  } finally { await session.close(); }
}, 120_000);
