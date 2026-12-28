#!/usr/bin/env node
// Fast Playwright browser check with lock-serialized install fallback (T-122).
//
// Verifies the exact pinned Chromium, Chromium Headless Shell, WebKit, and FFmpeg
// installations on disk (executables + INSTALLATION_COMPLETE markers) under the
// active Playwright cache root (honoring PLAYWRIGHT_BROWSERS_PATH). Only invokes
// `pnpm --filter web exec playwright install chromium webkit` when something is
// missing, serialized across concurrent worktrees via a machine-wide lock file.

import { spawn } from 'node:child_process';
import {
  closeSync,
  openSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const REQUIRED_BROWSERS = ['chromium', 'chromium-headless-shell', 'webkit', 'ffmpeg'];

const DEFAULT_ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_LOCK_FILE = '/tmp/wardboard-playwright-install.lock';
const DEFAULT_STALE_LOCK_MS = 15 * 60 * 1000;
const DEFAULT_LOCK_TIMEOUT_MS = 15 * 60 * 1000;
const DEFAULT_POLL_INTERVAL_MS = 250;

function deriveCacheRoot(chromiumExecutable, chromiumRevision) {
  const expectedDir = `chromium-${chromiumRevision}`;
  let current = dirname(resolve(chromiumExecutable));
  let fallback = null;

  while (true) {
    const base = basename(current);
    if (base === expectedDir) {
      return dirname(current);
    }
    if (fallback === null && /^chromium-\d+$/.test(base)) {
      fallback = dirname(current);
    }
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }

  if (fallback !== null) {
    return fallback;
  }
  throw new Error(
    `ensure-playwright: could not derive Playwright browsers cache root from "${chromiumExecutable}"`,
  );
}

function extractDirNameUnderCacheRoot(cacheRoot, executablePath, prefix) {
  const rel = relative(cacheRoot, resolve(executablePath));
  if (!rel || rel.startsWith('..')) return null;
  const firstSegment = rel.split(sep)[0];
  if (firstSegment && firstSegment.startsWith(`${prefix}-`)) {
    return firstSegment;
  }
  return null;
}

/**
 * Resolve the pinned Playwright browsers required by `apps/web` along with
 * their cache root, marker paths, and executable paths.
 */
export function requiredBrowsers(rootDir = DEFAULT_ROOT_DIR) {
  const webRequire = createRequire(join(rootDir, 'apps', 'web', 'package.json'));
  const pwTestEntry = webRequire.resolve('@playwright/test');
  const pwCorePkg = webRequire.resolve('playwright-core/package.json', {
    paths: [dirname(pwTestEntry)],
  });
  const browsersJson = JSON.parse(readFileSync(join(dirname(pwCorePkg), 'browsers.json'), 'utf8'));
  const pw = webRequire(pwTestEntry);

  const byName = new Map((browsersJson.browsers ?? []).map((entry) => [entry.name, entry]));
  const chromiumEntry = byName.get('chromium');
  if (!chromiumEntry) {
    throw new Error('ensure-playwright: chromium entry missing from playwright-core/browsers.json');
  }

  const chromiumExecutable = pw.chromium.executablePath();
  const webkitExecutable = pw.webkit.executablePath();
  const cacheRoot = deriveCacheRoot(chromiumExecutable, String(chromiumEntry.revision));

  const browsers = REQUIRED_BROWSERS.map((name) => {
    const entry = byName.get(name);
    if (!entry) {
      throw new Error(`ensure-playwright: ${name} entry missing from playwright-core/browsers.json`);
    }
    const dirPrefix = name.replace(/-/g, '_');
    const executablePath =
      name === 'chromium' ? chromiumExecutable : name === 'webkit' ? webkitExecutable : null;
    const defaultDirName = `${dirPrefix}-${entry.revision}`;
    const dirName =
      (executablePath && extractDirNameUnderCacheRoot(cacheRoot, executablePath, dirPrefix)) ||
      defaultDirName;
    const revision = dirName.slice(dirPrefix.length + 1);
    const dir = join(cacheRoot, dirName);
    return {
      name,
      revision,
      dirName,
      dir,
      markerPath: join(dir, 'INSTALLATION_COMPLETE'),
      executablePath,
    };
  });

  return { cacheRoot, browsers };
}

function isExistingFile(filePath) {
  try {
    return statSync(filePath).isFile();
  } catch {
    return false;
  }
}

/**
 * Inspect disk state for every required browser marker and executable.
 * Returns an array of missing items (empty when everything is ready).
 */
export function findMissingBrowsers(spec) {
  const missing = [];
  for (const browser of spec.browsers) {
    if (!isExistingFile(browser.markerPath)) {
      missing.push({ name: browser.name, kind: 'marker', path: browser.markerPath });
    }
    if (browser.executablePath && !isExistingFile(browser.executablePath)) {
      missing.push({ name: browser.name, kind: 'executable', path: browser.executablePath });
    }
  }
  return missing;
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === 'EPERM';
  }
}

function isLockStale(lockFile, staleLockMs, nowMs) {
  let stat;
  try {
    stat = statSync(lockFile);
  } catch {
    return false;
  }
  if (nowMs - stat.mtimeMs >= staleLockMs) {
    return true;
  }

  let content;
  try {
    content = readFileSync(lockFile, 'utf8');
  } catch {
    return false;
  }

  try {
    const parsed = JSON.parse(content);
    if (typeof parsed.createdAt === 'number' && nowMs - parsed.createdAt >= staleLockMs) {
      return true;
    }
    if (typeof parsed.pid === 'number' && !isPidAlive(parsed.pid)) {
      return true;
    }
  } catch {
    const trimmed = content.trim();
    if (/^\d+$/.test(trimmed) && !isPidAlive(Number(trimmed))) {
      return true;
    }
  }
  return false;
}

function breakStaleLock(lockFile) {
  const stalePath = `${lockFile}.stale.${process.pid}.${Date.now()}`;
  try {
    renameSync(lockFile, stalePath);
    try {
      unlinkSync(stalePath);
    } catch {
      // Ignore cleanup race.
    }
  } catch (error) {
    if (error?.code !== 'ENOENT') {
      try {
        unlinkSync(lockFile);
      } catch {
        // Ignore cleanup race.
      }
    }
  }
}

async function acquireLock({ lockFile, staleLockMs, lockTimeoutMs, pollIntervalMs, now, sleep }) {
  const owner = `${process.pid}-${now()}-${Math.random().toString(36).slice(2)}`;
  const deadline = now() + lockTimeoutMs;

  while (true) {
    try {
      const fd = openSync(lockFile, 'wx');
      try {
        writeSync(fd, `${JSON.stringify({ pid: process.pid, createdAt: now(), owner })}\n`);
      } finally {
        closeSync(fd);
      }
      return owner;
    } catch (error) {
      if (error?.code !== 'EEXIST') {
        throw error;
      }
      if (isLockStale(lockFile, staleLockMs, now())) {
        breakStaleLock(lockFile);
        continue;
      }
      if (now() >= deadline) {
        throw new Error(`ensure-playwright: timed out waiting for lock ${lockFile}`, { cause: error });
      }
      await sleep(pollIntervalMs);
    }
  }
}

function releaseLock(lockFile, owner) {
  try {
    const content = readFileSync(lockFile, 'utf8');
    const parsed = JSON.parse(content);
    if (parsed.owner !== owner) return;
    unlinkSync(lockFile);
  } catch {
    // Already removed or replaced.
  }
}

function defaultInstall({ rootDir }) {
  return new Promise((resolveInstall, rejectInstall) => {
    const child = spawn(
      'pnpm',
      ['--filter', 'web', 'exec', 'playwright', 'install', 'chromium', 'webkit'],
      { cwd: rootDir, stdio: 'inherit' },
    );
    child.on('error', (error) => {
      rejectInstall(new Error(`ensure-playwright: failed to start pnpm: ${error.message}`));
    });
    child.on('close', (code, signal) => {
      if (code === 0) {
        resolveInstall();
      } else {
        const reason = signal ? `signal ${signal}` : `exit ${code}`;
        rejectInstall(new Error(`ensure-playwright: playwright install failed (${reason})`));
      }
    });
  });
}

/**
 * Ensure all pinned Playwright browsers are installed, using a fast disk check
 * first and falling back to a lock-serialized `playwright install` only when
 * any required executable or `INSTALLATION_COMPLETE` marker is missing.
 */
export async function ensurePlaywrightBrowsers({
  rootDir = DEFAULT_ROOT_DIR,
  spec = null,
  lockFile = process.env.WARDBOARD_PLAYWRIGHT_LOCK_FILE || DEFAULT_LOCK_FILE,
  staleLockMs = DEFAULT_STALE_LOCK_MS,
  lockTimeoutMs = DEFAULT_LOCK_TIMEOUT_MS,
  pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
  install = defaultInstall,
  now = () => Date.now(),
  sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms)),
  log = (message) => console.log(message),
} = {}) {
  const resolvedSpec = spec ?? requiredBrowsers(rootDir);
  if (findMissingBrowsers(resolvedSpec).length === 0) {
    log('ensure-playwright: OK (cached)');
    return { installed: false, status: 'cached', cacheRoot: resolvedSpec.cacheRoot };
  }

  const owner = await acquireLock({
    lockFile,
    staleLockMs,
    lockTimeoutMs,
    pollIntervalMs,
    now,
    sleep,
  });

  try {
    const missingAfterLock = findMissingBrowsers(resolvedSpec);
    if (missingAfterLock.length === 0) {
      log('ensure-playwright: OK (cached after lock)');
      return { installed: false, status: 'cached-after-lock', cacheRoot: resolvedSpec.cacheRoot };
    }

    const missingNames = [...new Set(missingAfterLock.map((item) => item.name))].join(', ');
    log(`ensure-playwright: missing ${missingNames}; installing chromium and webkit`);
    await install({ rootDir, missing: missingAfterLock, spec: resolvedSpec });

    const remaining = findMissingBrowsers(resolvedSpec);
    if (remaining.length > 0) {
      const details = remaining.map((item) => `${item.name} (${item.kind}: ${item.path})`).join(', ');
      throw new Error(`ensure-playwright: required browsers still missing after install: ${details}`);
    }

    log('ensure-playwright: OK (installed)');
    return { installed: true, status: 'installed', cacheRoot: resolvedSpec.cacheRoot };
  } finally {
    releaseLock(lockFile, owner);
  }
}

async function main() {
  try {
    await ensurePlaywrightBrowsers();
    return 0;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exitCode = await main();
}
