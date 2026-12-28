import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import {
  ensurePlaywrightBrowsers,
  findMissingBrowsers,
  requiredBrowsers,
} from './ensure-playwright.mjs';

const repoRoot = join(import.meta.dirname, '..');
const scriptPath = join(import.meta.dirname, 'ensure-playwright.mjs');

/**
 * Create a fake Playwright browser cache matching the spec returned by `requiredBrowsers`,
 * optionally omitting selected markers or executables.
 */
function buildFakeSpec(cacheRoot) {
  const browsers = [
    {
      name: 'chromium',
      revision: '1248',
      dirName: 'chromium-1248',
      dir: join(cacheRoot, 'chromium-1248'),
      markerPath: join(cacheRoot, 'chromium-1248', 'INSTALLATION_COMPLETE'),
      executablePath: join(cacheRoot, 'chromium-1248', 'chrome-bin', 'chrome'),
    },
    {
      name: 'chromium-headless-shell',
      revision: '1248',
      dirName: 'chromium_headless_shell-1248',
      dir: join(cacheRoot, 'chromium_headless_shell-1248'),
      markerPath: join(cacheRoot, 'chromium_headless_shell-1248', 'INSTALLATION_COMPLETE'),
      executablePath: null,
    },
    {
      name: 'webkit',
      revision: '2370',
      dirName: 'webkit-2370',
      dir: join(cacheRoot, 'webkit-2370'),
      markerPath: join(cacheRoot, 'webkit-2370', 'INSTALLATION_COMPLETE'),
      executablePath: join(cacheRoot, 'webkit-2370', 'pw_run.sh'),
    },
    {
      name: 'ffmpeg',
      revision: '1013',
      dirName: 'ffmpeg-1013',
      dir: join(cacheRoot, 'ffmpeg-1013'),
      markerPath: join(cacheRoot, 'ffmpeg-1013', 'INSTALLATION_COMPLETE'),
      executablePath: null,
    },
  ];
  return { cacheRoot, browsers };
}

function populateSpec(spec) {
  for (const browser of spec.browsers) {
    mkdirSync(browser.dir, { recursive: true });
    writeFileSync(browser.markerPath, '');
    if (browser.executablePath) {
      mkdirSync(dirname(browser.executablePath), { recursive: true });
      writeFileSync(browser.executablePath, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    }
  }
}

/**
 * Wait for `installStarted` while racing against `caller`. If `caller` settles
 * without invoking `install()`, fail immediately rather than hanging until a
 * test runner timeout fires (B-109).
 */
async function waitForInstallStart(installStarted, caller) {
  const outcome = await Promise.race([
    installStarted.then(() => ({ kind: 'started' })),
    caller.then((result) => ({ kind: 'resolved-early', result })),
  ]);
  if (outcome.kind !== 'started') {
    assert.fail(
      `first caller resolved before invoking install(): ${JSON.stringify(outcome.result)}`,
    );
  }
}

describe('ensure-playwright', () => {
  let tmp;
  let cacheRoot;
  let lockFile;

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), 'wardboard-ensure-pw-'));
    cacheRoot = join(tmp, 'ms-playwright');
    lockFile = join(tmp, 'install.lock');
  });

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true });
  });

  it('skips installer when all pinned browsers and markers exist', async () => {
    const spec = buildFakeSpec(cacheRoot);
    populateSpec(spec);

    let installCalls = 0;
    const logs = [];
    const result = await ensurePlaywrightBrowsers({
      spec,
      lockFile,
      install: async () => {
        installCalls += 1;
      },
      log: (line) => logs.push(line),
    });

    assert.equal(installCalls, 0);
    assert.equal(result.installed, false);
    assert.equal(result.status, 'cached');
    assert.ok(logs.some((line) => /OK \(cached\)/.test(line)), `logs: ${logs.join('\n')}`);
    assert.equal(existsSync(lockFile), false);
  });

  it('invokes installer when an executable or marker is missing', async () => {
    const spec = buildFakeSpec(cacheRoot);
    populateSpec(spec);
    rmSync(spec.browsers[3].markerPath); // remove ffmpeg marker

    let installCalls = 0;
    const result = await ensurePlaywrightBrowsers({
      spec,
      lockFile,
      install: async () => {
        installCalls += 1;
        populateSpec(spec);
      },
      log: () => {},
    });

    assert.equal(installCalls, 1);
    assert.equal(result.installed, true);
    assert.equal(result.status, 'installed');
    assert.deepEqual(findMissingBrowsers(spec), []);
    assert.equal(existsSync(lockFile), false);
  });

  it('detects missing chromium_headless_shell marker while main chromium executable exists', async () => {
    const spec = buildFakeSpec(cacheRoot);
    populateSpec(spec);
    const headless = spec.browsers.find((b) => b.name === 'chromium-headless-shell');
    rmSync(headless.markerPath);

    const missing = findMissingBrowsers(spec);
    assert.equal(missing.length, 1);
    assert.equal(missing[0].name, 'chromium-headless-shell');
    assert.equal(missing[0].kind, 'marker');

    let installCalls = 0;
    await ensurePlaywrightBrowsers({
      spec,
      lockFile,
      install: async () => {
        installCalls += 1;
        populateSpec(spec);
      },
      log: () => {},
    });
    assert.equal(installCalls, 1);
  });

  it('detects missing webkit executable while chromium exists', async () => {
    const spec = buildFakeSpec(cacheRoot);
    populateSpec(spec);
    const webkit = spec.browsers.find((b) => b.name === 'webkit');
    rmSync(webkit.executablePath);

    const missing = findMissingBrowsers(spec);
    assert.equal(missing.length, 1);
    assert.equal(missing[0].name, 'webkit');
    assert.equal(missing[0].kind, 'executable');

    let installCalls = 0;
    await ensurePlaywrightBrowsers({
      spec,
      lockFile,
      install: async () => {
        installCalls += 1;
        populateSpec(spec);
      },
      log: () => {},
    });
    assert.equal(installCalls, 1);
  });

  it('re-checks after acquiring lock so concurrent callers do not double-install', async () => {
    const spec = buildFakeSpec(cacheRoot);
    populateSpec(spec);
    rmSync(spec.browsers[2].executablePath); // remove webkit executable

    let installCalls = 0;
    let releaseFirstInstall;
    const firstInstallStarted = new Promise((resolveStarted) => {
      releaseFirstInstall = resolveStarted;
    });

    const first = ensurePlaywrightBrowsers({
      spec,
      lockFile,
      pollIntervalMs: 10,
      install: async () => {
        installCalls += 1;
        releaseFirstInstall();
        await new Promise((r) => setTimeout(r, 40));
        populateSpec(spec);
      },
      log: () => {},
    });

    await waitForInstallStart(firstInstallStarted, first);
    // Second caller sees missing browser, blocks on the held lock, then re-checks after first finishes.
    const second = ensurePlaywrightBrowsers({
      spec,
      lockFile,
      pollIntervalMs: 10,
      install: async () => {
        installCalls += 1;
      },
      log: () => {},
    });

    const [res1, res2] = await Promise.all([first, second]);
    assert.equal(installCalls, 1);
    assert.equal(res1.installed, true);
    assert.equal(res2.installed, false);
    assert.equal(res2.status, 'cached-after-lock');
    assert.equal(existsSync(lockFile), false);
  });

  it('waitForInstallStart fails fast if first caller resolves without invoking install()', async () => {
    const neverStarted = new Promise(() => {});
    const spec = buildFakeSpec(cacheRoot);
    populateSpec(spec);

    const first = ensurePlaywrightBrowsers({
      spec,
      lockFile,
      install: async () => {
        assert.fail('install should not run when browsers are cached');
      },
      log: () => {},
    });

    await assert.rejects(
      () => waitForInstallStart(neverStarted, first),
      /first caller resolved before invoking install\(\)/,
    );
  });

  it('fails non-zero when installer fails or browsers remain missing', async () => {
    const spec = buildFakeSpec(cacheRoot);
    populateSpec(spec);
    rmSync(spec.browsers[0].executablePath);

    await assert.rejects(
      () =>
        ensurePlaywrightBrowsers({
          spec,
          lockFile,
          install: async () => {
            throw new Error('simulated playwright install failure');
          },
          log: () => {},
        }),
      /simulated playwright install failure/,
    );
    assert.equal(existsSync(lockFile), false, 'lock must be released after installer throws');

    await assert.rejects(
      () =>
        ensurePlaywrightBrowsers({
          spec,
          lockFile,
          install: async () => {
            // Succeeds without creating the missing executable.
          },
          log: () => {},
        }),
      /still missing/i,
    );
    assert.equal(existsSync(lockFile), false, 'lock must be released when post-install check fails');
  });

  it('cleans up stale lock and releases lock even when installer throws', async () => {
    const spec = buildFakeSpec(cacheRoot);
    populateSpec(spec);
    rmSync(spec.browsers[0].markerPath);

    // Spawn a short-lived process to get a guaranteed-dead PID for a stale lock.
    const deadChild = spawnSync(process.execPath, ['-e', ''], { encoding: 'utf8' });
    assert.equal(deadChild.status, 0);
    writeFileSync(lockFile, JSON.stringify({ pid: deadChild.pid, createdAt: Date.now(), owner: 'dead' }));

    let installCalls = 0;
    await ensurePlaywrightBrowsers({
      spec,
      lockFile,
      pollIntervalMs: 10,
      install: async () => {
        installCalls += 1;
        populateSpec(spec);
      },
      log: () => {},
    });
    assert.equal(installCalls, 1);
    assert.equal(existsSync(lockFile), false);

    // Also test an aged stale lock whose owner PID is still alive (e.g. recycled PID).
    rmSync(spec.browsers[0].markerPath);
    const oldTime = Date.now() - 60_000;
    writeFileSync(lockFile, JSON.stringify({ pid: process.pid, createdAt: oldTime, owner: 'aged' }));
    utimesSync(lockFile, new Date(oldTime), new Date(oldTime));

    await assert.rejects(
      () =>
        ensurePlaywrightBrowsers({
          spec,
          lockFile,
          staleLockMs: 1_000,
          pollIntervalMs: 10,
          install: async () => {
            throw new Error('boom after stale recovery');
          },
          log: () => {},
        }),
      /boom after stale recovery/,
    );
    assert.equal(existsSync(lockFile), false, 'lock must be removed after error');
  });

  it('respects PLAYWRIGHT_BROWSERS_PATH', () => {
    const emptyScratch = join(tmp, 'empty-scratch-browsers');
    mkdirSync(emptyScratch, { recursive: true });

    // 1. Subprocess inspection against an empty custom PLAYWRIGHT_BROWSERS_PATH must detect missing browsers.
    const inspectCode = `
      import { requiredBrowsers, findMissingBrowsers } from ${JSON.stringify(scriptPath)};
      const spec = requiredBrowsers(${JSON.stringify(repoRoot)});
      const missing = findMissingBrowsers(spec);
      console.log(JSON.stringify({ cacheRoot: spec.cacheRoot, browserCount: spec.browsers.length, missingCount: missing.length, spec }));
    `;
    const inspectRun = spawnSync(process.execPath, ['--input-type=module', '-e', inspectCode], {
      encoding: 'utf8',
      env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: emptyScratch },
    });
    assert.equal(inspectRun.status, 0, inspectRun.stderr);
    const inspected = JSON.parse(inspectRun.stdout);
    assert.equal(inspected.cacheRoot, emptyScratch);
    assert.equal(inspected.browserCount, 4);
    assert.ok(inspected.missingCount >= 4, `expected missing browsers in empty dir, got ${inspected.missingCount}`);

    // 2. CLI against empty scratch dir with fake failing pnpm invokes pnpm install and exits non-zero.
    const binDir = join(tmp, 'fake-bin');
    mkdirSync(binDir, { recursive: true });
    const pnpmLog = join(tmp, 'pnpm.log');
    const fakePnpm = join(binDir, 'pnpm');
    writeFileSync(
      fakePnpm,
      `#!/usr/bin/env bash\necho "$*" >> '${pnpmLog}'\nexit 1\n`,
    );
    chmodSync(fakePnpm, 0o755);

    const failRun = spawnSync(process.execPath, [scriptPath], {
      cwd: repoRoot,
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${binDir}:${process.env.PATH ?? ''}`,
        PLAYWRIGHT_BROWSERS_PATH: emptyScratch,
        WARDBOARD_PLAYWRIGHT_LOCK_FILE: lockFile,
      },
    });
    assert.notEqual(failRun.status, 0, 'CLI must exit non-zero when pnpm install fails');
    assert.equal(existsSync(lockFile), false, 'CLI must release lock on failure');
    assert.equal(
      readFileSync(pnpmLog, 'utf8').trim(),
      '--filter web exec playwright install chromium webkit',
    );

    // 3. Populating that custom scratch dir causes CLI to exit 0 cached without invoking pnpm.
    populateSpec(inspected.spec);
    rmSync(pnpmLog, { force: true });
    const okRun = spawnSync(process.execPath, [scriptPath], {
      cwd: repoRoot,
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${binDir}:${process.env.PATH ?? ''}`,
        PLAYWRIGHT_BROWSERS_PATH: emptyScratch,
        WARDBOARD_PLAYWRIGHT_LOCK_FILE: lockFile,
      },
    });
    assert.equal(okRun.status, 0, okRun.stderr);
    assert.match(okRun.stdout, /OK \(cached\)/);
    assert.equal(existsSync(pnpmLog), false, 'pnpm must not be called on cached path');
  });

  it('requiredBrowsers resolves pinned chromium, chromium-headless-shell, webkit, and ffmpeg', () => {
    const spec = requiredBrowsers(repoRoot);
    assert.ok(spec.cacheRoot.length > 0);
    assert.deepEqual(
      spec.browsers.map((b) => b.name),
      ['chromium', 'chromium-headless-shell', 'webkit', 'ffmpeg'],
    );
    const headless = spec.browsers.find((b) => b.name === 'chromium-headless-shell');
    assert.match(headless.dirName, /^chromium_headless_shell-\d+$/);
    const chromium = spec.browsers.find((b) => b.name === 'chromium');
    const webkit = spec.browsers.find((b) => b.name === 'webkit');
    assert.ok(chromium.executablePath && chromium.executablePath.startsWith(spec.cacheRoot));
    assert.ok(webkit.executablePath && webkit.executablePath.startsWith(spec.cacheRoot));
  });
});

describe('Playwright wiring across collector and verify.sh', () => {
  it('collector test script omits playwright install and pins same Playwright version as web', () => {
    const collectorPkg = JSON.parse(readFileSync(join(repoRoot, 'tools/collector/package.json'), 'utf8'));
    const webPkg = JSON.parse(readFileSync(join(repoRoot, 'apps/web/package.json'), 'utf8'));

    assert.equal(collectorPkg.scripts.test, 'vitest run');
    assert.equal(collectorPkg.dependencies.playwright, webPkg.devDependencies['@playwright/test']);
  });

  it('verify.sh ensures playwright browsers before pnpm -r test', () => {
    const text = readFileSync(join(repoRoot, 'scripts/verify.sh'), 'utf8');
    const ensureIdx = text.indexOf('node scripts/ensure-playwright.mjs');
    const testIdx = text.indexOf('pnpm -r test');
    const lintIdx = text.indexOf('pnpm run lint');

    assert.notEqual(ensureIdx, -1, 'verify.sh must invoke node scripts/ensure-playwright.mjs');
    assert.notEqual(testIdx, -1, 'verify.sh must invoke pnpm -r test');
    assert.ok(ensureIdx > lintIdx, 'ensure-playwright must run after lint');
    assert.ok(ensureIdx < testIdx, 'ensure-playwright must run before pnpm -r test');
    assert.doesNotMatch(
      text,
      /playwright install/,
      'verify.sh should delegate browser installation to scripts/ensure-playwright.mjs',
    );
  });
});
