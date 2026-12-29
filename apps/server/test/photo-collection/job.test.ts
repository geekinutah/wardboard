import { createHash } from 'node:crypto';
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  readlink,
  rm,
  symlink,
  truncate,
  writeFile,
} from 'node:fs/promises';
import { globalAgent, request as httpRequest, type IncomingHttpHeaders } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { type DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { createAccess, type Access, type User } from '../../src/access/index.ts';
import { createBackup, readTar } from '../../src/backup/index.ts';
import { databasePath, migrate, openDatabase } from '../../src/db/index.ts';
import {
  fixtureIdentityProvider,
  startServer,
  type Config,
  type Identity,
  type RunningServer,
} from '../../src/index.ts';
import { createPhotoCollection } from '../../src/photo-collection/index.ts';
import { bundleRequest } from '../../src/photo-collection/job.ts';
import { createPhotoStore, MAX_BUNDLE_BYTES, MAX_PHOTO_BYTES } from '../../src/photos/index.ts';
import { jpegOfSize, minimalJpeg } from '../photos/fixtures.ts';

const CLOCK_ISO = '2026-08-01T00:00:00.000Z';
const BASE_ORIGIN = 'http://wardboard.example';
const FOREIGN_ORIGIN = 'http://evil.example';
const COLLECTION = '/api/admin/photo-collection';
const CONTINUE = '/api/admin/photo-collection/continue';
const CANCEL = '/api/admin/photo-collection/cancel';
const PORTRAIT_NAME = 'Zephyr Quilt';
const GIT_MESSAGE = 'Choose a staging folder outside any Git repository.';
const ADMIN: Identity = { login: 'admin@example.test', displayName: 'Admin Person' };
const EDITOR: Identity = { login: 'editor@example.test', displayName: 'Editor Person' };
const STRANGER: Identity = { login: 'stranger@example.test', displayName: 'Stranger Person' };

const directoryConfig = {
  layoutVersion: 'directory-v2',
  startUrl: 'https://directory.example.test/',
  selectors: {
    householdList: 'a.households',
    householdLink: 'a.household',
    householdName: 'h1',
    householdImage: 'img.household',
    memberEntry: 'div.member',
    memberName: 'a.member',
    memberPortrait: 'img.member',
    signedOut: 'form.signin',
  },
  timeouts: { navigationMs: 30_000, elementMs: 10_000 },
  retries: { image: 2 },
};

type CollectResult = {
  status: 'done' | 'cancelled' | 'unsupported_layout' | 'refused' | 'failed';
  exitCode: 0 | 1 | 2;
  message: string;
};

type CollectOptions = {
  stagingDir: string;
  config: typeof directoryConfig;
  mode: 'new' | 'resume';
  browser: { headless: boolean };
  waitForSignIn: (message: string) => Promise<void>;
  log: (line: string) => void;
  signal?: AbortSignal;
  now?: () => Date;
};

type Collector = {
  collect: (options: CollectOptions) => Promise<CollectResult>;
  config: typeof directoryConfig;
};

type Started = { server: RunningServer; dataDir: string; access: Access };

type HttpResult = { status: number; headers: IncomingHttpHeaders; body: Buffer };

const servers: RunningServer[] = [];
const databases: DatabaseSync[] = [];
const tempDirs: string[] = [];

function clock(): Date {
  return new Date(CLOCK_ISO);
}

function cancelledResult(): CollectResult {
  return { status: 'cancelled', exitCode: 1, message: 'cancelled' };
}

function doneResult(): CollectResult {
  return { status: 'done', exitCode: 0, message: 'done' };
}

function defer(): { promise: Promise<void>; resolve: () => void } {
  let resolvePromise: (() => void) | undefined;
  const promise = new Promise<void>((resolve) => {
    resolvePromise = resolve;
  });
  return {
    promise,
    resolve: () => {
      resolvePromise?.();
    },
  };
}

function isEnoent(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isUnknownArray(value: unknown): value is readonly unknown[] {
  return Array.isArray(value);
}

function bufferChunk(chunk: unknown): Buffer {
  if (Buffer.isBuffer(chunk)) return chunk;
  if (typeof chunk === 'string') return Buffer.from(chunk);
  throw new TypeError('unexpected chunk');
}

function portraitFileName(): string {
  return `${createHash('sha256').update(minimalJpeg()).digest('hex')}.jpg`;
}

function stagingPath(dataDir: string): string {
  return path.join(dataDir, 'collector-staging');
}

async function makeTemp(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'wardboard-photo-collection-'));
  tempDirs.push(dir);
  return dir;
}

function userByLogin(access: Access, login: string): User {
  const user = access.listUsers().find((candidate) => candidate.login === login);
  if (user === undefined) throw new Error(`missing user ${login}`);
  return user;
}

async function photoNames(dataDir: string): Promise<string[]> {
  try {
    return await readdir(path.join(dataDir, 'photos'));
  } catch (error: unknown) {
    if (isEnoent(error)) return [];
    throw error;
  }
}

async function expectMissing(target: string): Promise<void> {
  await expect(lstat(target)).rejects.toMatchObject({ code: 'ENOENT' });
}

async function writeBundle(
  stagingDir: string,
  name: string,
  duplicateName: boolean,
  skippedHousehold: number,
): Promise<string> {
  const bytes = minimalJpeg();
  const file = `${createHash('sha256').update(bytes).digest('hex')}.jpg`;
  const bundleDir = path.join(stagingDir, 'wardboard-collector', 'bundle');
  await mkdir(bundleDir, { recursive: true });
  await writeFile(path.join(bundleDir, file), bytes);
  const manifest = {
    format: 'wardboard-photo-bundle',
    version: 1,
    layoutVersion: 'directory-v2',
    portraits: [{ name, file, duplicateName }],
    missing: [],
    skippedHousehold,
  };
  await writeFile(path.join(bundleDir, 'manifest.json'), JSON.stringify(manifest));
  return file;
}

function call(
  port: number,
  method: string,
  requestPath: string,
  headers?: Record<string, string>,
): Promise<HttpResult> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      { hostname: '127.0.0.1', port, path: requestPath, method, headers, agent: false },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: unknown) => {
          chunks.push(bufferChunk(chunk));
        });
        res.on('end', () => {
          resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) });
        });
        res.on('error', reject);
      },
    );
    req.on('error', reject);
    req.end();
  });
}

function expectJson(result: HttpResult, status: number, body: unknown): void {
  expect(result.status).toBe(status);
  expect(result.headers['content-type']).toBe('application/json');
  expect(result.headers['cache-control']).toBe('no-store');
  expect(result.headers['x-content-type-options']).toBe('nosniff');
  expect(JSON.parse(result.body.toString('utf8'))).toEqual(body);
}

/** Polls GET with short async yields up to a bounded wall-clock deadline (B-114). */
async function until(port: number, ready: (body: unknown) => boolean, timeoutMs = 3_000): Promise<unknown> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const result = await call(port, 'GET', COLLECTION);
    const last = result.body.toString('utf8');
    let body: unknown;
    try {
      body = JSON.parse(last) as unknown;
    } catch {
      body = undefined;
    }
    if (result.status === 200 && ready(body)) {
      expect(result.headers['content-type']).toBe('application/json');
      expect(result.headers['cache-control']).toBe('no-store');
      expect(result.headers['x-content-type-options']).toBe('nosniff');
      return body;
    }
    if (Date.now() >= deadline) {
      throw new Error(`photo collection did not become ready within ${String(timeoutMs)}ms: ${last}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/** Polls a direct job's view() with short async yields up to a bounded wall-clock deadline (B-114). */
async function waitForJobStatus(
  job: { view(): string },
  expected: string,
  timeoutMs = 3_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const last = job.view();
    const parsed = JSON.parse(last) as { status: string };
    if (parsed.status === expected) return;
    if (Date.now() >= deadline) {
      throw new Error(
        `photo collection job did not reach status "${expected}" within ${String(timeoutMs)}ms: ${last}`,
      );
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

function post(started: Started, requestPath: string, origin: string | null = BASE_ORIGIN): Promise<HttpResult> {
  const headers = origin === null ? undefined : { origin };
  return call(started.server.port, 'POST', requestPath, headers);
}

function get(started: Started): Promise<HttpResult> {
  return call(started.server.port, 'GET', COLLECTION);
}

async function startWith(
  identity: Identity | null,
  extras?: { collector?: Collector; initialAdminLogin?: string; log?: (line: string) => void },
): Promise<Started> {
  const root = await makeTemp();
  const dataDir = path.join(root, 'data');
  const config: Config = {
    dataDir,
    baseUrl: BASE_ORIGIN,
    port: 0,
    host: '127.0.0.1',
    ...(extras?.initialAdminLogin !== undefined ? { initialAdminLogin: extras.initialAdminLogin } : {}),
  };
  const server = await startServer(config, {
    identityProvider: fixtureIdentityProvider(identity),
    clock,
    ...(extras?.collector === undefined ? {} : { photoCollector: extras.collector }),
    ...(extras?.log === undefined ? {} : { log: extras.log }),
  });
  servers.push(server);
  const db = openDatabase(databasePath(dataDir));
  databases.push(db);
  migrate(db);
  const access = createAccess(db, clock, () => 'photo-collection-access-id');
  return { server, dataDir, access };
}

function collector(collect: Collector['collect']): Collector {
  return { collect, config: directoryConfig };
}

function startAdmin(collect?: Collector['collect'], log?: (line: string) => void): Promise<Started> {
  return startWith(ADMIN, {
    initialAdminLogin: ADMIN.login,
    ...(collect === undefined ? {} : { collector: collector(collect) }),
    ...(log === undefined ? {} : { log }),
  });
}

async function startEditor(collect: Collector['collect']): Promise<Started> {
  const started = await startWith(EDITOR, {
    initialAdminLogin: ADMIN.login,
    collector: collector(collect),
  });
  const admin = userByLogin(started.access, ADMIN.login);
  expect(started.access.invite(admin.id, EDITOR.login).ok).toBe(true);
  return started;
}

afterEach(async () => {
  for (const server of servers.splice(0)) await server.close();
  for (const db of databases.splice(0)) db.close();
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('admin photo collection', () => {
  it('signed-out photo collection is unauthenticated', async () => {
    const started = await startWith(null, { initialAdminLogin: ADMIN.login });
    for (const requestPath of [COLLECTION, CONTINUE, CANCEL]) {
      expectJson(await call(started.server.port, 'GET', requestPath), 401, { error: 'unauthenticated' });
      expectJson(await call(started.server.port, 'POST', requestPath), 401, { error: 'unauthenticated' });
    }
  });

  it('an unknown login is forbidden', async () => {
    const started = await startWith(STRANGER, { initialAdminLogin: ADMIN.login });
    expectJson(await get(started), 403, { error: 'forbidden' });
  });

  it('an editor is forbidden on every photo-collection route', async () => {
    let calls = 0;
    const started = await startEditor(() => {
      calls += 1;
      return Promise.resolve(cancelledResult());
    });
    expectJson(await get(started), 403, { error: 'forbidden' });
    expectJson(await post(started, COLLECTION), 403, { error: 'forbidden' });
    expectJson(await post(started, CONTINUE), 403, { error: 'forbidden' });
    expectJson(await post(started, CANCEL), 403, { error: 'forbidden' });
    expect(calls).toBe(0);
  });

  it('admin POST without origin is forbidden', async () => {
    const started = await startAdmin(() => Promise.resolve(cancelledResult()));
    for (const requestPath of [COLLECTION, CONTINUE, CANCEL]) {
      expectJson(await post(started, requestPath, null), 403, { error: 'forbidden' });
      expectJson(await post(started, requestPath, FOREIGN_ORIGIN), 403, { error: 'forbidden' });
    }
    expectJson(await get(started), 200, { status: 'idle', progress: '' });
  });

  it('listen origin and app origin are both accepted', async () => {
    const hang = (options: CollectOptions): Promise<CollectResult> => {
      return options.waitForSignIn('Sign in.').then(() => cancelledResult());
    };
    const viaApp = await startAdmin(hang);
    expectJson(await post(viaApp, COLLECTION, BASE_ORIGIN), 200, { status: 'running' });
    const viaListen = await startAdmin(hang);
    expectJson(await post(viaListen, COLLECTION, viaListen.server.url), 200, { status: 'running' });
  });

  it('wrong method is rejected', async () => {
    const started = await startAdmin(() => Promise.resolve(cancelledResult()));
    const put = await call(started.server.port, 'PUT', COLLECTION, { origin: BASE_ORIGIN });
    expectJson(put, 405, { error: 'method_not_allowed' });
    expect(put.headers.allow).toBe('GET, POST');
    const getContinue = await call(started.server.port, 'GET', CONTINUE, { origin: BASE_ORIGIN });
    expectJson(getContinue, 405, { error: 'method_not_allowed' });
    expect(getContinue.headers.allow).toBe('POST');
  });

  it('no injected collector is unavailable and creates nothing', async () => {
    const started = await startAdmin();
    expectJson(await post(started, COLLECTION), 503, { error: 'collector_unavailable' });
    expectJson(await get(started), 200, { status: 'idle', progress: '' });
    await expectMissing(stagingPath(started.dataDir));
  });

  it('start calls collect once with a visible browser and the staging directory', async () => {
    const entered = defer();
    let calls = 0;
    let seen: CollectOptions | undefined;
    const started = await startAdmin(async (options) => {
      calls += 1;
      seen = options;
      entered.resolve();
      await options.waitForSignIn('Sign in.');
      return cancelledResult();
    });
    const response = await post(started, COLLECTION);
    expectJson(response, 200, { status: 'running' });
    await entered.promise;
    expect(calls).toBe(1);
    expect(seen?.mode).toBe('new');
    expect(seen?.browser.headless).toBe(false);
    expect(seen?.stagingDir).toBe(stagingPath(started.dataDir));
    expect(seen?.config).toEqual(directoryConfig);
    expect(seen?.now?.().toISOString()).toBe(CLOCK_ISO);
    expect(seen?.signal).toBeInstanceOf(AbortSignal);
    expect(seen?.signal?.aborted).toBe(false);
    const info = await lstat(stagingPath(started.dataDir));
    expect(info.isSymbolicLink()).toBe(false);
    expect(info.isDirectory()).toBe(true);
    expect(info.mode & 0o777).toBe(0o700);
    expect(path.dirname(stagingPath(started.dataDir))).toBe(started.dataDir);
  });

  it('POST start returns while sign-in is still pending', async () => {
    let settled = false;
    const started = await startAdmin((options) => {
      const pending = options.waitForSignIn('Sign in.');
      void pending.then(
        () => {
          settled = true;
        },
        () => {
          settled = true;
        },
      );
      return pending.then(() => cancelledResult());
    });
    expectJson(await post(started, COLLECTION), 200, { status: 'running' });
    await Promise.resolve();
    expect(settled).toBe(false);
  });

  it('GET reports the progress line and then needs-sign-in', async () => {
    const progressLine = 'Households 1 of 2 · portraits 0 · missing 0';
    const signIn = 'Sign in to the directory in the browser window.';
    const logged = defer();
    const releaseLog = defer();
    const waiting = defer();
    const started = await startAdmin(async (options) => {
      options.log(progressLine);
      logged.resolve();
      await releaseLog.promise;
      const pending = options.waitForSignIn(signIn);
      waiting.resolve();
      await pending;
      return cancelledResult();
    });
    expectJson(await post(started, COLLECTION), 200, { status: 'running' });
    await logged.promise;
    expectJson(await get(started), 200, { status: 'running', progress: progressLine });
    releaseLog.resolve();
    await waiting.promise;
    expectJson(await get(started), 200, { status: 'needs-sign-in', progress: signIn });
  });

  it('continue releases only the current wait', async () => {
    const firstEntered = defer();
    const releaseSecond = defer();
    const secondEntered = defer();
    let secondState: 'pending' | 'settled' = 'pending';
    const started = await startAdmin(async (options) => {
      const first = options.waitForSignIn('Sign in.');
      firstEntered.resolve();
      await first;
      await releaseSecond.promise;
      const second = options.waitForSignIn('Sign in again.');
      void second.then(
        () => {
          secondState = 'settled';
        },
        () => {
          secondState = 'settled';
        },
      );
      secondEntered.resolve();
      await second;
      return cancelledResult();
    });
    expectJson(await post(started, COLLECTION), 200, { status: 'running' });
    await firstEntered.promise;
    expectJson(await post(started, CONTINUE), 200, { status: 'running' });
    expectJson(await post(started, CONTINUE), 409, { error: 'not_waiting' });
    releaseSecond.resolve();
    await secondEntered.promise;
    await Promise.resolve();
    expect(secondState).toBe('pending');
    expectJson(await get(started), 200, { status: 'needs-sign-in', progress: 'Sign in again.' });
    expectJson(await post(started, CONTINUE), 200, { status: 'running' });
  });

  it('a second start while waiting is refused', async () => {
    let calls = 0;
    const started = await startAdmin(async (options) => {
      calls += 1;
      await options.waitForSignIn('Sign in.');
      return cancelledResult();
    });
    expectJson(await post(started, COLLECTION), 200, { status: 'running' });
    const waiting = await until(started.server.port, (body) => isRecord(body) && body.status === 'needs-sign-in');
    expect(waiting).toEqual({ status: 'needs-sign-in', progress: 'Sign in.' });
    expectJson(await post(started, COLLECTION), 409, { error: 'already_running' });
    expect(calls).toBe(1);
    expectJson(await get(started), 200, { status: 'needs-sign-in', progress: 'Sign in.' });
  });

  it('a finished bundle is sanitized into the review payload and staging is removed', async () => {
    const logs: string[] = [];
    const progressLine = 'Households 1 of 1 · portraits 1';
    const started = await startAdmin(async (options) => {
      options.log(progressLine);
      await writeBundle(options.stagingDir, PORTRAIT_NAME, true, 4);
      return doneResult();
    }, (line) => {
      logs.push(line);
    });
    expectJson(await post(started, COLLECTION), 200, { status: 'running' });
    const file = portraitFileName();
    const body = await until(started.server.port, (value) => isRecord(value) && value.status === 'review');
    expect(body).toEqual({
      status: 'review',
      progress: progressLine,
      bundle: {
        portraits: [{ name: PORTRAIT_NAME, file, photoRef: file, duplicateName: true }],
        missing: [],
        skippedHousehold: 4,
      },
    });
    const image = await call(started.server.port, 'GET', `/api/photos/${file}`);
    expect(image.status).toBe(200);
    expect(image.headers['content-type']).toBe('image/jpeg');
    expect(Buffer.compare(image.body, Buffer.from(minimalJpeg()))).toBe(0);
    await expectMissing(stagingPath(started.dataDir));
    expect(await photoNames(started.dataDir)).toEqual([file]);
    expect(logs.join('\n')).not.toContain(PORTRAIT_NAME);
  });

  it('an invalid done bundle stores nothing', async () => {
    const started = await startAdmin(async (options) => {
      const bundleDir = path.join(options.stagingDir, 'wardboard-collector', 'bundle');
      await mkdir(bundleDir, { recursive: true });
      const file = `${'ab'.repeat(32)}.jpg`;
      await writeFile(path.join(bundleDir, file), Buffer.from('not-a-photo'));
      await writeFile(
        path.join(bundleDir, 'manifest.json'),
        JSON.stringify({
          format: 'wardboard-photo-bundle',
          version: 1,
          layoutVersion: 'directory-v2',
          portraits: [{ name: 'Bad Portrait', file, duplicateName: false }],
          missing: [],
          skippedHousehold: 0,
        }),
      );
      return doneResult();
    });
    expectJson(await post(started, COLLECTION), 200, { status: 'running' });
    const body = await until(started.server.port, (value) => isRecord(value) && value.status === 'failed');
    expect(body).toEqual({
      status: 'failed',
      progress: '',
      message: 'The collected bundle could not be read.',
    });
    expect(await photoNames(started.dataDir)).toEqual([]);
    await expectMissing(stagingPath(started.dataDir));
  });

  it('collector refusal becomes failed and keeps a sibling file', async () => {
    const started = await startAdmin(() => Promise.resolve({ status: 'refused', exitCode: 2, message: GIT_MESSAGE }));
    const sibling = path.join(started.dataDir, 'beside.txt');
    await writeFile(sibling, 'stay-beside-staging');
    expectJson(await post(started, COLLECTION), 200, { status: 'running' });
    const body = await until(started.server.port, (value) => isRecord(value) && value.status === 'failed');
    expect(body).toEqual({ status: 'failed', progress: '', message: GIT_MESSAGE });
    expect(await readFile(sibling, 'utf8')).toBe('stay-beside-staging');
    expect((await lstat(databasePath(started.dataDir))).isFile()).toBe(true);
    await expectMissing(stagingPath(started.dataDir));
  });

  it('cancel aborts the wait and deletes staging', async () => {
    let signal: AbortSignal | undefined;
    let waitRejected = false;
    const entered = defer();
    const started = await startAdmin(async (options) => {
      signal = options.signal;
      const waiting = options.waitForSignIn('Sign in.');
      entered.resolve();
      try {
        await waiting;
      } catch (error: unknown) {
        waitRejected = error instanceof Error;
      }
      return cancelledResult();
    });
    expectJson(await post(started, COLLECTION), 200, { status: 'running' });
    await entered.promise;
    expectJson(await post(started, CANCEL), 200, { status: 'idle' });
    expect(signal?.aborted).toBe(true);
    expect(waitRejected).toBe(true);
    await expectMissing(stagingPath(started.dataDir));
  });

  it('cancel of a review returns idle and keeps stored photos', async () => {
    const started = await startAdmin(async (options) => {
      await writeBundle(options.stagingDir, PORTRAIT_NAME, false, 0);
      return doneResult();
    });
    expectJson(await post(started, COLLECTION), 200, { status: 'running' });
    const file = portraitFileName();
    await until(started.server.port, (value) => isRecord(value) && value.status === 'review');
    expectJson(await post(started, CANCEL), 200, { status: 'idle' });
    const image = await call(started.server.port, 'GET', `/api/photos/${file}`);
    expect(image.status).toBe(200);
    expect(Buffer.compare(image.body, Buffer.from(minimalJpeg()))).toBe(0);
    expect(await photoNames(started.dataDir)).toEqual([file]);
  });

  it('starting again after review runs a new collection', async () => {
    let round = 0;
    const started = await startAdmin(async (options) => {
      round += 1;
      const name = round === 1 ? 'First Portrait' : 'Second Portrait';
      await writeBundle(options.stagingDir, name, false, round);
      return doneResult();
    });
    expectJson(await post(started, COLLECTION), 200, { status: 'running' });
    const file = portraitFileName();
    const first = await until(started.server.port, (value) => isRecord(value) && value.status === 'review');
    expect(first).toEqual({
      status: 'review',
      progress: '',
      bundle: {
        portraits: [{ name: 'First Portrait', file, photoRef: file, duplicateName: false }],
        missing: [],
        skippedHousehold: 1,
      },
    });
    const again = await post(started, COLLECTION);
    expect(again.status).not.toBe(409);
    expectJson(again, 200, { status: 'running' });
    const second = await until(started.server.port, (value) => {
      if (!isRecord(value) || !isRecord(value.bundle) || !isUnknownArray(value.bundle.portraits)) return false;
      const portrait = value.bundle.portraits[0];
      return isRecord(portrait) && portrait.name === 'Second Portrait';
    });
    expect(second).toEqual({
      status: 'review',
      progress: '',
      bundle: {
        portraits: [{ name: 'Second Portrait', file, photoRef: file, duplicateName: false }],
        missing: [],
        skippedHousehold: 2,
      },
    });
  });

  it('close aborts the job and deletes staging', async () => {
    let signal: AbortSignal | undefined;
    const entered = defer();
    const started = await startAdmin(async (options) => {
      signal = options.signal;
      const waiting = options.waitForSignIn('Sign in.');
      entered.resolve();
      try {
        await waiting;
      } catch (error: unknown) {
        signal = options.signal;
        if (!(error instanceof Error)) throw error;
      }
      return cancelledResult();
    });
    expectJson(await post(started, COLLECTION), 200, { status: 'running' });
    await entered.promise;
    expectJson(await get(started), 200, { status: 'needs-sign-in', progress: 'Sign in.' });
    await started.server.close();
    expect(signal?.aborted).toBe(true);
    await expectMissing(stagingPath(started.dataDir));
  });

  it('a symlink staging path is not removed or collected', async () => {
    let calls = 0;
    const started = await startAdmin(() => {
      calls += 1;
      return Promise.resolve(cancelledResult());
    });
    const target = path.join(path.dirname(started.dataDir), 'symlink-target');
    await mkdir(target);
    await writeFile(path.join(target, 'kept.txt'), 'kept');
    const link = stagingPath(started.dataDir);
    await symlink(target, link);
    expectJson(await post(started, COLLECTION), 500, { error: 'staging_unavailable' });
    expect(calls).toBe(0);
    expect((await lstat(link)).isSymbolicLink()).toBe(true);
    expect(await readlink(link)).toBe(target);
    expect(await readdir(target)).toEqual(['kept.txt']);
    expect(await readFile(path.join(target, 'kept.txt'), 'utf8')).toBe('kept');
  });

  it('a backup omits collector staging', async () => {
    const marker = 'collector-staging-marker-9f3a';
    const ready = defer();
    const started = await startAdmin(async (options) => {
      await writeFile(path.join(options.stagingDir, marker), marker);
      ready.resolve();
      await options.waitForSignIn('Sign in.');
      return cancelledResult();
    });
    expectJson(await post(started, COLLECTION), 200, { status: 'running' });
    await ready.promise;
    expect(await readFile(path.join(stagingPath(started.dataDir), marker), 'utf8')).toBe(marker);
    const read = readTar(await createBackup(started.dataDir, clock));
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.entries.some((entry) => entry.name === 'wardboard.sqlite')).toBe(true);
    expect(read.entries.some((entry) => entry.name.includes('collector-staging') || entry.name.includes(marker))).toBe(
      false,
    );
    expect(read.entries.some((entry) => entry.bytes.toString('utf8').includes(marker))).toBe(false);
  });

  it('two servers do not share a job', async () => {
    const entered = defer();
    let callsOnB = 0;
    const serverA = await startAdmin(async (options) => {
      entered.resolve();
      await options.waitForSignIn('Sign in.');
      return cancelledResult();
    });
    const serverB = await startAdmin(() => {
      callsOnB += 1;
      return Promise.resolve(cancelledResult());
    });
    expectJson(await post(serverA, COLLECTION), 200, { status: 'running' });
    await entered.promise;
    expectJson(await get(serverB), 200, { status: 'idle', progress: '' });
    expect(callsOnB).toBe(0);
    const viewA = JSON.parse((await get(serverA)).body.toString('utf8')) as unknown;
    expect(isRecord(viewA) && viewA.status).not.toBe('idle');
  });

  it('a thrown collector becomes a fixed failure message', async () => {
    const started = await startAdmin(() => Promise.reject(new Error(`browser crashed: ${PORTRAIT_NAME}`)));
    expectJson(await post(started, COLLECTION), 200, { status: 'running' });
    const body = await until(started.server.port, (value) => isRecord(value) && value.status === 'failed');
    expect(body).toEqual({ status: 'failed', progress: '', message: 'Collection failed.' });
    await expectMissing(stagingPath(started.dataDir));
  });

  it('cancel while idle is refused', async () => {
    let calls = 0;
    const started = await startAdmin(() => {
      calls += 1;
      return Promise.resolve(cancelledResult());
    });
    expectJson(await post(started, CANCEL), 409, { error: 'not_running' });
    expectJson(await get(started), 200, { status: 'idle', progress: '' });
    expect(calls).toBe(0);
  });

  it('concurrent start() calls launch only one collector and return 409 to the second', async () => {
    // 1. Direct job calls racing during prepareStaging async yields (with pre-existing staging files).
    const dataDir = path.join(await makeTemp(), 'data');
    await mkdir(dataDir, { recursive: true });
    const staging = stagingPath(dataDir);
    await mkdir(path.join(staging, 'stale'), { recursive: true });
    await writeFile(path.join(staging, 'stale', 'old.txt'), 'old');

    let directCalls = 0;
    const directEntered = defer();
    const job = createPhotoCollection({
      dataDir,
      photos: createPhotoStore(dataDir),
      clock,
      collector: collector(async (options) => {
        directCalls += 1;
        directEntered.resolve();
        await options.waitForSignIn('Sign in.');
        return cancelledResult();
      }),
    });

    try {
      const [first, second, third] = await Promise.all([job.start(), job.start(), job.start()]);
      const results = [first, second, third];
      const ok = results.filter((r) => r.status === 200);
      const conflicts = results.filter((r) => r.status === 409);
      expect(ok).toEqual([{ status: 200, body: '{"status":"running"}' }]);
      expect(conflicts).toEqual([
        { status: 409, body: '{"error":"already_running"}' },
        { status: 409, body: '{"error":"already_running"}' },
      ]);
      await directEntered.promise;
      expect(directCalls).toBe(1);
    } finally {
      await job.shutdown();
    }

    // 2. Concurrent HTTP POST /api/admin/photo-collection requests.
    let httpCalls = 0;
    const httpEntered = defer();
    const started = await startAdmin(async (options) => {
      httpCalls += 1;
      httpEntered.resolve();
      await options.waitForSignIn('Sign in.');
      return cancelledResult();
    });
    const [resA, resB] = await Promise.all([post(started, COLLECTION), post(started, COLLECTION)]);
    const statuses = [resA.status, resB.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);
    const conflict = resA.status === 409 ? resA : resB;
    expectJson(conflict, 409, { error: 'already_running' });
    await httpEntered.promise;
    expect(httpCalls).toBe(1);
  });

  it("cancel() overlapping start() never deletes the new run's staging dir or orphans its collector", async () => {
    // 1. Overlapping cancel() + start() from 'review' while staging has files to remove.
    const reviewDir = path.join(await makeTemp(), 'review-data');
    await mkdir(reviewDir, { recursive: true });
    let reviewRun = 0;
    let secondSignal: AbortSignal | undefined;
    const secondEntered = defer();
    const reviewJob = createPhotoCollection({
      dataDir: reviewDir,
      photos: createPhotoStore(reviewDir),
      clock,
      collector: collector(async (options) => {
        reviewRun += 1;
        if (reviewRun === 1) {
          await writeBundle(options.stagingDir, PORTRAIT_NAME, false, 0);
          return doneResult();
        }
        secondSignal = options.signal;
        secondEntered.resolve();
        await options.waitForSignIn('Sign in.');
        return cancelledResult();
      }),
    });

    try {
      expect(await reviewJob.start()).toEqual({ status: 200, body: '{"status":"running"}' });
      // Wait for review phase.
      await waitForJobStatus(reviewJob, 'review');
      expect((JSON.parse(reviewJob.view()) as { status: string }).status).toBe('review');

      // Put files in staging so cancel()'s removeStaging() performs real async rm work.
      const reviewStaging = stagingPath(reviewDir);
      await mkdir(path.join(reviewStaging, 'leftover'), { recursive: true });
      await writeFile(path.join(reviewStaging, 'leftover', 'tmp.txt'), 'tmp');

      const [cancelRes, startRes] = await Promise.all([reviewJob.cancel(), reviewJob.start()]);
      expect(cancelRes).toEqual({ status: 200, body: '{"status":"idle"}' });
      expect(startRes).toEqual({ status: 200, body: '{"status":"running"}' });
      await secondEntered.promise;
      expect(reviewRun).toBe(2);
      // New run's staging dir must still exist and collector must not be orphaned.
      const info = await lstat(reviewStaging);
      expect(info.isDirectory()).toBe(true);
      expect(secondSignal?.aborted).toBe(false);
      const view = JSON.parse(reviewJob.view()) as { status: string };
      expect(['running', 'needs-sign-in']).toContain(view.status);
      // Subsequent cancel must cleanly abort the second collector.
      expect(await reviewJob.cancel()).toEqual({ status: 200, body: '{"status":"idle"}' });
      expect(secondSignal?.aborted).toBe(true);
      await expectMissing(reviewStaging);
    } finally {
      await reviewJob.shutdown();
    }

    // 2. Overlapping start() + cancel() from 'failed' (start yields in prepareStaging while cancel arrives).
    const failedDir = path.join(await makeTemp(), 'failed-data');
    await mkdir(failedDir, { recursive: true });
    let failedRun = 0;
    let failedSecondSignal: AbortSignal | undefined;
    const failedJob = createPhotoCollection({
      dataDir: failedDir,
      photos: createPhotoStore(failedDir),
      clock,
      collector: collector(async (options) => {
        failedRun += 1;
        if (failedRun === 1) {
          return { status: 'refused', exitCode: 2, message: GIT_MESSAGE };
        }
        failedSecondSignal = options.signal;
        await options.waitForSignIn('Sign in.');
        return cancelledResult();
      }),
    });

    try {
      expect(await failedJob.start()).toEqual({ status: 200, body: '{"status":"running"}' });
      await waitForJobStatus(failedJob, 'failed');
      expect((JSON.parse(failedJob.view()) as { status: string }).status).toBe('failed');

      const [startRes, cancelRes] = await Promise.all([failedJob.start(), failedJob.cancel()]);
      expect(startRes).toEqual({ status: 200, body: '{"status":"running"}' });
      expect(cancelRes).toEqual({ status: 200, body: '{"status":"idle"}' });
      expect(failedRun).toBe(2);
      expect(failedSecondSignal?.aborted).toBe(true);
      expect(JSON.parse(failedJob.view())).toEqual({ status: 'idle', progress: '' });
      await expectMissing(stagingPath(failedDir));
    } finally {
      await failedJob.shutdown();
    }

    // 3. Overlapping cancel() + start() from 'failed' (cancel arrives first while staging has files).
    const failedCancelDir = path.join(await makeTemp(), 'failed-cancel-data');
    await mkdir(failedCancelDir, { recursive: true });
    let failedCancelRun = 0;
    let failedCancelSecondSignal: AbortSignal | undefined;
    const failedCancelSecondEntered = defer();
    const failedCancelJob = createPhotoCollection({
      dataDir: failedCancelDir,
      photos: createPhotoStore(failedCancelDir),
      clock,
      collector: collector(async (options) => {
        failedCancelRun += 1;
        if (failedCancelRun === 1) {
          return { status: 'refused', exitCode: 2, message: GIT_MESSAGE };
        }
        failedCancelSecondSignal = options.signal;
        failedCancelSecondEntered.resolve();
        await options.waitForSignIn('Sign in.');
        return cancelledResult();
      }),
    });

    try {
      expect(await failedCancelJob.start()).toEqual({ status: 200, body: '{"status":"running"}' });
      await waitForJobStatus(failedCancelJob, 'failed');
      expect((JSON.parse(failedCancelJob.view()) as { status: string }).status).toBe('failed');

      const failedCancelStaging = stagingPath(failedCancelDir);
      await mkdir(path.join(failedCancelStaging, 'leftover'), { recursive: true });
      await writeFile(path.join(failedCancelStaging, 'leftover', 'tmp.txt'), 'tmp');

      const [cancelRes, startRes] = await Promise.all([failedCancelJob.cancel(), failedCancelJob.start()]);
      expect(cancelRes).toEqual({ status: 200, body: '{"status":"idle"}' });
      expect(startRes).toEqual({ status: 200, body: '{"status":"running"}' });
      await failedCancelSecondEntered.promise;
      expect(failedCancelRun).toBe(2);
      expect((await lstat(failedCancelStaging)).isDirectory()).toBe(true);
      expect(failedCancelSecondSignal?.aborted).toBe(false);
      expect(await failedCancelJob.cancel()).toEqual({ status: 200, body: '{"status":"idle"}' });
      expect(failedCancelSecondSignal?.aborted).toBe(true);
      await expectMissing(failedCancelStaging);
    } finally {
      await failedCancelJob.shutdown();
    }
  });

  it('shutdown() resolves cleanly even when staging removal fails', async () => {
    let lockedDir: string | undefined;
    let signal: AbortSignal | undefined;
    const entered = defer();
    const started = await startAdmin(async (options) => {
      signal = options.signal;
      lockedDir = path.join(options.stagingDir, 'locked');
      await mkdir(lockedDir, { recursive: true });
      await writeFile(path.join(lockedDir, 'held.txt'), 'cannot-unlink');
      await chmod(lockedDir, 0o500);
      const waiting = options.waitForSignIn('Sign in.');
      entered.resolve();
      try {
        await waiting;
      } catch (error: unknown) {
        if (!(error instanceof Error)) throw error;
      }
      return cancelledResult();
    });

    try {
      expectJson(await post(started, COLLECTION), 200, { status: 'running' });
      await entered.promise;
      expectJson(await get(started), 200, { status: 'needs-sign-in', progress: 'Sign in.' });
      const pooledForServer = Object.entries(globalAgent.freeSockets)
        .filter(
          ([key, sockets]) =>
            key.startsWith(`127.0.0.1:${String(started.server.port)}:`) &&
            sockets !== undefined &&
            sockets.length > 0,
        )
        .map(([key]) => key);
      expect(pooledForServer).toEqual([]);

      // server.close() must resolve cleanly even though rm(staging) hits EACCES,
      // and must still tear down the HTTP listener.
      await expect(started.server.close()).resolves.toBeUndefined();
      expect(signal?.aborted).toBe(true);
      await expect(call(started.server.port, 'GET', COLLECTION)).rejects.toMatchObject({ code: 'ECONNREFUSED' });
    } finally {
      if (lockedDir !== undefined) await chmod(lockedDir, 0o700).catch(() => undefined);
    }

    // Also verify direct shutdown() while idle with an unremovable staging dir resolves cleanly.
    const directDataDir = path.join(await makeTemp(), 'direct-shutdown');
    const directLocked = path.join(stagingPath(directDataDir), 'locked');
    await mkdir(directLocked, { recursive: true });
    await writeFile(path.join(directLocked, 'held.txt'), 'cannot-unlink');
    await chmod(directLocked, 0o500);
    const directJob = createPhotoCollection({
      dataDir: directDataDir,
      photos: createPhotoStore(directDataDir),
      clock,
      collector: undefined,
    });
    try {
      await expect(directJob.shutdown()).resolves.toBeUndefined();
      expect(JSON.parse(directJob.view())).toEqual({ status: 'idle', progress: '' });
    } finally {
      await chmod(directLocked, 0o700).catch(() => undefined);
    }
  });

  it('bundleRequest() rejects symlinks inside bundleDir and enforces size caps before loading', async () => {
    // 1. Symlinked portrait pointing to a valid JPEG outside bundleDir must be rejected.
    const outsideRoot = await makeTemp();
    const outsideBytes = minimalJpeg();
    const outsideFile = path.join(outsideRoot, 'outside.jpg');
    await writeFile(outsideFile, outsideBytes);
    const outsideLinkName = `${createHash('sha256').update(outsideBytes).digest('hex')}.jpg`;

    const symlinkServer = await startAdmin(async (options) => {
      const bundleDir = path.join(options.stagingDir, 'wardboard-collector', 'bundle');
      await mkdir(bundleDir, { recursive: true });
      await symlink(outsideFile, path.join(bundleDir, outsideLinkName));
      await writeFile(
        path.join(bundleDir, 'manifest.json'),
        JSON.stringify({
          format: 'wardboard-photo-bundle',
          version: 1,
          layoutVersion: 'directory-v2',
          portraits: [{ name: 'Symlink Escape', file: outsideLinkName, duplicateName: false }],
          missing: [],
          skippedHousehold: 0,
        }),
      );
      return doneResult();
    });
    expectJson(await post(symlinkServer, COLLECTION), 200, { status: 'running' });
    const symlinkResult = await until(symlinkServer.server.port, (value) => isRecord(value) && value.status !== 'running');
    expect(symlinkResult).toEqual({
      status: 'failed',
      progress: '',
      message: 'The collected bundle could not be read.',
    });
    expect(await photoNames(symlinkServer.dataDir)).toEqual([]);

    // 2. Direct bundleRequest(): symlinked portrait pointing to /etc/hosts or sibling file is rejected before reading.
    const hostsStaging = path.join(await makeTemp(), 'hosts-staging');
    const hostsBundle = path.join(hostsStaging, 'wardboard-collector', 'bundle');
    await mkdir(hostsBundle, { recursive: true });
    const hostsName = `${'aa'.repeat(32)}.jpg`;
    await symlink('/etc/hosts', path.join(hostsBundle, hostsName));
    await writeFile(
      path.join(hostsBundle, 'manifest.json'),
      JSON.stringify({
        format: 'wardboard-photo-bundle',
        version: 1,
        layoutVersion: 'directory-v2',
        portraits: [{ name: 'Hosts Escape', file: hostsName, duplicateName: false }],
        missing: [],
        skippedHousehold: 0,
      }),
    );
    expect(await bundleRequest(hostsStaging)).toBeNull();

    // 3. Direct bundleRequest(): symlinked manifest.json and symlinked bundle dir are rejected.
    const manifestLinkStaging = path.join(await makeTemp(), 'manifest-link-staging');
    const manifestLinkBundle = path.join(manifestLinkStaging, 'wardboard-collector', 'bundle');
    await mkdir(manifestLinkBundle, { recursive: true });
    const realManifest = path.join(outsideRoot, 'manifest.json');
    await writeFile(
      realManifest,
      JSON.stringify({
        format: 'wardboard-photo-bundle',
        version: 1,
        layoutVersion: 'directory-v2',
        portraits: [],
        missing: [],
        skippedHousehold: 0,
      }),
    );
    await symlink(realManifest, path.join(manifestLinkBundle, 'manifest.json'));
    expect(await bundleRequest(manifestLinkStaging)).toBeNull();

    const dirLinkStaging = path.join(await makeTemp(), 'dir-link-staging');
    await mkdir(path.join(dirLinkStaging, 'wardboard-collector'), { recursive: true });
    const externalBundleDir = path.join(outsideRoot, 'external-bundle');
    await mkdir(externalBundleDir, { recursive: true });
    await writeFile(path.join(externalBundleDir, 'manifest.json'), await readFile(realManifest));
    await symlink(externalBundleDir, path.join(dirLinkStaging, 'wardboard-collector', 'bundle'));
    expect(await bundleRequest(dirLinkStaging)).toBeNull();

    // 4. Direct bundleRequest(): oversized single portrait (> MAX_PHOTO_BYTES) rejected before loading into RAM.
    const oversizedStaging = path.join(await makeTemp(), 'oversized-photo-staging');
    const oversizedBundle = path.join(oversizedStaging, 'wardboard-collector', 'bundle');
    await mkdir(oversizedBundle, { recursive: true });
    const oversizedName = `${'bb'.repeat(32)}.jpg`;
    const oversizedPath = path.join(oversizedBundle, oversizedName);
    await writeFile(oversizedPath, '');
    await truncate(oversizedPath, MAX_PHOTO_BYTES + 1);
    await writeFile(
      path.join(oversizedBundle, 'manifest.json'),
      JSON.stringify({
        format: 'wardboard-photo-bundle',
        version: 1,
        layoutVersion: 'directory-v2',
        portraits: [{ name: 'Oversized Photo', file: oversizedName, duplicateName: false }],
        missing: [],
        skippedHousehold: 0,
      }),
    );
    expect(await bundleRequest(oversizedStaging)).toBeNull();

    // 5. Direct bundleRequest(): oversized manifest.json (> MAX_BUNDLE_BYTES) rejected before reading.
    const oversizedManifestStaging = path.join(await makeTemp(), 'oversized-manifest-staging');
    const oversizedManifestBundle = path.join(oversizedManifestStaging, 'wardboard-collector', 'bundle');
    await mkdir(oversizedManifestBundle, { recursive: true });
    const oversizedManifestPath = path.join(oversizedManifestBundle, 'manifest.json');
    await writeFile(oversizedManifestPath, '');
    await truncate(oversizedManifestPath, MAX_BUNDLE_BYTES + 1);
    expect(await bundleRequest(oversizedManifestStaging)).toBeNull();

    // 6. Cumulative bundle exceeding MAX_BUNDLE_BYTES (each individual file <= MAX_PHOTO_BYTES) must be rejected.
    const perPhotoSize = Math.floor(MAX_PHOTO_BYTES * 0.9); // ~4.5 MiB each; 6 files = ~27 MiB > 25 MiB MAX_BUNDLE_BYTES
    expect(perPhotoSize).toBeLessThanOrEqual(MAX_PHOTO_BYTES);
    expect(perPhotoSize * 6).toBeGreaterThan(MAX_BUNDLE_BYTES);

    const preparedPhotos: { name: string; file: string; bytes: Uint8Array }[] = [];
    for (let i = 0; i < 6; i += 1) {
      const bytes = jpegOfSize(perPhotoSize);
      bytes[4] = i + 1;
      const file = `${createHash('sha256').update(bytes).digest('hex')}.jpg`;
      preparedPhotos.push({ name: `Member ${String(i)}`, file, bytes });
    }

    const budgetWritten = defer();
    const budgetServer = await startAdmin(async (options) => {
      const bundleDir = path.join(options.stagingDir, 'wardboard-collector', 'bundle');
      await mkdir(bundleDir, { recursive: true });
      for (const entry of preparedPhotos) {
        await writeFile(path.join(bundleDir, entry.file), entry.bytes);
      }
      await writeFile(
        path.join(bundleDir, 'manifest.json'),
        JSON.stringify({
          format: 'wardboard-photo-bundle',
          version: 1,
          layoutVersion: 'directory-v2',
          portraits: preparedPhotos.map(({ name, file }) => ({ name, file, duplicateName: false })),
          missing: [],
          skippedHousehold: 0,
        }),
      );
      budgetWritten.resolve();
      return doneResult();
    });
    expectJson(await post(budgetServer, COLLECTION), 200, { status: 'running' });
    await budgetWritten.promise;
    const budgetResult = await until(budgetServer.server.port, (value) => isRecord(value) && value.status !== 'running');
    expect(budgetResult).toEqual({
      status: 'failed',
      progress: '',
      message: 'The collected bundle could not be read.',
    });
    expect(await photoNames(budgetServer.dataDir)).toEqual([]);
  });
});
