import { expect, test } from 'bun:test';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

// A pipe nobody writes: contract verify waits on reading it, however fast its compiler starts.
function held() {
  const dir = mkdtempSync(resolve(tmpdir(), 'exact-verify-signal-'));
  expect(spawnSync('mkfifo', [resolve(dir, 'app.contract')]).status).toBe(0);
  return dir;
}

// verify runs `contract verify` beside the device run, and its signal listener took the place of the signal's
// default: Ctrl-C ended only that child, and verify carried the device run to its end. It ends now, with the code.
// Process groups and the pipe are POSIX's.
test.skipIf(process.platform === 'win32')('a signal while contract verify runs ends verify with the signal\'s code', async () => {
  const dir = held();
  const script = `import { contractVerify } from './scripts/verify-semantics.mjs';
contractVerify({ dir: ${JSON.stringify(dir)} }, false);
setInterval(() => {}, 1000); // the device run, still going`;
  const child = spawn(process.execPath, ['-e', script], { cwd: ROOT, stdio: 'ignore' });
  await Bun.sleep(3000);
  const ended = new Promise((done) => child.on('exit', (code, signal) => done({ code, signal })));
  child.kill('SIGINT');
  const result = await Promise.race([ended, Bun.sleep(15000).then(() => 'still running')]);
  if (result === 'still running') child.kill('SIGKILL');
  rmSync(dir, { recursive: true, force: true });
  expect(result).toEqual({ code: 130, signal: null });
}, 30000);

// verify stops the check as soon as the device run is refused, which may be before the compiler was found.
test.skipIf(process.platform === 'win32')('contract verify stopped before it started never starts', async () => {
  const dir = held();
  try {
    const { contractVerify } = await import('./verify-semantics.mjs');
    const semantics = contractVerify({ dir }, false);
    semantics.stop();
    const result = await Promise.race([semantics.done, Bun.sleep(15000).then(() => 'still running')]);
    expect(result).toEqual({ exit: 1, output: '', errors: '' });
  } finally { rmSync(dir, { recursive: true, force: true }); }
}, 30000);
