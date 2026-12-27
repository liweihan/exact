// What `exact test` and `exact verify` compile is run by a tool built already, so neither needs Cargo where one is
// (LLP 1174 D5): the authored tests' plan, the build's warnings and the semantics check.
import { beforeAll, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { linkSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lockClosure, workspaceManifest, digest } from './kept.mjs';
import { EXE } from './paths.mjs';
import { hostTriple } from './tools.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

beforeAll(() => {
  // In this checkout's own target/, where `contractTool` looks, whatever the runner's Cargo is pointed at.
  const built = spawnSync('cargo', ['build', '-q', '-p', 'contract', '-p', 'contract-difftest'], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, CARGO_TARGET_DIR: undefined } });
  expect(built.status, built.stderr).toBe(0);
}, 900000);

/** This checkout's tracked files as a second checkout that has no `target/`, as hard links under this one's `target/`
 * so that they share its filesystem. */
function bareCheckout() {
  const copy = mkdtempSync(resolve(ROOT, 'target/bare-checkout-'));
  const tracked = spawnSync('git', ['-C', ROOT, 'ls-files', '-z'], { encoding: 'utf8', maxBuffer: 1 << 26 });
  expect(tracked.status, tracked.stderr).toBe(0);
  for (const file of tracked.stdout.split('\0').filter(Boolean)) {
    mkdirSync(dirname(resolve(copy, file)), { recursive: true });
    linkSync(resolve(ROOT, file), resolve(copy, file));
  }
  symlinkSync(resolve(ROOT, 'node_modules'), resolve(copy, 'node_modules'), 'junction');
  return copy;
}

/** A home whose only tools are a set of the two `beforeAll` built, laid out as `keep` lays one out. */
function homeWithSet(home) {
  const set = resolve(home, '.cache/exact/tools', hostTriple(), 'set');
  mkdirSync(set, { recursive: true });
  const inputs = ['rust-toolchain.toml', 'contract/syntax/src'].map(file => [file, digest(resolve(ROOT, file))]);
  const workspace = createHash('sha256').update(JSON.stringify(workspaceManifest(ROOT))).digest('hex');
  const products = Object.fromEntries([['contract', 'contract'], ['difftest', 'contract-difftest']].map(([name, crate]) => {
    linkSync(resolve(ROOT, 'target/debug', name + EXE), resolve(set, name + EXE));
    return [name, { file: name + EXE, crate, inputs, closure: lockClosure(ROOT, crate), workspace }];
  }));
  writeFileSync(resolve(set, 'manifest.json'), JSON.stringify({ version: 1, triple: hostTriple(), source: 'built', built: 0, products }));
}

// A `key=` that reads the row's position over a row with a field is warned of, so a compiler that did not run shows.
const APP = `shape Post
  id: string
component App
  state posts = [Post(id="a")]
  view
    column
      for p, i in posts key=i
        input value=p.id aria-label="Post" testId="post"
`;
const TESTS = `test "the field is drawn"
  expect tree has "post"
`;

test('the test plan, the build warnings and contract verify run from a tool set on a machine without Rust', () => {
  const copy = bareCheckout();
  try {
    const home = resolve(copy, '.home');
    homeWithSet(home);
    writeFileSync(resolve(home, 'app.contract'), APP);
    writeFileSync(resolve(home, 'app.test.contract'), TESTS);
    const script = `
const [{ authoredTests }, { compilerWarningsOf }, { contractVerify }] = await Promise.all([
  import('./scripts/agent-test.mjs'), import('./scripts/verify.mjs'), import('./scripts/verify-semantics.mjs')]);
const app = { dir: process.env.APP };
const authored = await authoredTests(app.dir + '/app.test.contract');
const warnings = await compilerWarningsOf(app);
const verified = await contractVerify(app, false).done;
console.log(JSON.stringify({ tests: authored.tests.map(t => t.name), warnings, verified }));`;
    // Only Bun on PATH and no Rust in the home: the set is all there is to run.
    const env = { PATH: dirname(process.execPath), BUN: process.execPath, HOME: home, APP: home, TMPDIR: tmpdir() };
    const ran = spawnSync(process.execPath, ['-e', script], { cwd: copy, env, encoding: 'utf8', timeout: 600000 });
    expect(ran.status, ran.stderr).toBe(0);
    const said = JSON.parse(ran.stdout.trim().split('\n').at(-1));
    expect(said.tests).toEqual(['the field is drawn']);
    expect(said.warnings.join('\n')).toContain('warning [lower-key-position]');
    expect(said.verified.exit, `${said.verified.output}${said.verified.errors}`).toBe(0);
    expect(said.verified.output).toContain('verify receipt');
  } finally {
    // The link first, so that removing the copy can never reach this checkout's node_modules.
    unlinkSync(resolve(copy, 'node_modules'));
    rmSync(copy, { recursive: true, force: true });
  }
}, 900000);

// A tester kept in a tool set was compiled in another checkout: it reads the one it runs for.
test('the tester reads the checkout EXACT_ROOT names, not the one that compiled it', () => {
  const tester = resolve(ROOT, 'target/debug', process.platform === 'win32' ? 'difftest.exe' : 'difftest');
  const ran = spawnSync(tester, ['verify', resolve(ROOT, 'apps/hello/app.contract')], { encoding: 'utf8', env: { ...process.env, EXACT_ROOT: tmpdir() } });
  expect(ran.status).toBe(2);
  expect(ran.stderr).toContain('which is no exact2 checkout');
});
