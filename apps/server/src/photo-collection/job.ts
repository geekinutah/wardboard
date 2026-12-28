import { chmod, lstat, mkdir, readFile, realpath, rm } from 'node:fs/promises';
import path from 'node:path';
import { importPhotoBundle, type PhotoBundleResponse } from '../photos/bundle.ts';
import { MAX_BUNDLE_BYTES, MAX_PHOTO_BYTES } from '../photos/limit.ts';
import type { PhotoStore } from '../photos/store.ts';
import type { CollectResult, PhotoCollector } from './types.ts';

const STAGING_NAME = 'collector-staging';
const PORTRAIT_FILE = /^[0-9a-f]{64}\.(?:jpg|png)$/;
const MAX_PORTRAITS = 500;

type Phase = 'idle' | 'running' | 'needs-sign-in' | 'review' | 'failed';

type Waiter = {
  resolve: () => void;
  reject: () => void;
};

export type PhotoCollection = {
  view(): string;
  start(): Promise<{ status: number; body: string }>;
  releaseWait(): { status: number; body: string };
  cancel(): Promise<{ status: number; body: string }>;
  shutdown(): Promise<void>;
};

export type PhotoCollectionOptions = {
  dataDir: string;
  photos: PhotoStore;
  collector: PhotoCollector | undefined;
  clock: () => Date;
  log?: (line: string) => void;
};

function isEnoent(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stagingPath(dataDir: string): string {
  return path.join(dataDir, STAGING_NAME);
}

/** A symlink or any non-directory is left in place. `lstat` does not follow the link. */
async function removeStaging(staging: string): Promise<void> {
  let info;
  try {
    info = await lstat(staging);
  } catch (error: unknown) {
    if (isEnoent(error)) return;
    throw error;
  }
  if (info.isSymbolicLink() || !info.isDirectory()) return;
  try {
    await rm(staging, { recursive: true });
  } catch (error: unknown) {
    if (isEnoent(error)) return;
    throw error;
  }
}

async function removeStagingBestEffort(staging: string): Promise<void> {
  try {
    await removeStaging(staging);
  } catch {
    // Suppress cleanup filesystem errors (e.g. EACCES/EBUSY) so teardown never aborts.
  }
}

/**
 * Creates `<dataDir>/collector-staging` at mode 0700.
 * `mkdir`'s mode is widened by the process umask, so chmod pins it.
 * An existing symlink or non-directory is not removed.
 */
async function prepareStaging(staging: string): Promise<'ok' | 'unavailable'> {
  let existing;
  try {
    existing = await lstat(staging);
  } catch (error: unknown) {
    if (!isEnoent(error)) return 'unavailable';
  }
  if (existing !== undefined) {
    if (existing.isSymbolicLink() || !existing.isDirectory()) return 'unavailable';
    try {
      await rm(staging, { recursive: true });
    } catch {
      return 'unavailable';
    }
  }
  try {
    await mkdir(staging, { mode: 0o700 });
    await chmod(staging, 0o700);
    const created = await lstat(staging);
    if (created.isSymbolicLink() || !created.isDirectory()) return 'unavailable';
    return 'ok';
  } catch {
    return 'unavailable';
  }
}

function containedPortrait(bundleDir: string, fileName: string): string | null {
  if (!PORTRAIT_FILE.test(fileName)) return null;
  const root = path.resolve(bundleDir);
  const resolved = path.resolve(root, fileName);
  const relative = path.relative(root, resolved);
  if (relative === '' || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    return null;
  }
  if (relative.includes(path.sep)) return null;
  return resolved;
}

async function resolveContainedDir(parentReal: string, segment: string): Promise<string | null> {
  const candidate = path.join(parentReal, segment);
  let info;
  try {
    info = await lstat(candidate);
  } catch {
    return null;
  }
  if (info.isSymbolicLink() || !info.isDirectory()) return null;
  let resolved: string;
  try {
    resolved = await realpath(candidate);
  } catch {
    return null;
  }
  if (path.relative(parentReal, resolved) !== segment) return null;
  return resolved;
}

async function resolveContainedFile(
  bundleReal: string,
  fileName: string,
): Promise<{ path: string; size: number } | null> {
  const candidate = path.join(bundleReal, fileName);
  let info;
  try {
    info = await lstat(candidate);
  } catch {
    return null;
  }
  if (info.isSymbolicLink() || !info.isFile()) return null;
  let resolved: string;
  try {
    resolved = await realpath(candidate);
  } catch {
    return null;
  }
  if (path.relative(bundleReal, resolved) !== fileName) return null;
  return { path: resolved, size: info.size };
}

export async function bundleRequest(
  stagingDir: string,
): Promise<{ manifest: unknown; files: Record<string, string> } | null> {
  let stagingInfo;
  try {
    stagingInfo = await lstat(stagingDir);
  } catch {
    return null;
  }
  if (stagingInfo.isSymbolicLink() || !stagingInfo.isDirectory()) return null;
  let stagingReal: string;
  try {
    stagingReal = await realpath(stagingDir);
  } catch {
    return null;
  }
  const collectorReal = await resolveContainedDir(stagingReal, 'wardboard-collector');
  if (collectorReal === null) return null;
  const bundleReal = await resolveContainedDir(collectorReal, 'bundle');
  if (bundleReal === null) return null;

  const manifestEntry = await resolveContainedFile(bundleReal, 'manifest.json');
  if (manifestEntry === null) return null;
  if (manifestEntry.size <= 0 || manifestEntry.size > MAX_BUNDLE_BYTES) return null;

  let manifestBytes: Buffer;
  try {
    manifestBytes = await readFile(manifestEntry.path);
  } catch {
    return null;
  }
  if (manifestBytes.byteLength === 0 || manifestBytes.byteLength > MAX_BUNDLE_BYTES) return null;

  let manifest: unknown;
  try {
    manifest = JSON.parse(manifestBytes.toString('utf8')) as unknown;
  } catch {
    return null;
  }
  if (!isRecord(manifest) || !Array.isArray(manifest.portraits)) return null;
  if (manifest.portraits.length > MAX_PORTRAITS) return null;

  let plannedBytes = manifestBytes.byteLength;
  const entries: { file: string; path: string }[] = [];
  const seen = new Set<string>();
  for (const portrait of manifest.portraits) {
    if (!isRecord(portrait) || typeof portrait.file !== 'string') return null;
    if (containedPortrait(bundleReal, portrait.file) === null) return null;
    if (seen.has(portrait.file)) continue;

    const fileEntry = await resolveContainedFile(bundleReal, portrait.file);
    if (fileEntry === null) return null;
    if (fileEntry.size <= 0 || fileEntry.size > MAX_PHOTO_BYTES) return null;
    if (plannedBytes + fileEntry.size > MAX_BUNDLE_BYTES) return null;
    plannedBytes += fileEntry.size;
    seen.add(portrait.file);
    entries.push({ file: portrait.file, path: fileEntry.path });
  }

  let actualBytes = manifestBytes.byteLength;
  const files: Record<string, string> = {};
  for (const entry of entries) {
    let bytes: Buffer;
    try {
      bytes = await readFile(entry.path);
    } catch {
      return null;
    }
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_PHOTO_BYTES) return null;
    actualBytes += bytes.byteLength;
    if (actualBytes > MAX_BUNDLE_BYTES) return null;
    files[entry.file] = bytes.toString('base64');
  }
  return { manifest, files };
}

export function createPhotoCollection(options: PhotoCollectionOptions): PhotoCollection {
  const staging = stagingPath(options.dataDir);
  let phase: Phase = 'idle';
  let lastLog = '';
  let signInMessage = '';
  let bundle: PhotoBundleResponse | undefined;
  let failureMessage = '';
  let runId = 0;
  let controller: AbortController | undefined;
  let waiter: Waiter | undefined;
  let inflight: Promise<void> | undefined;
  let closed = false;
  let opQueue: Promise<void> = Promise.resolve();

  function serialize<T>(operation: () => Promise<T>): Promise<T> {
    const next = opQueue.then(operation, operation);
    opQueue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  function resetIdle(): void {
    phase = 'idle';
    lastLog = '';
    signInMessage = '';
    bundle = undefined;
    failureMessage = '';
    controller = undefined;
    waiter = undefined;
    inflight = undefined;
  }

  function view(): string {
    if (phase === 'idle') return JSON.stringify({ status: 'idle', progress: '' });
    if (phase === 'running') return JSON.stringify({ status: 'running', progress: lastLog });
    if (phase === 'needs-sign-in') return JSON.stringify({ status: 'needs-sign-in', progress: signInMessage });
    if (phase === 'review' && bundle !== undefined) {
      return JSON.stringify({ status: 'review', progress: lastLog, bundle });
    }
    return JSON.stringify({ status: 'failed', progress: lastLog, message: failureMessage });
  }

  function waitForSignIn(id: number, message: string, signal: AbortSignal): Promise<void> {
    if (signal.aborted || id !== runId) return Promise.reject(new Error('aborted'));
    waiter?.reject();
    phase = 'needs-sign-in';
    signInMessage = message;
    return new Promise((resolve, reject) => {
      let settled = false;
      const finish = (kind: 'resolve' | 'reject'): void => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        if (waiter === current) waiter = undefined;
        if (kind === 'resolve') resolve();
        else reject(new Error('aborted'));
      };
      const onAbort = (): void => {
        finish('reject');
      };
      const current: Waiter = {
        resolve: () => {
          finish('resolve');
        },
        reject: () => {
          finish('reject');
        },
      };
      waiter = current;
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort);
    });
  }

  async function execute(id: number, active: AbortController, collector: PhotoCollector): Promise<void> {
    try {
      const result: CollectResult = await collector.collect({
        stagingDir: staging,
        config: collector.config,
        mode: 'new',
        browser: { headless: false },
        signal: active.signal,
        now: options.clock,
        log: (line) => {
          if (id === runId) lastLog = line;
          options.log?.(line);
        },
        waitForSignIn: (message) => waitForSignIn(id, message, active.signal),
      });
      if (id !== runId) return;
      if (result.status !== 'done') {
        await removeStagingBestEffort(staging);
        if (id !== runId) return;
        phase = 'failed';
        failureMessage = result.message;
        bundle = undefined;
        return;
      }
      const request = await bundleRequest(staging);
      const imported = request === null ? null : await importPhotoBundle(options.photos, request);
      if (id !== runId) return;
      await removeStagingBestEffort(staging);
      if (id !== runId) return;
      if (imported === null) {
        phase = 'failed';
        failureMessage = 'The collected bundle could not be read.';
        bundle = undefined;
        return;
      }
      phase = 'review';
      bundle = imported;
      failureMessage = '';
    } catch {
      if (id === runId) await removeStagingBestEffort(staging);
      if (id !== runId) return;
      phase = 'failed';
      failureMessage = 'Collection failed.';
      bundle = undefined;
    } finally {
      if (id === runId) {
        controller = undefined;
        waiter = undefined;
        inflight = undefined;
      }
    }
  }

  async function stopInFlight(): Promise<void> {
    controller?.abort();
    const pendingWait = waiter;
    waiter = undefined;
    pendingWait?.reject();
    const pending = inflight;
    if (pending !== undefined) {
      try {
        await pending;
      } catch {
        // execute() handles its own errors; guard so stopInFlight never rejects.
      }
    }
  }

  function isClosed(): boolean {
    return closed;
  }

  async function doStart(): Promise<{ status: number; body: string }> {
    if (isClosed() || options.collector === undefined) {
      return { status: 503, body: '{"error":"collector_unavailable"}' };
    }
    if (phase === 'running' || phase === 'needs-sign-in') {
      return { status: 409, body: '{"error":"already_running"}' };
    }
    if ((await prepareStaging(staging)) !== 'ok') {
      return { status: 500, body: '{"error":"staging_unavailable"}' };
    }
    if (isClosed()) {
      await removeStagingBestEffort(staging);
      return { status: 503, body: '{"error":"collector_unavailable"}' };
    }
    const collector = options.collector;
    phase = 'running';
    lastLog = '';
    signInMessage = '';
    bundle = undefined;
    failureMessage = '';
    const active = new AbortController();
    controller = active;
    const id = ++runId;
    const pending = execute(id, active, collector);
    inflight = pending;
    void pending.then(
      () => undefined,
      () => {
        if (id !== runId) return;
        phase = 'failed';
        failureMessage = 'Collection failed.';
      },
    );
    return { status: 200, body: '{"status":"running"}' };
  }

  async function doCancel(): Promise<{ status: number; body: string }> {
    if (phase === 'idle') return { status: 409, body: '{"error":"not_running"}' };
    if (phase === 'running' || phase === 'needs-sign-in' || inflight !== undefined) {
      await stopInFlight();
    }
    await removeStagingBestEffort(staging);
    resetIdle();
    return { status: 200, body: '{"status":"idle"}' };
  }

  async function doShutdown(): Promise<void> {
    if (phase === 'running' || phase === 'needs-sign-in' || inflight !== undefined) {
      await stopInFlight();
    }
    await removeStagingBestEffort(staging);
    resetIdle();
  }

  return {
    view,
    start: () => serialize(doStart),
    releaseWait() {
      if (phase !== 'needs-sign-in' || waiter === undefined) return { status: 409, body: '{"error":"not_waiting"}' };
      const pendingWait = waiter;
      waiter = undefined;
      phase = 'running';
      pendingWait.resolve();
      return { status: 200, body: '{"status":"running"}' };
    },
    cancel: () => serialize(doCancel),
    shutdown: () => {
      closed = true;
      return serialize(doShutdown);
    },
  };
}
