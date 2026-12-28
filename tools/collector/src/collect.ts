import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { chromium, errors, type Browser, type Page } from 'playwright';
import { isAllowedUrl, type DirectoryConfig } from './config.ts';
import {
  bundleDirOf,
  createWorkDir,
  ensureBundleDir,
  insideGitRepository,
  isStaleState,
  readState,
  RETENTION_DAYS,
  workDirOf,
  writeManifestText,
  writePortraitFile,
  writeState,
  type Missing,
  type Portrait,
  type State,
} from './staging.ts';

export { cleanup, WORK_DIR_NAME, type CleanupResult } from './staging.ts';

export type CollectOptions = {
  stagingDir: string;
  config: DirectoryConfig;
  mode: 'new' | 'resume';
  browser: { headless: boolean };
  /** CLI: print the message and wait for Enter. */
  waitForSignIn: (message: string) => Promise<void>;
  /** CLI: stdout. Receives counts and fixed text only. */
  log: (line: string) => void;
  /** Cancellation (CLI: Ctrl-C). */
  signal?: AbortSignal;
  /** Clock for the resume retention check. */
  now?: () => Date;
};

export type CollectResult = {
  status: 'done' | 'cancelled' | 'unsupported_layout' | 'refused' | 'failed';
  exitCode: 0 | 1 | 2;
  message: string;
};

export const MESSAGES = {
  signIn: 'Sign in to the directory in the browser window that opened, then press Enter here.',
  expired: 'Sign-in expired. Sign in again in the browser window, then press Enter here.',
  git: 'Choose a staging folder outside any Git repository.',
  existing:
    'A previous collection exists in this folder. Run again with --resume to continue it or --cleanup to delete it.',
  noResume: 'There is no collection to resume in this folder.',
  unreadable: 'The saved collection could not be read. Run again with --cleanup to delete it.',
  old: `This collection is more than ${String(RETENTION_DAYS)} days old. Run again with --cleanup to delete it.`,
  otherLayout: 'This collection used a different directory layout. Run again with --cleanup to delete it.',
  cancelled: 'Collection cancelled. Run again with --resume to continue or --cleanup to delete what was collected.',
  pageFailed: 'Page did not load',
  imageFailed: 'Image request failed',
  collectionFailed:
    'Collection failed. Run again with --resume to continue or --cleanup to delete what was collected.',
} as const;

export const LAYOUT_MESSAGES = {
  listTimeout: 'Household list did not appear in time.',
  noHouseholdLinks: 'Household list had no household links.',
  householdTimeout: 'Household page did not appear in time.',
  noMembers: 'Household page had no member entries.',
  missingMemberName: 'Member entry had no name.',
} as const;

type LayoutCause = keyof typeof LAYOUT_MESSAGES;

const unsupportedLayout = (version: string): string =>
  `Unsupported directory layout (expected ${version}). Nothing was imported.`;

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const JPEG = [0xff, 0xd8, 0xff];
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

class Cancelled extends Error {}
class LayoutMismatch extends Error {
  readonly causeMessage: string;
  constructor(cause: LayoutCause) {
    super(LAYOUT_MESSAGES[cause]);
    this.causeMessage = LAYOUT_MESSAGES[cause];
  }
}

/** The image extension when `bytes` is an acceptable portrait, otherwise `undefined`. */
export function portraitExtension(bytes: Uint8Array): 'jpg' | 'png' | undefined {
  if (bytes.length === 0 || bytes.length > MAX_IMAGE_BYTES) return undefined;
  const startsWith = (signature: number[]): boolean => signature.every((b, i) => bytes[i] === b);
  if (startsWith(JPEG)) return 'jpg';
  if (startsWith(PNG)) return 'png';
  return undefined;
}

/** WebP portraits are drawn to a JPEG in the page. The stored file stays JPEG. */
function isWebp(bytes: Uint8Array): boolean {
  return (
    bytes.length > 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  );
}

async function webpToJpeg(page: Page, bytes: Buffer): Promise<Buffer | undefined> {
  let dataUrl: string | null;
  try {
    dataUrl = await page.evaluate(async (encoded: string) => {
      const binary = atob(encoded);
      const raw = new Uint8Array(binary.length);
      for (let index = 0; index < binary.length; index += 1) raw[index] = binary.charCodeAt(index);
      let bitmap: ImageBitmap | undefined;
      try {
        bitmap = await createImageBitmap(new Blob([raw], { type: 'image/webp' }));
        const canvas = document.createElement('canvas');
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        const context2d = canvas.getContext('2d');
        if (context2d === null) return null;
        context2d.drawImage(bitmap, 0, 0);
        return canvas.toDataURL('image/jpeg', 0.92);
      } catch {
        return null;
      } finally {
        bitmap?.close();
      }
    }, bytes.toString('base64'));
  } catch {
    return undefined;
  }
  if (dataUrl === null || !dataUrl.startsWith('data:image/jpeg;base64,')) return undefined;
  return Buffer.from(dataUrl.slice('data:image/jpeg;base64,'.length), 'base64');
}

async function acceptPortrait(
  page: Page,
  bytes: Buffer,
): Promise<{ bytes: Buffer; extension: 'jpg' | 'png' } | undefined> {
  if (bytes.length === 0 || bytes.length > MAX_IMAGE_BYTES) return undefined;
  const direct = portraitExtension(bytes);
  if (direct !== undefined) return { bytes, extension: direct };
  if (!isWebp(bytes)) return undefined;
  const jpeg = await webpToJpeg(page, bytes);
  if (jpeg === undefined) return undefined;
  const extension = portraitExtension(jpeg);
  return extension === undefined ? undefined : { bytes: jpeg, extension };
}

/** Extracts URL matchers from CSS `[src...]` attribute selectors, falling back to a default substring. */
function extractSrcMatchers(selector: string, fallback: string): ((url: string) => boolean)[] {
  const matchers: ((url: string) => boolean)[] = [];
  const regex = /\[\s*src\s*([*^$]?=)\s*(?:'([^']+)'|"([^"]+)"|([^\]]+))\s*\]/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(selector)) !== null) {
    const op = match[1];
    const value = (match[2] ?? match[3] ?? match[4] ?? '').trim();
    if (value === '') continue;
    if (op === '*=') matchers.push((u) => u.includes(value));
    else if (op === '^=') {
      matchers.push((u) => {
        if (u.startsWith(value)) return true;
        try {
          return new URL(u).pathname.startsWith(value);
        } catch {
          return false;
        }
      });
    } else if (op === '$=') matchers.push((u) => u.endsWith(value));
    else if (op === '=') matchers.push((u) => u === value);
  }
  return matchers.length > 0 ? matchers : [(u) => u.includes(fallback)];
}

function looksLikeHtml(contentType: string, bytes: Buffer | undefined): boolean {
  const ct = contentType.toLowerCase();
  if (ct.includes('text/html') || ct.includes('application/xhtml')) return true;
  if (bytes === undefined || bytes.length === 0) return false;
  const head = bytes.subarray(0, 64).toString('utf8').trimStart().toLowerCase();
  return head.startsWith('<!doctype html') || head.startsWith('<html');
}

function looksLikeSignInUrl(url: string): boolean {
  try {
    const { pathname } = new URL(url);
    return /(?:^|\/)(?:sign-?in|log-?in|auth|oauth|okta)(?:\/|$)/i.test(pathname);
  } catch {
    return false;
  }
}

function householdKey(href: string | null, baseUrl: string, fallbackIndex: number): string {
  let raw = `index:${String(fallbackIndex)}`;
  if (href !== null && href.trim() !== '') {
    try {
      const resolved = new URL(href, baseUrl);
      raw = `${resolved.pathname}${resolved.search}${resolved.hash}`;
    } catch {
      raw = href.trim();
    }
  }
  return createHash('sha256').update(raw).digest('hex');
}

type CapturedImage = { bytes?: Buffer; signOut?: boolean };

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** The bundle manifest: sorted, deterministic, and free of anything but names, files and one count. */
export function manifestText(layoutVersion: string, state: State): string {
  const nameCounts = new Map<string, number>();
  for (const p of state.portraits) nameCounts.set(p.name, (nameCounts.get(p.name) ?? 0) + 1);
  const portraits = [...state.portraits]
    .sort((a, b) => a.name.localeCompare(b.name, 'en') || byText(a.file, b.file))
    .map((p) => ({ name: p.name, file: p.file, duplicateName: (nameCounts.get(p.name) ?? 0) > 1 }));
  const missing = [...state.missing]
    .sort((a, b) => a.name.localeCompare(b.name, 'en') || byText(a.reason, b.reason))
    .map((m) => ({ name: m.name, reason: m.reason }));
  const manifest = {
    format: 'wardboard-photo-bundle',
    version: 1,
    layoutVersion,
    portraits,
    missing,
    skippedHousehold: state.skippedHousehold,
  };
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

function progressLine(done: number, total: number, state: State): string {
  return (
    `Households ${String(done)} of ${String(total)} · portraits ${String(state.portraits.length)} · ` +
    `missing ${String(state.missing.length)} · failed ${String(state.failed)} · ` +
    `household images skipped ${String(state.skippedHousehold)}`
  );
}

type HouseholdResult = { portraits: Portrait[]; missing: Missing[]; skipped: number; failed: number };

/**
 * Collects individual portraits from the signed-in directory into
 * `<stagingDir>/wardboard-collector/bundle/`. The user's session stays inside
 * the browser context: the collector only navigates and fetches through it.
 */
export async function collect(options: CollectOptions): Promise<CollectResult> {
  const { config, log, signal } = options;
  const now = options.now ?? (() => new Date());
  const workDir = workDirOf(options.stagingDir);
  const bundleDir = bundleDirOf(workDir);

  const finish = (result: CollectResult): CollectResult => {
    log(result.message);
    return result;
  };
  const refuse = (message: string): CollectResult => finish({ status: 'refused', exitCode: 2, message });

  if (insideGitRepository(options.stagingDir)) return refuse(MESSAGES.git);

  let state: State | undefined;
  if (options.mode === 'new') {
    if (existsSync(workDir)) {
      const existingState = await readState(workDir);
      if (existingState !== undefined && isStaleState(existingState, now())) return refuse(MESSAGES.old);
      return refuse(MESSAGES.existing);
    }
  } else {
    if (!existsSync(workDir)) return refuse(MESSAGES.noResume);
    state = await readState(workDir);
    if (state === undefined) return refuse(MESSAGES.unreadable);
    if (state.layoutVersion !== config.layoutVersion) return refuse(MESSAGES.otherLayout);
    if (isStaleState(state, now())) return refuse(MESSAGES.old);
  }

  const cancelled = (): CollectResult => finish({ status: 'cancelled', exitCode: 1, message: MESSAGES.cancelled });
  const aborted = (): boolean => signal?.aborted === true;
  if (aborted()) return cancelled();

  /** Rejects with `Cancelled` as soon as the signal aborts; the original promise is still observed. */
  const abortable = <T>(promise: Promise<T>): Promise<T> => {
    promise.catch(() => undefined);
    if (signal === undefined) return promise;
    return new Promise<T>((resolve, reject) => {
      const onAbort = (): void => {
        reject(new Cancelled());
      };
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
      promise.then(
        (value) => {
          signal.removeEventListener('abort', onAbort);
          resolve(value);
        },
        (error: unknown) => {
          signal.removeEventListener('abort', onAbort);
          reject(error instanceof Error ? error : new Error('failed'));
        },
      );
    });
  };
  const checkAbort = (): void => {
    if (aborted()) throw new Cancelled();
  };

  let browser: Browser | undefined;
  try {
    // Ctrl-C is handled by the caller's signal, so the browser is closed here, after state is saved.
    browser = await chromium.launch({ headless: options.browser.headless, handleSIGINT: false });
    checkAbort();
    const context = await browser.newContext();
    const page = await context.newPage();
    page.setDefaultTimeout(config.timeouts.elementMs);
    page.setDefaultNavigationTimeout(config.timeouts.navigationMs);

    await abortable(page.goto(config.startUrl));
    await abortable(options.waitForSignIn(MESSAGES.signIn));

    const { selectors } = config;
    /** Waits for `target` or the signed-out marker; `undefined` when neither appears in time. */
    const waitForPage = async (target: string): Promise<'found' | 'signedOut' | undefined> => {
      try {
        await abortable(page.locator(`${target}, ${selectors.signedOut}`).first().waitFor({ state: 'attached' }));
      } catch (error) {
        if (error instanceof errors.TimeoutError) return undefined;
        throw error;
      }
      return (await page.locator(selectors.signedOut).count()) > 0 ? 'signedOut' : 'found';
    };
    const reSignIn = async (): Promise<void> => {
      await abortable(options.waitForSignIn(MESSAGES.expired));
    };

    const readHouseholdLinks = async (): Promise<{ key: string; index: number; href: string | null }[]> => {
      const links = page.locator(selectors.householdLink);
      const count = await links.count();
      const seen = new Set<string>();
      const items: { key: string; index: number; href: string | null }[] = [];
      const currentUrl = page.url();
      for (let index = 0; index < count; index += 1) {
        const href = await links.nth(index).getAttribute('href');
        const key = householdKey(href, currentUrl, index);
        if (seen.has(key)) continue;
        seen.add(key);
        items.push({ key, index, href });
      }
      return items;
    };

    // The household list must be present after sign-in; otherwise this is not a layout we know.
    let listState = await waitForPage(selectors.householdList);
    while (listState === 'signedOut') {
      await reSignIn();
      listState = await waitForPage(selectors.householdList);
    }
    if (listState === undefined) throw new LayoutMismatch('listTimeout');
    const listUrl = page.url();
    const initialHouseholds = await readHouseholdLinks();
    const total = initialHouseholds.length;
    if (total === 0) throw new LayoutMismatch('noHouseholdLinks');

    if (state === undefined) {
      await createWorkDir(workDir);
      state = {
        layoutVersion: config.layoutVersion,
        startedAt: now().toISOString(),
        completedHouseholds: [],
        completedHouseholdKeys: [],
        portraits: [],
        missing: [],
        skippedHousehold: 0,
        failed: 0,
        createdFiles: [],
      };
      await writeState(workDir, state);
    } else {
      await ensureBundleDir(workDir);
    }
    const current: State = state;

    const householdImageMatchers = extractSrcMatchers(selectors.householdImage, '/photos/households/');
    const memberPortraitMatchers = extractSrcMatchers(selectors.memberPortrait, '/photos/members/');
    const isHouseholdImageUrl = (url: string): boolean => householdImageMatchers.some((fn) => fn(url));
    const isMemberPortraitUrl = (url: string): boolean => memberPortraitMatchers.some((fn) => fn(url));

    // Household photos are never downloaded. Member portraits load in the page,
    // so the directory's own session is what requests them, and their bytes are
    // kept for the active household only. Non-loopback cleartext `http:` member
    // portrait requests are aborted. Every other image loads normally.
    const memberImages = new Map<string, Promise<CapturedImage>>();
    await context.route('**/*', (route) => {
      const request = route.request();
      if (request.resourceType() !== 'image') {
        route.continue().catch(() => undefined);
        return;
      }
      const url = request.url();
      if (isHouseholdImageUrl(url)) {
        route.abort().catch(() => undefined);
        return;
      }
      let parsed: URL | undefined;
      try {
        parsed = new URL(url);
      } catch {
        parsed = undefined;
      }
      if (parsed !== undefined && parsed.protocol === 'http:' && !isAllowedUrl(parsed)) {
        route.abort().catch(() => undefined);
        return;
      }
      if (!isMemberPortraitUrl(url)) {
        route.continue().catch(() => undefined);
        return;
      }
      if (parsed === undefined || !isAllowedUrl(parsed)) {
        route.abort().catch(() => undefined);
        return;
      }
      const pending = (async (): Promise<CapturedImage> => {
        try {
          let currentReq = request;
          let response = await currentReq.response();
          let redirectedToSignIn = false;
          for (let hops = 0; hops < MAX_REDIRECTS && response !== null; hops += 1) {
            const status = response.status();
            if (status >= 300 && status < 400) {
              const loc = response.headers().location ?? '';
              if (loc !== '') {
                try {
                  if (looksLikeSignInUrl(new URL(loc, response.url()).href)) redirectedToSignIn = true;
                } catch {
                  // Ignore malformed redirect target.
                }
              }
              const nextReq = currentReq.redirectedTo();
              if (nextReq === null) return redirectedToSignIn ? { signOut: true } : {};
              currentReq = nextReq;
              response = await currentReq.response();
              continue;
            }
            break;
          }
          if (response === null) return redirectedToSignIn ? { signOut: true } : {};
          const status = response.status();
          const contentType = response.headers()['content-type'] ?? '';
          if (status === 401 || status === 403 || redirectedToSignIn || looksLikeSignInUrl(response.url())) {
            return { signOut: true };
          }
          if (!response.ok()) return {};
          const bytes = Buffer.from(await response.body());
          if (looksLikeHtml(contentType, bytes)) return { signOut: true };
          return { bytes };
        } catch {
          return {};
        }
      })();
      memberImages.set(parsed.href, pending);
      route.continue().catch(() => undefined);
    });

    const savePortrait = async (bytes: Buffer, extension: 'jpg' | 'png'): Promise<string> => {
      const file = `${createHash('sha256').update(bytes).digest('hex')}.${extension}`;
      const relative = `bundle/${file}`;
      if (!current.createdFiles.includes(relative)) {
        // Record before writing, so cleanup can always find what was written.
        current.createdFiles.push(relative);
        await writeState(workDir, current);
      }
      await writePortraitFile(bundleDir, file, bytes);
      return file;
    };

    const requestPortraitOnce = async (url: string): Promise<CapturedImage> => {
      let currentUrl = url;
      for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
        checkAbort();
        let parsed: URL;
        try {
          parsed = new URL(currentUrl);
        } catch {
          return {};
        }
        if (!isAllowedUrl(parsed)) return {};
        const response = await abortable(
          context.request.get(parsed.href, {
            timeout: config.timeouts.navigationMs,
            failOnStatusCode: false,
            maxRedirects: 0,
          }),
        );
        try {
          const status = response.status();
          const contentType = response.headers()['content-type'] ?? '';
          if (status >= 300 && status < 400) {
            const location = response.headers().location;
            if (location === undefined || location.trim() === '') return {};
            let nextUrl: URL;
            try {
              nextUrl = new URL(location, parsed.href);
            } catch {
              return {};
            }
            if (looksLikeSignInUrl(nextUrl.href)) return { signOut: true };
            if (!isAllowedUrl(nextUrl)) return {};
            currentUrl = nextUrl.href;
            continue;
          }
          if (status === 401 || status === 403) return { signOut: true };
          if (!response.ok()) return {};
          const bytes = Buffer.from(await response.body());
          if (looksLikeHtml(contentType, bytes)) return { signOut: true };
          return { bytes };
        } finally {
          await response.dispose().catch(() => undefined);
        }
      }
      return {};
    };

    const fetchPortrait = async (
      page: Page,
      url: string,
    ): Promise<{ bytes: Buffer; extension: 'jpg' | 'png' } | undefined> => {
      let parsed: URL;
      try {
        parsed = new URL(url);
      } catch {
        return undefined;
      }
      if (!isAllowedUrl(parsed)) return undefined;

      let promptedSignIn = false;
      const handleSignOut = async (): Promise<boolean> => {
        if (promptedSignIn) return false;
        promptedSignIn = true;
        await reSignIn();
        return true;
      };

      let firstPrompted = false;
      const loaded = memberImages.get(parsed.href);
      // The page's image request is the first attempt. Further attempts use the
      // context only when that response was missing or not a portrait.
      if (loaded !== undefined) {
        const first = await loaded;
        if (first.signOut) {
          firstPrompted = await handleSignOut();
        } else if (first.bytes !== undefined) {
          const accepted = await acceptPortrait(page, first.bytes);
          if (accepted !== undefined) return accepted;
        }
      }

      let extra = Math.max(
        loaded === undefined ? config.retries.image + 1 : config.retries.image,
        firstPrompted ? 1 : 0,
      );
      for (let attempt = 0; attempt < extra; attempt += 1) {
        checkAbort();
        try {
          const fetched = await requestPortraitOnce(parsed.href);
          if (fetched.signOut) {
            const prompted = await handleSignOut();
            if (prompted && attempt === extra - 1) extra += 1;
            continue;
          }
          if (fetched.bytes !== undefined) {
            const accepted = await acceptPortrait(page, fetched.bytes);
            if (accepted !== undefined) return accepted;
          }
        } catch (error) {
          if (error instanceof Cancelled) throw error;
        }
      }
      return undefined;
    };

    const collectMembers = async (page: Page): Promise<HouseholdResult> => {
      const result: HouseholdResult = { portraits: [], missing: [], skipped: 0, failed: 0 };
      result.skipped = await page.locator(selectors.householdImage).count();
      const entries = page.locator(selectors.memberEntry);
      const count = await entries.count();
      if (count === 0) throw new LayoutMismatch('noMembers');
      for (let index = 0; index < count; index += 1) {
        checkAbort();
        const entry = entries.nth(index);
        const nameElement = entry.locator(selectors.memberName).first();
        if ((await nameElement.count()) === 0) throw new LayoutMismatch('missingMemberName');
        const name = ((await nameElement.textContent()) ?? '').replace(/\s+/g, ' ').trim();
        if (name === '') throw new LayoutMismatch('missingMemberName');

        // A household image is never a portrait, even if a portrait selector also matches it.
        const portrait = entry.locator(selectors.memberPortrait).first();
        const isPortrait =
          (await portrait.count()) > 0 &&
          !(await portrait.evaluate(
            (element, householdImage) => element.matches(householdImage),
            selectors.householdImage,
          ));
        if (!isPortrait) {
          result.missing.push({ name, reason: 'none' });
          continue;
        }
        const src = await portrait.getAttribute('src');
        let url: URL | undefined;
        try {
          url = src === null || src.trim() === '' ? undefined : new URL(src, page.url());
        } catch {
          url = undefined;
        }
        const fetched = url !== undefined && isAllowedUrl(url) ? await fetchPortrait(page, url.href) : undefined;
        if (fetched === undefined) {
          log(MESSAGES.imageFailed);
          result.failed += 1;
          result.missing.push({ name, reason: 'failed' });
          continue;
        }
        result.portraits.push({ name, file: await savePortrait(fetched.bytes, fetched.extension) });
      }
      return result;
    };

    const waitDomCondition = async (
      run: (timeout: number) => Promise<{ jsonValue: () => Promise<unknown>; dispose: () => Promise<void> }>,
    ): Promise<'found' | 'signedOut' | undefined> => {
      const deadline = Date.now() + config.timeouts.elementMs;
      for (;;) {
        checkAbort();
        const remaining = deadline - Date.now();
        if (remaining <= 0) return undefined;
        try {
          const handle = await abortable(run(remaining));
          const value = (await handle.jsonValue()) as 'found' | 'signedOut' | false;
          await handle.dispose().catch(() => undefined);
          if (value === 'signedOut' || value === 'found') return value;
        } catch (error) {
          if (error instanceof Cancelled) throw error;
          if (error instanceof errors.TimeoutError) return undefined;
          if (error instanceof Error && /Execution context was destroyed|Cannot find context/i.test(error.message)) {
            continue;
          }
          throw error;
        }
      }
    };

    const waitForHouseholdTransition = async (
      expectedUrl: URL | undefined,
      prevUrl: string,
      prevTimeOrigin: number,
      prevHeading: string | null,
      prevMembersSig: string,
    ): Promise<'found' | 'signedOut' | 'householdTimeout' | 'noMembers'> => {
      if (expectedUrl !== undefined && expectedUrl.href !== prevUrl) {
        const targetPath = expectedUrl.pathname.replace(/\/$/, '');
        const targetHash = expectedUrl.hash;
        const urlMatches = (url: URL): boolean => {
          const p = url.pathname.replace(/\/$/, '');
          return (p === targetPath || p.startsWith(`${targetPath}/`)) && (targetHash === '' || url.hash === targetHash);
        };
        const urlWait = page.waitForURL(urlMatches, { timeout: config.timeouts.navigationMs });
        const outWait = page
          .locator(selectors.signedOut)
          .first()
          .waitFor({ state: 'attached', timeout: config.timeouts.navigationMs });
        urlWait.catch(() => undefined);
        outWait.catch(() => undefined);
        try {
          await abortable(Promise.race([urlWait, outWait]));
        } catch (error) {
          if (error instanceof errors.TimeoutError) return 'householdTimeout';
          throw error;
        }
        if ((await page.locator(selectors.signedOut).count()) > 0) return 'signedOut';
      }

      const headingState = await waitDomCondition((timeout) =>
        page.waitForFunction(
          ({ signedOutSel, headingSel, memberEntrySel, memberNameSel, prevOrigin, prevText, prevSig }) => {
            if (document.querySelector(signedOutSel) !== null) return 'signedOut';
            const heading = document.querySelector(headingSel);
            if (heading === null) return false;
            if (performance.timeOrigin !== prevOrigin) return 'found';
            const text = heading.textContent.replace(/\s+/g, ' ').trim();
            if (prevText === null || text !== prevText) return 'found';
            const entries = Array.from(document.querySelectorAll(memberEntrySel));
            if (entries.length > 0) {
              const sig = entries
                .map((entry) => {
                  const nameEl = entry.querySelector(memberNameSel);
                  const href = nameEl?.getAttribute('href') ?? '';
                  const label = (nameEl?.textContent ?? '').replace(/\s+/g, ' ').trim();
                  return `${href}\0${label}`;
                })
                .join('\n');
              if (sig !== prevSig) return 'found';
            }
            return false;
          },
          {
            signedOutSel: selectors.signedOut,
            headingSel: selectors.householdName,
            memberEntrySel: selectors.memberEntry,
            memberNameSel: selectors.memberName,
            prevOrigin: prevTimeOrigin,
            prevText: prevHeading,
            prevSig: prevMembersSig,
          },
          { timeout },
        ),
      );
      if (headingState === 'signedOut') return 'signedOut';
      if (headingState === undefined) return 'householdTimeout';

      const membersState = await waitDomCondition((timeout) =>
        page.waitForFunction(
          ({ signedOutSel, memberEntrySel, memberNameSel, prevOrigin, prevSig }) => {
            if (document.querySelector(signedOutSel) !== null) return 'signedOut';
            const entries = Array.from(document.querySelectorAll(memberEntrySel));
            if (entries.length === 0) return false;
            if (performance.timeOrigin !== prevOrigin || prevSig === '') return 'found';
            const sig = entries
              .map((entry) => {
                const nameEl = entry.querySelector(memberNameSel);
                const href = nameEl?.getAttribute('href') ?? '';
                const label = (nameEl?.textContent ?? '').replace(/\s+/g, ' ').trim();
                return `${href}\0${label}`;
              })
              .join('\n');
            return sig !== prevSig ? 'found' : false;
          },
          {
            signedOutSel: selectors.signedOut,
            memberEntrySel: selectors.memberEntry,
            memberNameSel: selectors.memberName,
            prevOrigin: prevTimeOrigin,
            prevSig: prevMembersSig,
          },
          { timeout },
        ),
      );
      if (membersState === 'signedOut') return 'signedOut';
      if (membersState === undefined) return 'noMembers';
      return 'found';
    };

    /** Opens the household identified by `targetKey` and collects it, starting over after a re-sign-in. */
    const collectHousehold = async (targetKey: string): Promise<HouseholdResult> => {
      for (;;) {
        checkAbort();
        if ((await page.locator(selectors.householdList).count()) === 0) {
          await abortable(page.goto(listUrl));
          const list = await waitForPage(selectors.householdList);
          if (list === 'signedOut') {
            await reSignIn();
            continue;
          }
          if (list === undefined) throw new LayoutMismatch('listTimeout');
        }
        const linkItems = await readHouseholdLinks();
        const match = linkItems.find((item) => item.key === targetKey);
        if (match === undefined) throw new LayoutMismatch('noHouseholdLinks');

        const prevUrl = page.url();
        let expectedUrl: URL | undefined;
        if (match.href !== null && match.href.trim() !== '') {
          try {
            expectedUrl = new URL(match.href, prevUrl);
          } catch {
            expectedUrl = undefined;
          }
        }
        const { prevTimeOrigin, prevHeading, prevMembersSig } = await page.evaluate(
          ({ headingSel, memberEntrySel, memberNameSel }) => {
            const heading = document.querySelector(headingSel);
            const headingText = heading === null ? null : heading.textContent.replace(/\s+/g, ' ').trim();
            const entries = Array.from(document.querySelectorAll(memberEntrySel));
            const sig = entries
              .map((entry) => {
                const nameEl = entry.querySelector(memberNameSel);
                const href = nameEl?.getAttribute('href') ?? '';
                const label = (nameEl?.textContent ?? '').replace(/\s+/g, ' ').trim();
                return `${href}\0${label}`;
              })
              .join('\n');
            return { prevTimeOrigin: performance.timeOrigin, prevHeading: headingText, prevMembersSig: sig };
          },
          {
            headingSel: selectors.householdName,
            memberEntrySel: selectors.memberEntry,
            memberNameSel: selectors.memberName,
          },
        );

        memberImages.clear();
        await abortable(page.locator(selectors.householdLink).nth(match.index).click());
        const transition = await waitForHouseholdTransition(
          expectedUrl,
          prevUrl,
          prevTimeOrigin,
          prevHeading,
          prevMembersSig,
        );
        if (transition === 'signedOut') {
          await reSignIn();
          continue;
        }
        if (transition === 'householdTimeout') throw new LayoutMismatch('householdTimeout');
        if (transition === 'noMembers') throw new LayoutMismatch('noMembers');
        try {
          return await collectMembers(page);
        } finally {
          memberImages.clear();
        }
      }
    };

    if (current.completedHouseholdKeys === undefined) {
      const migrated = new Set<string>();
      for (const completedIndex of current.completedHouseholds) {
        const entry = initialHouseholds[completedIndex];
        if (entry !== undefined) migrated.add(entry.key);
      }
      current.completedHouseholdKeys = [...migrated].sort(byText);
    }

    for (let index = 0; index < initialHouseholds.length; index += 1) {
      const target = initialHouseholds[index];
      if (target === undefined) continue;
      if (current.completedHouseholdKeys.includes(target.key)) continue;
      checkAbort();
      const result = await collectHousehold(target.key);
      current.portraits.push(...result.portraits);
      current.missing.push(...result.missing);
      current.skippedHousehold += result.skipped;
      current.failed += result.failed;
      if (!current.completedHouseholdKeys.includes(target.key)) {
        current.completedHouseholdKeys = [...current.completedHouseholdKeys, target.key].sort(byText);
      }
      if (!current.completedHouseholds.includes(index)) {
        current.completedHouseholds = [...current.completedHouseholds, index].sort((a, b) => a - b);
      }
      await writeState(workDir, current);
      log(progressLine(current.completedHouseholdKeys.length, total, current));
    }

    await writeManifestText(workDir, manifestText(config.layoutVersion, current));
    return finish({
      status: 'done',
      exitCode: 0,
      message:
        `Done. ${String(current.portraits.length)} portraits, ${String(current.missing.length)} missing, ` +
        `${String(current.failed)} failed, ${String(current.skippedHousehold)} household images skipped. ` +
        `Bundle: ${bundleDir}`,
    });
  } catch (error) {
    if (state !== undefined && existsSync(workDir)) await writeState(workDir, state).catch(() => undefined);
    if (error instanceof Cancelled || aborted()) return cancelled();
    if (error instanceof LayoutMismatch) {
      log(error.causeMessage);
      return finish({ status: 'unsupported_layout', exitCode: 1, message: unsupportedLayout(config.layoutVersion) });
    }
    // Playwright messages can carry URLs or page text: report fixed lines only.
    log(MESSAGES.pageFailed);
    return finish({ status: 'failed', exitCode: 1, message: MESSAGES.collectionFailed });
  } finally {
    await browser?.close().catch(() => undefined);
  }
}
