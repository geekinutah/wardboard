import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseConfig } from '../src/config.ts';
import {
  ALWAYS_FAILING,
  CANARIES,
  FIXTURE_NAMES,
  HOUSEHOLD_IMAGE_COUNT,
  HOUSEHOLDS,
  IMAGES,
  startDirectoryServer,
  type DirectoryServer,
  type Household,
} from './support/directory-server.ts';
import { sha256 } from './support/images.ts';
import {
  bundleDir,
  fixtureConfig,
  listFiles,
  readManifest,
  removeTemp,
  runCollector,
  tempStaging,
  workDir,
  type Manifest,
  type Run,
} from './support/run.ts';

const file = (image: string): string => {
  const bytes = IMAGES[image];
  if (bytes === undefined) throw new Error(`no fixture image ${image}`);
  return `${sha256(bytes)}.${image.endsWith('.png') ? 'png' : 'jpg'}`;
};

/** The manifest an uninterrupted run over the fictional directory must produce. */
export const EXPECTED_PORTRAITS = [
  { name: 'Ada Fictional', file: file('ada.png'), duplicateName: false },
  { name: 'Cal Sample', file: file('cal-delta.png'), duplicateName: true },
  { name: 'Cal Sample', file: file('cal-epsilon.png'), duplicateName: true },
  { name: 'Dee Imaginary', file: file('dee.jpg'), duplicateName: false },
  { name: 'Eli Madeup', file: file('eli.png'), duplicateName: false },
  { name: 'Gus Flaky', file: file('gus.jpg'), duplicateName: false },
  { name: 'Hal Twin', file: file('hal.png'), duplicateName: false },
  { name: 'Ivy Twin', file: file('ivy.png'), duplicateName: false },
].sort((a, b) => a.name.localeCompare(b.name, 'en') || (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));

describe('a full run over the fictional directory', () => {
  let server: DirectoryServer;
  let staging: string;
  let run: Run;
  let manifest: Manifest;

  beforeAll(async () => {
    server = await startDirectoryServer();
    staging = await tempStaging();
    run = await runCollector(staging, await fixtureConfig(server));
    manifest = (await readManifest(staging)).manifest;
  });

  afterAll(async () => {
    await server.close();
    await removeTemp(staging);
  });

  it('collects individual portraits and skips household images', async () => {
    expect(run.result).toMatchObject({ status: 'done', exitCode: 0 });
    expect(manifest.format).toBe('wardboard-photo-bundle');
    expect(manifest.version).toBe(1);
    expect(manifest.layoutVersion).toBe('directory-v1');
    expect(manifest.portraits).toEqual(EXPECTED_PORTRAITS);
    expect(manifest.skippedHousehold).toBe(HOUSEHOLD_IMAGE_COUNT);
    expect(HOUSEHOLD_IMAGE_COUNT).toBe(2);

    const files = await listFiles(bundleDir(staging));
    const householdHashes = HOUSEHOLDS.flatMap((h) => (h.image === undefined ? [] : [sha256(IMAGES[h.image] ?? Buffer.alloc(0))]));
    expect(householdHashes).toHaveLength(2);
    for (const name of files) {
      const bytes = await readFile(join(bundleDir(staging), name));
      expect(householdHashes).not.toContain(sha256(bytes));
    }
    // Household images were never downloaded, not even by the page itself.
    expect(server.photoRequests('household-beta.png')).toBe(0);
    expect(server.photoRequests('household-epsilon.png')).toBe(0);
  });

  it('records members with no portrait and failed images as missing', () => {
    expect(manifest.missing).toEqual([
      { name: 'Ben Example', reason: 'none' },
      { name: 'Fay Failing', reason: 'failed' },
    ]);
    expect(manifest.portraits.map((p) => p.name)).toContain('Gus Flaky');
    expect(run.logs.at(-1)).toBe(
      `Done. 8 portraits, 2 missing, 1 failed, 2 household images skipped. Bundle: ${bundleDir(staging)}`,
    );
  });

  it('retries are bounded', () => {
    // retries.image is 2 in the fixture config: 1 attempt + 2 retries.
    expect(server.photoRequests(ALWAYS_FAILING)).toBe(3);
    expect(server.photoRequests('gus.jpg')).toBe(2);
    expect(server.photoRequests('ada.png')).toBe(1);
  });

  it('namesakes are kept and flagged', () => {
    const cals = manifest.portraits.filter((p) => p.name === 'Cal Sample');
    expect(cals).toHaveLength(2);
    expect(new Set(cals.map((c) => c.file)).size).toBe(2);
    expect(cals.every((c) => c.duplicateName)).toBe(true);
    expect(manifest.portraits.filter((p) => p.name !== 'Cal Sample').every((p) => !p.duplicateName)).toBe(true);
  });

  it('identical bytes are written once', async () => {
    const hal = manifest.portraits.find((p) => p.name === 'Hal Twin');
    const ivy = manifest.portraits.find((p) => p.name === 'Ivy Twin');
    expect(hal?.file).toBeDefined();
    expect(hal?.file).toBe(ivy?.file);
    const files = await listFiles(bundleDir(staging));
    expect(files.filter((f) => f === hal?.file)).toHaveLength(1);
    // 7 distinct portrait byte strings plus the manifest.
    expect(files).toEqual([...new Set(EXPECTED_PORTRAITS.map((p) => p.file)), 'manifest.json'].sort());
    expect(files).toHaveLength(8);
    for (const name of files.filter((f) => f !== 'manifest.json')) {
      const bytes = await readFile(join(bundleDir(staging), name));
      expect(`${sha256(bytes)}.${name.split('.')[1] ?? ''}`).toBe(name);
    }
  });

  it('fetches use the signed-in context', () => {
    const portraitRequests = server.requests.filter((r) => r.path.startsWith('/photos/'));
    expect(portraitRequests.length).toBeGreaterThanOrEqual(10);
    expect(portraitRequests.every((r) => r.session)).toBe(true);
    expect(portraitRequests.filter((r) => r.status === 403)).toEqual([]);
    expect(server.requests.filter((r) => r.status === 403)).toEqual([]);
  });

  it('no canary value reaches staging, logs or the manifest', async () => {
    // The fixture pages really do carry the canaries the collector must drop.
    expect(CANARIES.length).toBeGreaterThan(5);
    const files = await listFiles(staging);
    expect(files).toContain(join('wardboard-collector', 'bundle', 'manifest.json'));
    expect(files).toContain(join('wardboard-collector', 'state.json'));
    for (const name of files) {
      const content = (await readFile(join(staging, name))).toString('latin1');
      for (const canary of CANARIES) {
        expect(content, `${name} contains ${canary}`).not.toContain(canary);
        expect(name).not.toContain(canary);
      }
      // No URLs or household names in any file.
      expect(content, `${name} contains a URL`).not.toContain(server.origin);
      expect(content).not.toContain('/photos/');
      for (const household of HOUSEHOLDS) expect(content).not.toContain(household.name);
    }
    const allLogs = run.logs.join('\n');
    for (const canary of CANARIES) expect(allLogs).not.toContain(canary);
    expect(allLogs).not.toContain('127.0.0.1');
    for (const name of FIXTURE_NAMES) expect(allLogs).not.toContain(name);
    expect(run.logs.some((line) => line.startsWith('Households 5 of 5'))).toBe(true);
  });

  it('only the fixture host is contacted', () => {
    // Recorded by the test itself (support/observe.ts), not reported by the collector.
    const { node, sockets, browser } = run.requests;
    const fixtureHost = new URL(server.origin).host;
    for (const url of [...node, ...browser]) expect(new URL(url).host, url).toBe(fixtureHost);
    // Every TCP connection this process opened went to the fixture host, so a
    // client that skips the request layer (node:net, http2, tls) is caught too.
    expect(sockets.length).toBeGreaterThan(0);
    for (const socket of sockets) expect(socket, 'TCP connection').toBe(fixtureHost);
    // Page navigations and member-portrait loads happen in the browser. The
    // browser's own session requests those portraits; retries still use the
    // context from this process.
    expect(browser.some((url) => new URL(url).pathname === '/households')).toBe(true);
    expect(browser.some((url) => new URL(url).pathname === '/households/0')).toBe(true);
    expect(browser.some((url) => new URL(url).pathname === '/photos/members/ada.png')).toBe(true);
    expect(node.some((url) => new URL(url).pathname === '/photos/members/gus.jpg')).toBe(true);
    // Every request the fixture server answered was seen by an observer.
    const seenPaths = new Set([...node, ...browser].map((url) => `${new URL(url).pathname}${new URL(url).search}`));
    expect(server.requests.length).toBeGreaterThan(5);
    for (const request of server.requests) expect(seenPaths, request.path).toContain(request.path);
  });
});

describe('portrait validation', () => {
  it('a sign-in page or an oversized image at a portrait URL is missing, never written', async () => {
    const MiB = 1024 * 1024;
    const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const padded = (size: number): Buffer => Buffer.concat([pngSignature, Buffer.alloc(size - pngSignature.length, 7)]);
    const signInPage = Buffer.from(
      '<!doctype html><html><body><form action="/signin"><input name="user"><p>CANARY-SIGNIN-PAGE</p></form></body></html>',
      'utf8',
    );
    const oversize = padded(6 * MiB);
    const atLimit = padded(5 * MiB);
    const server = await startDirectoryServer({
      households: [
        {
          name: 'Fictional Household Zeta',
          members: [
            { name: 'Ada Fictional', photo: 'ada.png' },
            { name: 'Kit Signin', photo: 'signin-page.jpg' },
            { name: 'Joy Oversize', photo: 'oversize.png' },
            { name: 'Lou Limit', photo: 'at-limit.png' },
          ],
        },
      ],
      photos: {
        'signin-page.jpg': { type: 'text/html', body: signInPage },
        'oversize.png': { type: 'image/png', body: oversize },
        'at-limit.png': { type: 'image/png', body: atLimit },
      },
    });
    const staging = await tempStaging();
    try {
      const run = await runCollector(staging, await fixtureConfig(server));
      expect(run.result).toMatchObject({ status: 'done', exitCode: 0 });
      const { manifest } = await readManifest(staging);
      expect(manifest.missing).toEqual([
        { name: 'Joy Oversize', reason: 'failed' },
        { name: 'Kit Signin', reason: 'failed' },
      ]);
      expect(manifest.portraits).toEqual([
        { name: 'Ada Fictional', file: file('ada.png'), duplicateName: false },
        { name: 'Lou Limit', file: `${sha256(atLimit)}.png`, duplicateName: false },
      ]);
      // They were fetched (with bounded retries) and rejected, not skipped.
      expect(server.photoRequests('signin-page.jpg')).toBe(3);
      expect(server.photoRequests('oversize.png')).toBe(3);
      expect(run.logs.at(-1)).toBe(
        `Done. 2 portraits, 2 missing, 2 failed, 0 household images skipped. Bundle: ${bundleDir(staging)}`,
      );

      expect(await listFiles(bundleDir(staging))).toEqual(
        [file('ada.png'), `${sha256(atLimit)}.png`, 'manifest.json'].sort(),
      );
      for (const name of await listFiles(staging)) {
        const bytes = await readFile(join(staging, name));
        expect(sha256(bytes), name).not.toBe(sha256(signInPage));
        expect(sha256(bytes), name).not.toBe(sha256(oversize));
        expect(bytes.length, name).toBeLessThanOrEqual(5 * MiB);
        expect(bytes.toString('latin1'), name).not.toContain('CANARY-SIGNIN-PAGE');
      }
    } finally {
      await server.close();
      await removeTemp(staging);
    }
  });

  it('stores a WebP member portrait as JPEG', async () => {
    const webp = Buffer.from(
      'UklGRhYCAABXRUJQVlA4WAoAAAAgAAAAAQAAAQAASUNDUMgBAAAAAAHIAAAAAAQwAABtbnRyUkdCIFhZWiAH4AABAAEAAAAAAABhY3NwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA9tYAAQAAAADTLQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlkZXNjAAAA8AAAACRyWFlaAAABFAAAABRnWFlaAAABKAAAABRiWFlaAAABPAAAABR3dHB0AAABUAAAABRyVFJDAAABZAAAAChnVFJDAAABZAAAAChiVFJDAAABZAAAAChjcHJ0AAABjAAAADxtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUgBHAEJYWVogAAAAAAAAb6IAADj1AAADkFhZWiAAAAAAAABimQAAt4UAABjaWFlaIAAAAAAAACSgAAAPhAAAts9YWVogAAAAAAAA9tYAAQAAAADTLXBhcmEAAAAAAAQAAAACZmYAAPKnAAANWQAAE9AAAApbAAAAAAAAAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAACAAAAAcAEcAbwBvAGcAbABlACAASQBuAGMALgAgADIAMAAxADZWUDggKAAAAJABAJ0BKgIAAgABQCYliAJ0ugADmAD++ajv7U2Kqed36FGyiXzAAAA=',
      'base64',
    );
    const server = await startDirectoryServer({
      households: [{ name: 'Fictional Household Web', members: [{ name: 'Wynn Picture', photo: 'wynn.webp' }] }],
      photos: { 'wynn.webp': { type: 'image/webp', body: webp } },
    });
    const staging = await tempStaging();
    try {
      const run = await runCollector(staging, await fixtureConfig(server));
      expect(run.result).toMatchObject({ status: 'done', exitCode: 0 });
      const { manifest } = await readManifest(staging);
      expect(manifest.portraits).toHaveLength(1);
      expect(manifest.portraits[0]?.name).toBe('Wynn Picture');
      expect(manifest.portraits[0]?.file.endsWith('.jpg')).toBe(true);
      const saved = await readFile(join(bundleDir(staging), manifest.portraits[0]?.file ?? ''));
      expect([...saved.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
      expect(server.photoRequests('wynn.webp')).toBe(1);
    } finally {
      await server.close();
      await removeTemp(staging);
    }
  });
});

describe('repeat runs', () => {
  it('repeat runs produce byte-identical manifests', async () => {
    const server = await startDirectoryServer();
    const first = await tempStaging();
    const second = await tempStaging();
    try {
      const config = await fixtureConfig(server);
      expect((await runCollector(first, config)).result.status).toBe('done');
      expect((await runCollector(second, config)).result.status).toBe('done');
      const a = await readManifest(first);
      const b = await readManifest(second);
      expect(a.text).toBe(b.text);
      expect(a.text.endsWith('}\n')).toBe(true);
      expect(a.text).toBe(`${JSON.stringify(a.manifest, null, 2)}\n`);
      expect(Object.keys(a.manifest).sort()).toEqual(
        ['format', 'layoutVersion', 'missing', 'portraits', 'skippedHousehold', 'version'].sort(),
      );
      expect(await listFiles(bundleDir(first))).toEqual(await listFiles(bundleDir(second)));
    } finally {
      await server.close();
      await removeTemp(first);
      await removeTemp(second);
    }
  });
});

describe('SPA navigation, resume reorder, WebP & security hardening, and layout diagnostics', () => {
  const SHIPPED = fileURLToPath(new URL('../config/directory.json', import.meta.url));
  const EXPIRED = 'Sign-in expired. Sign in again in the browser window, then press Enter here.';

  it('waits for SPA household content when list page already has an <h1>', async () => {
    const server = await startDirectoryServer({
      layout: 'v2',
      spa: { delayMs: 120 },
      households: [
        {
          id: 'spa-alpha',
          name: 'Fictional Household Alpha',
          image: 'household-beta.png',
          members: [
            { name: 'Ada Fictional', photo: 'ada.png' },
            { name: 'Ben Example' },
          ],
        },
        {
          id: 'spa-beta',
          name: 'Fictional Household Beta',
          members: [{ name: 'Eli Madeup', photo: 'eli.png' }],
        },
      ],
    });
    const staging = await tempStaging();
    try {
      const raw = JSON.parse(await readFile(SHIPPED, 'utf8')) as Record<string, unknown>;
      raw.startUrl = server.startUrl;
      raw.timeouts = { navigationMs: 10000, elementMs: 4000 };
      const config = parseConfig(raw);
      const run = await runCollector(staging, config);
      expect(run.result).toMatchObject({ status: 'done', exitCode: 0 });
      const { manifest } = await readManifest(staging);
      expect(manifest.portraits).toEqual([
        { name: 'Ada Fictional', file: file('ada.png'), duplicateName: false },
        { name: 'Eli Madeup', file: file('eli.png'), duplicateName: false },
      ]);
      expect(manifest.missing).toEqual([{ name: 'Ben Example', reason: 'none' }]);
      expect(manifest.skippedHousehold).toBe(1);
    } finally {
      await server.close();
      await removeTemp(staging);
    }
  });

  it('--resume after household list reorder does not skip or duplicate households', async () => {
    const alpha: Household = {
      id: 'hh-alpha',
      name: 'Fictional Household Alpha',
      members: [{ name: 'Ada Fictional', photo: 'ada.png' }],
    };
    const beta: Household = {
      id: 'hh-beta',
      name: 'Fictional Household Beta',
      members: [{ name: 'Eli Madeup', photo: 'eli.png' }],
    };
    const gamma: Household = {
      id: 'hh-gamma',
      name: 'Fictional Household Gamma',
      members: [{ name: 'Ben Example' }],
    };
    const delta: Household = {
      id: 'hh-delta',
      name: 'Fictional Household Delta',
      members: [{ name: 'Dee Imaginary', photo: 'dee.jpg' }],
    };
    const initialOrder: Household[] = [alpha, beta, gamma, delta];
    const reordered: Household[] = [gamma, alpha, delta, beta];

    const server = await startDirectoryServer({ households: initialOrder });
    const staging = await tempStaging();
    const reference = await tempStaging();
    try {
      const config = await fixtureConfig(server);
      const refRun = await runCollector(reference, config);
      expect(refRun.result.status).toBe('done');
      const expected = (await readManifest(reference)).text;

      const controller = new AbortController();
      const first = await runCollector(
        staging,
        config,
        { signal: controller.signal },
        {
          onLog: (line) => {
            if (line.startsWith('Households 2 of 4')) controller.abort();
          },
        },
      );
      expect(first.result.status).toBe('cancelled');

      // Reorder the directory before resuming: previously completed hh-alpha & hh-beta moved to indices 1 and 3.
      server.setHouseholds(reordered);
      const adaCountBefore = server.photoRequests('ada.png');
      const eliCountBefore = server.photoRequests('eli.png');

      const resumed = await runCollector(staging, config, { mode: 'resume' });
      expect(resumed.result).toMatchObject({ status: 'done', exitCode: 0 });
      // Previously completed households were not fetched again.
      expect(server.photoRequests('ada.png')).toBe(adaCountBefore);
      expect(server.photoRequests('eli.png')).toBe(eliCountBefore);
      expect((await readManifest(staging)).text).toBe(expected);
    } finally {
      await server.close();
      await removeTemp(staging);
      await removeTemp(reference);
    }
  });

  it('--resume migrates legacy state.json (no completedHouseholdKeys) across repeated resumes without duplicates', async () => {
    const server = await startDirectoryServer();
    const staging = await tempStaging();
    const reference = await tempStaging();
    try {
      const config = await fixtureConfig(server);
      const refRun = await runCollector(reference, config);
      expect(refRun.result.status).toBe('done');
      const expected = (await readManifest(reference)).text;

      // Run 1: collect first 2 households, then cancel.
      const c1 = new AbortController();
      const first = await runCollector(
        staging,
        config,
        { signal: c1.signal },
        {
          onLog: (line) => {
            if (line.startsWith('Households 2 of 5')) c1.abort();
          },
        },
      );
      expect(first.result.status).toBe('cancelled');
      const adaBefore = server.photoRequests('ada.png');
      const eliBefore = server.photoRequests('eli.png');

      // Strip completedHouseholdKeys to simulate a legacy pre-T-130 state.json.
      const statePath = join(workDir(staging), 'state.json');
      const legacy = JSON.parse(await readFile(statePath, 'utf8')) as Record<string, unknown>;
      delete legacy.completedHouseholdKeys;
      await writeFile(statePath, `${JSON.stringify(legacy, null, 2)}\n`);

      // Run 2 (--resume): collect household 3, then cancel again.
      const c2 = new AbortController();
      const second = await runCollector(
        staging,
        config,
        { mode: 'resume', signal: c2.signal },
        {
          onLog: (line) => {
            if (line.startsWith('Households ')) c2.abort();
          },
        },
      );
      expect(second.result.status).toBe('cancelled');
      expect(second.logs.some((line) => line.startsWith('Households 3 of 5'))).toBe(true);
      const midState = JSON.parse(await readFile(statePath, 'utf8')) as {
        completedHouseholds: number[];
        completedHouseholdKeys?: string[];
      };
      expect(midState.completedHouseholds).toEqual([0, 1, 2]);
      expect(midState.completedHouseholdKeys).toHaveLength(3);

      // Run 3 (--resume): finish households 4 and 5; households 0 and 1 must never be re-collected.
      const third = await runCollector(staging, config, { mode: 'resume' });
      expect(third.result).toMatchObject({ status: 'done', exitCode: 0 });
      expect(server.photoRequests('ada.png')).toBe(adaBefore);
      expect(server.photoRequests('eli.png')).toBe(eliBefore);
      const { manifest, text } = await readManifest(staging);
      expect(manifest.portraits).toHaveLength(8);
      expect(text).toBe(expected);
    } finally {
      await server.close();
      await removeTemp(staging);
      await removeTemp(reference);
    }
  });

  it('corrupt WebP (truncated RIFF....WEBP) and >5 MiB WebP record per-member failed without aborting', async () => {
    const MiB = 1024 * 1024;
    // Valid RIFF....WEBP header followed by truncated/corrupt payload.
    const corruptWebp = Buffer.from([
      0x52, 0x49, 0x46, 0x46, 0x20, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20, 0xde, 0xad,
    ]);
    // A valid 1x1 WebP padded past 5 MiB: without a pre-transcode size check,
    // Chromium decodes it to a small JPEG and falsely accepts the >5 MiB upload.
    const validWebp = Buffer.from(
      'UklGRhYCAABXRUJQVlA4WAoAAAAgAAAAAQAAAQAASUNDUMgBAAAAAAHIAAAAAAQwAABtbnRyUkdCIFhZWiAH4AABAAEAAAAAAABhY3NwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA9tYAAQAAAADTLQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlkZXNjAAAA8AAAACRyWFlaAAABFAAAABRnWFlaAAABKAAAABRiWFlaAAABPAAAABR3dHB0AAABUAAAABRyVFJDAAABZAAAAChnVFJDAAABZAAAAChiVFJDAAABZAAAAChjcHJ0AAABjAAAADxtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUgBHAEJYWVogAAAAAAAAb6IAADj1AAADkFhZWiAAAAAAAABimQAAt4UAABjaWFlaIAAAAAAAACSgAAAPhAAAts9YWVogAAAAAAAA9tYAAQAAAADTLXBhcmEAAAAAAAQAAAACZmYAAPKnAAANWQAAE9AAAApbAAAAAAAAAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAACAAAAAcAEcAbwBvAGcAbABlACAASQBuAGMALgAgADIAMAAxADZWUDggKAAAAJABAJ0BKgIAAgABQCYliAJ0ugADmAD++ajv7U2Kqed36FGyiXzAAAA=',
      'base64',
    );
    const oversizeWebp = Buffer.concat([validWebp, Buffer.alloc(6 * MiB - validWebp.length, 0)]);

    const server = await startDirectoryServer({
      households: [
        {
          name: 'Fictional Household WebpEdge',
          members: [
            { name: 'Ada Fictional', photo: 'ada.png' },
            { name: 'Corrupt Webp', photo: 'corrupt.webp' },
            { name: 'Oversize Webp', photo: 'oversize.webp' },
            { name: 'Eli Madeup', photo: 'eli.png' },
          ],
        },
      ],
      photos: {
        'corrupt.webp': { type: 'image/webp', body: corruptWebp },
        'oversize.webp': { type: 'image/webp', body: oversizeWebp },
      },
    });
    const staging = await tempStaging();
    try {
      const run = await runCollector(staging, await fixtureConfig(server));
      expect(run.result).toMatchObject({ status: 'done', exitCode: 0 });
      const { manifest } = await readManifest(staging);
      expect(manifest.portraits).toEqual([
        { name: 'Ada Fictional', file: file('ada.png'), duplicateName: false },
        { name: 'Eli Madeup', file: file('eli.png'), duplicateName: false },
      ]);
      expect(manifest.missing).toEqual([
        { name: 'Corrupt Webp', reason: 'failed' },
        { name: 'Oversize Webp', reason: 'failed' },
      ]);
      expect(server.photoRequests('corrupt.webp')).toBe(3);
      expect(server.photoRequests('oversize.webp')).toBe(3);
    } finally {
      await server.close();
      await removeTemp(staging);
    }
  });

  it('sign-out HTML response and sign-out redirect during portrait fetch trigger re-sign-in', async () => {
    const signInHtml = Buffer.from(
      '<!doctype html><html><body><div class="signed-out">Sign in again</div><form action="/signin"></form></body></html>',
      'utf8',
    );
    let htmlReauthed = false;
    let redirectReauthed = false;
    const server = await startDirectoryServer({
      households: [
        {
          name: 'Fictional Household Reauth',
          members: [
            { name: 'Ada Fictional', photo: 'html-reauth.png' },
            { name: 'Eli Madeup', photo: 'redirect-reauth.png' },
          ],
        },
      ],
      photos: {
        'html-reauth.png': () =>
          htmlReauthed
            ? { type: 'image/png', body: IMAGES['ada.png'] ?? Buffer.alloc(0) }
            : { type: 'text/html', body: signInHtml },
        'redirect-reauth.png': () =>
          redirectReauthed
            ? { type: 'image/png', body: IMAGES['eli.png'] ?? Buffer.alloc(0) }
            : { status: 302, type: 'text/plain', body: '', location: '/signin' },
      },
    });
    const staging = await tempStaging();
    try {
      let expiredPrompts = 0;
      const run = await runCollector(
        staging,
        await fixtureConfig(server),
        {},
        {
          onSignIn: (message) => {
            if (message === EXPIRED) {
              expiredPrompts += 1;
              if (expiredPrompts === 1) htmlReauthed = true;
              if (expiredPrompts === 2) redirectReauthed = true;
            }
          },
        },
      );
      expect(run.result).toMatchObject({ status: 'done', exitCode: 0 });
      expect(run.signInMessages.filter((m) => m === EXPIRED)).toHaveLength(2);
      const { manifest } = await readManifest(staging);
      expect(manifest.portraits).toEqual([
        { name: 'Ada Fictional', file: file('ada.png'), duplicateName: false },
        { name: 'Eli Madeup', file: file('eli.png'), duplicateName: false },
      ]);
      expect(manifest.missing).toEqual([]);
    } finally {
      await server.close();
      await removeTemp(staging);
    }
  });

  it('refuses non-loopback http: portrait URLs without contacting the remote host', async () => {
    const server = await startDirectoryServer({
      households: [
        {
          name: 'Fictional Household HttpRefuse',
          members: [
            { name: 'Ada Fictional', photo: 'ada.png' },
            { name: 'Cleartext Member', photoUrl: 'http://cleartext.example.invalid/photos/members/evil.png' },
          ],
        },
      ],
    });
    const staging = await tempStaging();
    try {
      const run = await runCollector(staging, await fixtureConfig(server));
      expect(run.result).toMatchObject({ status: 'done', exitCode: 0 });
      const { manifest } = await readManifest(staging);
      expect(manifest.portraits).toEqual([{ name: 'Ada Fictional', file: file('ada.png'), duplicateName: false }]);
      expect(manifest.missing).toEqual([{ name: 'Cleartext Member', reason: 'failed' }]);
      // No Node HTTP request or TCP socket was ever opened to the non-loopback host.
      expect(run.requests.node.some((u) => u.includes('cleartext.example.invalid'))).toBe(false);
      expect(run.requests.sockets.some((s) => s.includes('cleartext.example.invalid'))).toBe(false);
    } finally {
      await server.close();
      await removeTemp(staging);
    }
  });

  it('emits distinct fixed non-PII messages for list-timeout, zero-links, and zero-members', async () => {
    // 1. Household list did not appear in time
    const s1 = await startDirectoryServer();
    const d1 = await tempStaging();
    // 2. Household list appeared, but had zero household links
    const s2 = await startDirectoryServer({ listHtml: '<h1>Directory</h1><ul class="household-list"></ul>' });
    const d2 = await tempStaging();
    // 3. Household page appeared, but had zero member entries
    const s3 = await startDirectoryServer({
      households: [{ name: 'Fictional Household Empty', members: [] }],
    });
    const d3 = await tempStaging();
    try {
      const r1 = await runCollector(
        d1,
        await fixtureConfig(s1, (raw) => {
          (raw.selectors as Record<string, string>).householdList = 'ul.missing-list';
          (raw.timeouts as Record<string, number>).elementMs = 500;
        }),
      );
      const r2 = await runCollector(
        d2,
        await fixtureConfig(s2, (raw) => {
          (raw.timeouts as Record<string, number>).elementMs = 500;
        }),
      );
      const r3 = await runCollector(
        d3,
        await fixtureConfig(s3, (raw) => {
          (raw.timeouts as Record<string, number>).elementMs = 500;
        }),
      );

      for (const r of [r1, r2, r3]) {
        expect(r.result.status).toBe('unsupported_layout');
        expect(r.result.exitCode).toBe(1);
        expect(r.logs.length).toBeGreaterThanOrEqual(2);
        const joined = r.logs.join('\n');
        for (const canary of CANARIES) expect(joined).not.toContain(canary);
        expect(joined).not.toContain('127.0.0.1');
        expect(joined).not.toContain('Fictional Household Empty');
      }
      // Each failure emits its own distinct diagnostic line before the final summary.
      const cause1 = r1.logs[r1.logs.length - 2];
      const cause2 = r2.logs[r2.logs.length - 2];
      const cause3 = r3.logs[r3.logs.length - 2];
      expect(new Set([cause1, cause2, cause3]).size).toBe(3);
      expect(cause1).toMatch(/list/i);
      expect(cause2).toMatch(/link/i);
      expect(cause3).toMatch(/member/i);
    } finally {
      await s1.close();
      await s2.close();
      await s3.close();
      await removeTemp(d1);
      await removeTemp(d2);
      await removeTemp(d3);
    }
  });
});
