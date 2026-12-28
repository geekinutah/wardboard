import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { jpeg, png } from './images.ts';

/**
 * A fictional church directory served on an ephemeral 127.0.0.1 port. Every
 * name, image and value here is invented. Each page also carries canary
 * personal data and a canary session cookie that the collector must never let
 * out of the browser.
 */

export const SESSION_COOKIE = 'wb_session';
export const SESSION_VALUE = 'CANARY-SESSION-7f3a91';

/** Every string that must never appear in staging, logs or the manifest. */
export const CANARIES = [
  SESSION_VALUE,
  SESSION_COOKIE,
  'CANARY-ADDR-1 Fictional Lane',
  'CANARY-PHONE-555-0100',
  'canary-email@example.invalid',
  'CANARY-DOB-2001-01-01',
  'CANARY-MRN-0001',
  'CANARY-MRN-0002',
  'CANARY-TOKEN-x9',
  'CANARY-SRC',
  'CANARY-',
  'canary-email@',
] as const;

export type Member = { name: string; photo?: string; photoUrl?: string; placeholder?: 'svg' | 'initials' };
export type Household = { id?: string; name: string; image?: string; members: Member[] };

export const HOUSEHOLDS: readonly Household[] = [
  {
    name: 'Fictional Household Alpha',
    members: [
      { name: 'Ada Fictional', photo: 'ada.png' },
      { name: 'Dee Imaginary', photo: 'dee.jpg' },
    ],
  },
  {
    name: 'Fictional Household Beta',
    image: 'household-beta.png',
    members: [{ name: 'Eli Madeup', photo: 'eli.png' }],
  },
  {
    name: 'Fictional Household Gamma',
    members: [
      { name: 'Ben Example' },
      { name: 'Fay Failing', photo: 'fay.png' },
      { name: 'Gus Flaky', photo: 'gus.jpg' },
    ],
  },
  {
    name: 'Fictional Household Delta',
    members: [
      { name: 'Cal Sample', photo: 'cal-delta.png' },
      { name: 'Hal Twin', photo: 'hal.png' },
    ],
  },
  {
    name: 'Fictional Household Epsilon',
    image: 'household-epsilon.png',
    members: [
      { name: 'Cal Sample', photo: 'cal-epsilon.png' },
      { name: 'Ivy Twin', photo: 'ivy.png' },
    ],
  },
];

const twin = png(7);

/** Bytes for every image path. `fay.png` always fails; `gus.jpg` fails once. */
export const IMAGES: Readonly<Record<string, Buffer>> = {
  'ada.png': png(1),
  'dee.jpg': jpeg(2),
  'eli.png': png(3),
  'fay.png': png(4),
  'gus.jpg': jpeg(5),
  'cal-delta.png': png(6),
  'cal-epsilon.png': png(8),
  'hal.png': twin,
  'ivy.png': twin,
  'household-beta.png': png(101),
  'household-epsilon.png': png(102),
};

export const ALWAYS_FAILING = 'fay.png';
export const FAILS_ONCE = 'gus.jpg';

/** Every fixture name a collector could leak into its logs. */
export const FIXTURE_NAMES: readonly string[] = [
  ...HOUSEHOLDS.map((h) => h.name),
  ...HOUSEHOLDS.flatMap((h) => h.members.map((m) => m.name)),
];

export const HOUSEHOLD_IMAGE_COUNT = HOUSEHOLDS.filter((h) => h.image !== undefined).length;

export type RecordedRequest = { path: string; session: boolean; status: number };

export type DirectoryServer = {
  origin: string;
  startUrl: string;
  /** Every request the server received, in order. */
  requests: RecordedRequest[];
  /** Number of requests for `/photos/<file>`. */
  photoRequests: (file: string) => number;
  /** The next page load shows the signed-out element (once). */
  expireNextPage: () => void;
  /** Replaces the active household order served on `/households` (for `--resume` reorder tests). */
  setHouseholds: (next: readonly Household[]) => void;
  close: () => Promise<void>;
};

const CANARY_BLOCK = `
  <aside class="contact">
    <p class="address">CANARY-ADDR-1 Fictional Lane</p>
    <p class="phone">CANARY-PHONE-555-0100</p>
    <a class="email" href="mailto:canary-email@example.invalid">canary-email@example.invalid</a>
    <p class="birth">CANARY-DOB-2001-01-01</p>
    <a class="record" href="/member/CANARY-MRN-0001">Record</a>
    <input type="hidden" name="token" value="CANARY-TOKEN-x9">
  </aside>`;

function page(body: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><title>Fictional directory</title></head><body>${body}${CANARY_BLOCK}</body></html>`;
}

function householdId(h: Household, index: number): string {
  return h.id ?? String(index);
}

function householdList(households: readonly Household[], layout: 'v1' | 'v2' = 'v1'): string {
  if (layout === 'v2') {
    const items = households
      .map((h, index) => {
        const id = householdId(h, index);
        return `<div><a href="/9/households/${id}">${h.name}</a> <a href="/9/households/${id}/move">Move</a> <span>CANARY-PHONE-555-0100</span></div>`;
      })
      .join('\n');
    return page(`<h1>Directory</h1><nav>${items}</nav>`);
  }
  const items = households
    .map(
      (h, index) =>
        `<li class="household-row" data-record="CANARY-MRN-0002"><a class="household-link" href="/households/${householdId(h, index)}">${h.name}</a> <span>CANARY-PHONE-555-0100</span></li>`,
    )
    .join('\n');
  return page(`<h1>Directory</h1><ul class="household-list">${items}</ul>`);
}

function householdPage(household: Household, layout: 'v1' | 'v2' = 'v1'): string {
  if (layout === 'v2') {
    const image =
      household.image === undefined
        ? ''
        : `<header><img src="/api/v1/photos/households/${household.image}?ref=CANARY-SRC-H" alt=""></header>`;
    const members = household.members
      .map((m, idx) => {
        const avatar =
          m.photoUrl !== undefined
            ? `<div><img src="${m.photoUrl}" alt=""></div>`
            : m.photo !== undefined
              ? `<div><img src="/api/v1/photos/members/${m.photo}?ref=CANARY-SRC-M" alt=""></div>`
              : m.placeholder === 'svg'
                ? '<div><svg aria-hidden="true"><circle cx="10" cy="10" r="10"/></svg></div>'
                : '<div><span>??</span></div>';
        const spaced = m.name.replace(' ', ' \n   ');
        return `<div>
          ${avatar}
          <div><a href="/9/members/${String(idx + 1)}"><span><span>  ${spaced} </span></span></a></div>
          <span class="birth">CANARY-DOB-2001-01-01</span>
        </div>`;
      })
      .join('\n');
    return page(`<h1>${household.name}</h1>${image}<section>${members}</section>`);
  }
  const image =
    household.image === undefined
      ? ''
      : `<img class="household-photo" alt="" src="/photos/households/${household.image}?ref=CANARY-SRC-H">`;
  const members = household.members
    .map((m) => {
      const src =
        m.photoUrl !== undefined
          ? m.photoUrl
          : m.photo !== undefined
            ? `/photos/members/${m.photo}?ref=CANARY-SRC-M`
            : undefined;
      const portrait = src === undefined ? '' : `<img class="member-portrait" alt="" src="${src}">`;
      // Odd whitespace in the name proves it is trimmed and collapsed.
      const spaced = m.name.replace(' ', ' \n   ');
      return `<li class="member" data-record="CANARY-MRN-0002">${portrait}<span class="member-name">  ${spaced} </span>
        <a href="/member/CANARY-MRN-0001">Profile</a> <span class="birth">CANARY-DOB-2001-01-01</span>
        <span class="email">canary-email@example.invalid</span></li>`;
    })
    .join('\n');
  return page(`<h2 class="household-name">${household.name}</h2>${image}<ul class="members">${members}</ul>`);
}

function spaShell(households: readonly Household[], delayMs: number): string {
  const data = households.map((h, index) => ({
    id: householdId(h, index),
    name: h.name,
    image: h.image ?? null,
    members: h.members.map((m, idx) => ({
      id: `${householdId(h, index)}-${String(idx + 1)}`,
      name: m.name,
      photo: m.photo ?? null,
    })),
  }));
  const links = data
    .map(
      (h) =>
        `<div><a href="/9/households/${h.id}" data-hid="${h.id}">${h.name}</a> <a href="/9/households/${h.id}/move">Move</a></div>`,
    )
    .join('\n');
  // The list page already renders an <h1> before any household is clicked, and
  // household details populate asynchronously after history.pushState.
  return page(`
    <aside><nav>${links}</nav></aside>
    <main id="detail"><h1>Directory</h1></main>
    <script>
      const DATA = ${JSON.stringify(data)};
      const DELAY = ${String(delayMs)};
      const detail = document.getElementById('detail');
      function renderHousehold(id) {
        const h = DATA.find((item) => item.id === id);
        if (!h) return;
        setTimeout(() => {
          const img = h.image ? '<header><img src="/api/v1/photos/households/' + h.image + '" alt=""></header>' : '';
          const members = h.members.map((m) => {
            const avatar = m.photo
              ? '<div><img src="/api/v1/photos/members/' + m.photo + '" alt=""></div>'
              : '<div><svg aria-hidden="true"></svg></div>';
            return '<div>' + avatar + '<div><a href="/9/members/' + m.id + '"><span><span>' + m.name + '</span></span></a></div></div>';
          }).join('');
          detail.innerHTML = '<h1>' + h.name + '</h1>' + img + '<section>' + members + '</section>';
        }, DELAY);
      }
      document.querySelectorAll('a[data-hid]').forEach((a) => {
        a.addEventListener('click', (e) => {
          e.preventDefault();
          const id = a.getAttribute('data-hid');
          history.pushState({}, '', a.getAttribute('href'));
          renderHousehold(id);
        });
      });
    </script>
  `);
}

const SIGNED_OUT = page('<div class="signed-out">Your session has ended. Sign in again.</div>');
const SIGNED_OUT_V2 = page('<form action="/signin"><input name="user"><p>Sign in again.</p></form>');

/** A response the server sends for `/photos/<file>` in place of a fixture image. */
export type PhotoResponse = { status?: number; type: string; body: Buffer | string; location?: string };

export type DirectoryServerOptions = {
  /** Households to serve instead of `HOUSEHOLDS`. */
  households?: readonly Household[];
  /** Extra `/photos/<file>` responses, served with status 200 (or custom status/location), or dynamic per-attempt handler. */
  photos?: Readonly<Record<string, PhotoResponse | ((attempt: number) => PhotoResponse)>>;
  /** Layout shape: default `v1` (`directory-v1`), or `v2` (`directory-v2`). */
  layout?: 'v1' | 'v2';
  /** Render a single-page app (`v2` shape) where list already has `<h1>` and details load asynchronously. */
  spa?: { delayMs: number };
  /** Custom HTML for the `/households` list page (e.g. testing zero links). */
  listHtml?: string;
};

export async function startDirectoryServer(options: DirectoryServerOptions = {}): Promise<DirectoryServer> {
  let households = options.households ?? HOUSEHOLDS;
  const extraPhotos = options.photos ?? {};
  const layout = options.layout ?? 'v1';
  const requests: RecordedRequest[] = [];
  const photoCounts = new Map<string, number>();
  let expireNext = false;

  function send(
    res: ServerResponse,
    req: IncomingMessage,
    status: number,
    type: string,
    body: string | Buffer,
    extraHeaders: Record<string, string> = {},
  ): void {
    const path = req.url ?? '';
    requests.push({ path, session: hasSession(req), status });
    res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', ...extraHeaders });
    res.end(body);
  }

  function hasSession(req: IncomingMessage): boolean {
    const cookie = req.headers.cookie ?? '';
    return cookie.split(';').some((part) => part.trim() === `${SESSION_COOKIE}=${SESSION_VALUE}`);
  }

  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (url.pathname === '/signin' && url.searchParams.get('ok') === '1') {
      requests.push({ path: req.url ?? '', session: hasSession(req), status: 302 });
      res.writeHead(302, {
        'set-cookie': `${SESSION_COOKIE}=${SESSION_VALUE}; HttpOnly; Path=/; SameSite=Lax`,
        location: '/households',
      });
      res.end();
      return;
    }
    if (url.pathname === '/signin') {
      send(res, req, 200, 'text/html', layout === 'v2' ? SIGNED_OUT_V2 : SIGNED_OUT);
      return;
    }
    if (!hasSession(req)) {
      send(res, req, 403, 'text/plain', 'Forbidden');
      return;
    }
    const photo = /^(?:\/api\/v1)?\/photos\/(?:members|households)\/([a-z0-9-]+\.(?:png|jpg|webp))$/.exec(url.pathname);
    if (photo !== null) {
      const file = photo[1] ?? '';
      const count = (photoCounts.get(file) ?? 0) + 1;
      photoCounts.set(file, count);
      const bytes = IMAGES[file];
      const extraEntry = extraPhotos[file];
      const extra = typeof extraEntry === 'function' ? extraEntry(count) : extraEntry;
      if (extra !== undefined) {
        const headers: Record<string, string> = extra.location !== undefined ? { location: extra.location } : {};
        send(res, req, extra.status ?? 200, extra.type, extra.body, headers);
      } else if (bytes === undefined) {
        send(res, req, 404, 'text/plain', 'Not found');
      } else if (file === ALWAYS_FAILING || (file === FAILS_ONCE && count === 1)) {
        send(res, req, 500, 'text/plain', 'CANARY-ERROR-BODY server failure');
      } else {
        send(res, req, 200, file.endsWith('.png') ? 'image/png' : 'image/jpeg', bytes);
      }
      return;
    }
    const isPage =
      url.pathname === '/households' ||
      /^\/households\/[^/]+$/.test(url.pathname) ||
      /^\/9\/households\/[^/]+$/.test(url.pathname);
    if (isPage && expireNext) {
      expireNext = false;
      send(res, req, 200, 'text/html', layout === 'v2' ? SIGNED_OUT_V2 : SIGNED_OUT);
      return;
    }
    if (url.pathname === '/households') {
      if (options.listHtml !== undefined) {
        send(res, req, 200, 'text/html', page(options.listHtml));
      } else if (options.spa !== undefined) {
        send(res, req, 200, 'text/html', spaShell(households, options.spa.delayMs));
      } else {
        send(res, req, 200, 'text/html', householdList(households, layout));
      }
      return;
    }
    const match = /^(?:\/9)?\/households\/([^/]+)$/.exec(url.pathname);
    const household =
      match === null
        ? undefined
        : households.find((h, idx) => householdId(h, idx) === match[1]);
    if (household !== undefined) {
      send(res, req, 200, 'text/html', householdPage(household, layout));
      return;
    }
    send(res, req, 404, 'text/plain', 'Not found');
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const origin = `http://127.0.0.1:${String(port)}`;
  return {
    origin,
    startUrl: `${origin}/signin?ok=1`,
    requests,
    photoRequests: (file) => photoCounts.get(file) ?? 0,
    expireNextPage: () => {
      expireNext = true;
    },
    setHouseholds: (next) => {
      households = next;
    },
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.closeAllConnections();
        server.close((error) => {
          if (error === undefined) resolve();
          else reject(error);
        });
      }),
  };
}
