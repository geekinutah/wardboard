import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';

const wrapper = join(import.meta.dirname, 'docker-slot.pl');
const smokeScript = join(import.meta.dirname, 'docker-smoke.sh');

// Safety net only: tests wait on printed output, and this bounds a hang.
const WAIT_LIMIT_MS = 20_000;

describe('docker-slot', () => {
  let dir;
  let slotDir;
  let fake;
  let children;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'wardboard-docker-slot-'));
    slotDir = join(dir, 'slots');
    fake = join(dir, 'fake-cmd.mjs');
    // Fake command: prints its pid, WARDBOARD_DOCKER_SLOT_HELD, and args, then
    // waits until stdin receives "exit", closes, or the process is killed.
    writeFileSync(
      fake,
      [
        'process.stdout.write(`READY ${process.pid} ${JSON.stringify(process.env.WARDBOARD_DOCKER_SLOT_HELD ?? null)} ${JSON.stringify(process.argv.slice(2))}\\n`);',
        "process.stdin.on('data', (d) => { if (String(d).includes('exit')) process.exit(0); });",
        "process.stdin.on('end', () => process.exit(0));",
        '',
      ].join('\n'),
    );
    children = [];
  });

  afterEach(() => {
    for (const child of children) {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    }
    rmSync(dir, { recursive: true, force: true });
  });

  function baseEnv(env) {
    const out = { ...process.env, WARDBOARD_DOCKER_SLOT_DIR: slotDir };
    delete out.WARDBOARD_DOCKER_SLOTS;
    delete out.WARDBOARD_DOCKER_SLOT_HELD;
    return { ...out, ...env };
  }

  function track(child) {
    const run = { child, pid: child.pid, out: { stdout: '', stderr: '' }, waiters: [] };
    const notify = () => {
      for (const w of [...run.waiters]) w();
    };
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (d) => {
      run.out.stdout += d;
      notify();
    });
    child.stderr.on('data', (d) => {
      run.out.stderr += d;
      notify();
    });
    child.on('error', (error) => {
      run.status = { error: error.message };
      notify();
    });
    run.exited = new Promise((resolve) => {
      child.on('close', (code, signal) => {
        run.status = { code, signal };
        notify();
        resolve(run.status);
      });
    });
    children.push(child);
    return run;
  }

  function startWrapper(args = [], env = {}) {
    const child = spawn(wrapper, [process.execPath, fake, ...args], {
      env: baseEnv(env),
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    return track(child);
  }

  function runWrapperSync(args, env = {}) {
    return spawnSync(wrapper, args, {
      env: baseEnv(env),
      input: '',
      encoding: 'utf8',
      timeout: WAIT_LIMIT_MS,
    });
  }

  function waitFor(run, stream, pattern) {
    return new Promise((resolve, reject) => {
      const check = () => {
        const m = run.out[stream].match(pattern);
        if (m) {
          done();
          resolve(m);
        } else if (run.status) {
          done();
          reject(
            new Error(
              `process closed (${JSON.stringify(run.status)}) before ${stream} matched ${pattern}\n` +
                `stdout: ${run.out.stdout}\nstderr: ${run.out.stderr}`,
            ),
          );
        }
      };
      const timer = setTimeout(() => {
        done();
        reject(new Error(`timed out waiting for ${stream} to match ${pattern}\nstderr: ${run.out.stderr}`));
      }, WAIT_LIMIT_MS);
      const done = () => {
        clearTimeout(timer);
        run.waiters = run.waiters.filter((w) => w !== check);
      };
      run.waiters.push(check);
      check();
    });
  }

  async function ready(run) {
    const m = await waitFor(run, 'stdout', /READY (\d+) (\S+) (.*)\n/);
    return { pid: Number(m[1]), held: JSON.parse(m[2]), args: JSON.parse(m[3]) };
  }

  async function slotOf(run) {
    const m = await waitFor(run, 'stderr', /docker-slot: slot (\d+) acquired\n/);
    return Number(m[1]);
  }

  async function finish(run) {
    run.child.stdin.end('exit\n');
    return run.exited;
  }

  function canLock(file) {
    const result = spawnSync(
      'perl',
      [
        '-MFcntl=:flock',
        '-e',
        'open(my $fh, "+<", $ARGV[0]) or die "open: $!"; exit(flock($fh, LOCK_EX | LOCK_NB) ? 0 : 1)',
        file,
      ],
      { encoding: 'utf8' },
    );
    assert.ok(result.status === 0 || result.status === 1, result.stderr);
    return result.status === 0;
  }

  it('execs command while holding flock and sets WARDBOARD_DOCKER_SLOT_HELD=1', async () => {
    const run = startWrapper(['arg one', '--flag']);
    const info = await ready(run);
    assert.equal(info.pid, run.pid);
    assert.equal(info.held, '1');
    assert.deepEqual(info.args, ['arg one', '--flag']);
    assert.equal(await slotOf(run), 0);
    assert.equal(canLock(join(slotDir, 'slot-0')), false);
    assert.deepEqual(await finish(run), { code: 0, signal: null });
    assert.equal(canLock(join(slotDir, 'slot-0')), true);
  });

  it('serializes concurrent runs when WARDBOARD_DOCKER_SLOTS=1', async () => {
    const first = startWrapper([], { WARDBOARD_DOCKER_SLOTS: '1' });
    await ready(first);
    const second = startWrapper([], { WARDBOARD_DOCKER_SLOTS: '1' });
    await waitFor(second, 'stderr', /docker-slot: all 1 slots busy, waiting\n/);
    assert.equal(second.out.stdout, '');
    assert.doesNotMatch(second.out.stderr, /acquired/);
    assert.equal(second.status, undefined);
    await finish(first);
    await ready(second);
    assert.equal(await slotOf(second), 0);
    await finish(second);
  });

  it('defaults to 1 slot when WARDBOARD_DOCKER_SLOTS is unset', async () => {
    const first = startWrapper();
    await ready(first);
    const second = startWrapper();
    await waitFor(second, 'stderr', /docker-slot: all 1 slots busy, waiting\n/);
    await finish(first);
    await ready(second);
    assert.equal(await slotOf(second), 0);
    await finish(second);
  });

  it('allows S concurrent runs when WARDBOARD_DOCKER_SLOTS=S', async () => {
    // slotDir does not exist yet: both wrappers race to create it (EEXIST path).
    assert.equal(existsSync(slotDir), false);
    const a = startWrapper([], { WARDBOARD_DOCKER_SLOTS: '2' });
    const b = startWrapper([], { WARDBOARD_DOCKER_SLOTS: '2' });
    await Promise.all([ready(a), ready(b)]);
    const slots = [await slotOf(a), await slotOf(b)].sort();
    assert.deepEqual(slots, [0, 1]);
    assert.doesNotMatch(a.out.stderr + b.out.stderr, /busy/);

    // Always free slot 1 and keep slot 0 busy so a waiter that blocks only on
    // slot 0 would hang.
    const [first, other] = (await slotOf(a)) === 1 ? [a, b] : [b, a];
    const third = startWrapper([], { WARDBOARD_DOCKER_SLOTS: '2' });
    await waitFor(third, 'stderr', /docker-slot: all 2 slots busy, waiting\n/);
    assert.equal(third.out.stdout, '');
    assert.deepEqual(await finish(first), { code: 0, signal: null });
    await ready(third);
    assert.equal(await slotOf(third), 1);
    assert.equal(canLock(join(slotDir, 'slot-0')), false);
    await Promise.all([finish(other), finish(third)]);
  });

  it('releases slot immediately when holder is SIGKILLed', async () => {
    const first = startWrapper([], { WARDBOARD_DOCKER_SLOTS: '1' });
    await ready(first);
    const waiting = startWrapper([], { WARDBOARD_DOCKER_SLOTS: '1' });
    await waitFor(waiting, 'stderr', /docker-slot: all 1 slots busy, waiting\n/);
    first.child.kill('SIGKILL');
    assert.equal((await first.exited).signal, 'SIGKILL');
    await ready(waiting);
    assert.equal(await slotOf(waiting), 0);
    await finish(waiting);
  });

  it('reuses existing slot dir and preserves slot files untouched', async () => {
    const first = startWrapper([], { WARDBOARD_DOCKER_SLOTS: '2' });
    await ready(first);
    await finish(first);
    assert.equal(existsSync(slotDir), true);
    writeFileSync(join(slotDir, 'slot-0'), 'keep me\n');
    writeFileSync(join(slotDir, 'slot-1'), 'and me\n');

    const second = startWrapper([], { WARDBOARD_DOCKER_SLOTS: '2' });
    await ready(second);
    assert.equal(await slotOf(second), 0);
    await finish(second);
    assert.equal(readFileSync(join(slotDir, 'slot-0'), 'utf8'), 'keep me\n');
    assert.equal(readFileSync(join(slotDir, 'slot-1'), 'utf8'), 'and me\n');
  });

  it('rejects invalid WARDBOARD_DOCKER_SLOTS and missing command', () => {
    for (const value of ['0', '-1', 'abc', '']) {
      const result = runWrapperSync([process.execPath, fake, 'test'], { WARDBOARD_DOCKER_SLOTS: value });
      assert.equal(result.status, 2, `WARDBOARD_DOCKER_SLOTS=${JSON.stringify(value)}: ${result.stderr}`);
      assert.match(result.stderr, /WARDBOARD_DOCKER_SLOTS/);
      assert.doesNotMatch(result.stdout, /READY/);
    }

    const noCmd = runWrapperSync([]);
    assert.equal(noCmd.status, 2, noCmd.stderr);
    assert.match(noCmd.stderr, /usage: .*docker-slot\.pl <command>/i);
  });

  it('reports a command that cannot run and releases the slot', async () => {
    const result = runWrapperSync([join(dir, 'no-such-command'), 'test'], { WARDBOARD_DOCKER_SLOTS: '1' });
    assert.equal(result.status, 127, result.stderr);
    assert.match(result.stderr, /docker-slot: slot 0 acquired/);
    assert.match(result.stderr, /no-such-command/);

    const next = startWrapper([], { WARDBOARD_DOCKER_SLOTS: '1' });
    await ready(next);
    assert.equal(await slotOf(next), 0);
    assert.doesNotMatch(next.out.stderr, /busy/);
    await finish(next);
  });

  it('docker-smoke.sh invokes docker-slot.pl after docker info', () => {
    const text = readFileSync(smokeScript, 'utf8');
    const cmdCheckIdx = text.indexOf('command -v docker');
    const infoCheckIdx = text.indexOf('docker info');
    const slotExecIdx = text.indexOf('docker-slot.pl');
    assert.ok(cmdCheckIdx !== -1 && infoCheckIdx !== -1, 'missing docker prerequisite checks');
    assert.ok(slotExecIdx !== -1, 'missing docker-slot.pl re-exec');
    assert.ok(cmdCheckIdx < infoCheckIdx, 'command -v docker must precede docker info');
    assert.ok(infoCheckIdx < slotExecIdx, 'docker-slot.pl re-exec must follow docker info');

    assert.match(
      text,
      /if\s+\[\s*"\$\{WARDBOARD_DOCKER_SLOT_HELD:-\}"\s*!=\s*"1"\s*\];\s*then\s*\n\s*exec\s+"\$\(dirname "\$0"\)\/docker-slot\.pl"\s+"\$0"\s+"\$@"\s*\nfi/,
      'docker-smoke.sh must re-exec through docker-slot.pl when WARDBOARD_DOCKER_SLOT_HELD != 1',
    );

    // Single STAMP reused across IMAGE, NAME, and VOLUME.
    const dateMatches = text.match(/date \+%s/g) ?? [];
    assert.match(text, /^STAMP="\$\(date \+%s\)-\$\$"/m, 'must compute STAMP once');
    assert.match(text, /^IMAGE="wardboard:smoke-\$\{STAMP\}"/m, 'IMAGE must reuse STAMP');
    assert.match(text, /^NAME="wardboard-smoke-\$\{STAMP\}"/m, 'NAME must reuse STAMP');
    assert.match(text, /^VOLUME="wardboard-smoke-\$\{STAMP\}"/m, 'VOLUME must reuse STAMP');
    assert.equal(dateMatches.length, 3, 'only STAMP and wait_healthy (deadline + loop) should call date +%s');

    // Idempotent cleanup and EXIT / INT / TERM traps.
    assert.match(text, /^CLEANED=0/m, 'must initialize CLEANED=0');
    assert.match(text, /trap\s+cleanup\s+EXIT/m, 'must trap EXIT');
    assert.match(text, /trap\s+.*130.*\s+INT/m, 'must trap INT with exit 130');
    assert.match(text, /trap\s+.*143.*\s+TERM/m, 'must trap TERM with exit 143');

    // Image filesystem check asserts tools/ is absent alongside fixtures/.
    assert.match(text, /tools\(\/\|\$\)/, 'must check tools/ is absent from exported image filesystem');
    assert.match(text, /no tools\/ in the image/, 'must report no tools/ in the image');
  });
});
