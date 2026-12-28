import { randomUUID } from 'node:crypto';
import { mkdir, readFile, realpath, stat } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import path from 'node:path';
import { setAuthenticatedUser, createAccess, type Access } from './access/index.ts';
import {
  createOidcClient,
  createOidcTransactionStore,
  handleAuthRequest,
  isAuthRoute,
  type AuthRouteContext,
} from './auth/index.ts';
import { cleanupStaleTempFiles, handleBackupRequest, MAX_BACKUP_BYTES } from './backup/index.ts';
import type { AuthMode, Config } from './config.ts';
import { databasePath, migrate, openDatabase } from './db/index.ts';
import {
  authenticate,
  createSessionStore,
  sessionCookieIdentityProvider,
  tailscaleIdentityProvider,
  type IdentityProvider,
} from './identity/index.ts';
import { handleImportRequest } from './import/index.ts';
import { createPhotoCollection, handlePhotoCollectionRequest, type PhotoCollector } from './photo-collection/index.ts';
import { createPhotoStore, handlePhotoRequest, type PhotoStore } from './photos/index.ts';
import { openStore } from './store/index.ts';
import { createOperationChannel, type OperationChannel } from './ws/channel.ts';

export type StartServerOptions = {
  identityProvider?: IdentityProvider;
  clock?: () => Date;
  ids?: () => string;
  maxBackupBytes?: number;
  log?: (line: string) => void;
  photoCollector?: PhotoCollector;
  wsHeartbeatIntervalMs?: number;
  wsMaxBufferedBytes?: number;
};

function parseIpv6(host: string): number[] | null {
  const parts = host.split('::');
  if (parts.length > 2) return null;

  if (parts.length === 2) {
    const leftPart = parts[0];
    const rightPart = parts[1];
    const left = leftPart !== undefined && leftPart.length > 0 ? leftPart.split(':') : [];
    const right = rightPart !== undefined && rightPart.length > 0 ? rightPart.split(':') : [];
    if (left.some((w) => !/^[0-9a-fA-F]{1,4}$/.test(w))) return null;
    if (right.some((w) => !/^[0-9a-fA-F]{1,4}$/.test(w))) return null;
    const zeros = 8 - (left.length + right.length);
    if (zeros < 1) return null;
    const zeroWords: number[] = new Array<number>(zeros).fill(0);
    const leftWords = left.map((hex) => parseInt(hex, 16));
    const rightWords = right.map((hex) => parseInt(hex, 16));
    return [...leftWords, ...zeroWords, ...rightWords];
  }

  const words = host.split(':');
  if (words.length !== 8) return null;
  if (words.some((w) => !/^[0-9a-fA-F]{1,4}$/.test(w))) return null;
  return words.map((hex) => parseInt(hex, 16));
}

export function isLoopbackHost(host: string): boolean {
  let h = host.toLowerCase();
  if (h.startsWith('[') && h.endsWith(']')) {
    h = h.slice(1, -1);
  }
  if (h === 'localhost') return true;

  // IPv4 in 127.0.0.0/8
  const ipv4Match =
    /^127\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/.test(
      h,
    );
  if (ipv4Match) return true;

  if (h.includes(':')) {
    const words = parseIpv6(h);
    if (words !== null) {
      return words.slice(0, 7).every((w) => w === 0) && words[7] === 1;
    }
  }

  return false;
}

const CSP_HEADER =
  "default-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'";

const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'content-security-policy': CSP_HEADER,
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
};

/** A complete HTTP/1.1 response for a raw (upgrade) socket that then closes. */
function rawJsonResponse(statusLine: string, body: string, noStore: boolean): string {
  return (
    `HTTP/1.1 ${statusLine}\r\n` +
    'Content-Type: application/json\r\n' +
    'X-Content-Type-Options: nosniff\r\n' +
    'X-Frame-Options: DENY\r\n' +
    'Referrer-Policy: no-referrer\r\n' +
    `Content-Security-Policy: ${CSP_HEADER}\r\n` +
    (noStore ? 'Cache-Control: no-store\r\n' : '') +
    'Connection: close\r\n' +
    `Content-Length: ${String(Buffer.byteLength(body))}\r\n\r\n` +
    body
  );
}

export type RunningServer = {
  url: string;
  port: number;
  hasActiveAdmin: boolean;
  close(): Promise<void>;
};

const JSON_HEADERS: Readonly<Record<string, string>> = {
  'content-type': 'application/json',
  'cache-control': 'no-store',
};

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.json': 'application/json',
};

const closers = new WeakMap<Server, Promise<void>>();

type OpenResult = 'missing' | 'not-file' | 'escape' | { filePath: string };

function contentTypeFor(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return CONTENT_TYPES[ext] ?? 'application/octet-stream';
}

function isContained(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  if (relative === '') return true;
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

function isNodeError(error: unknown, code: string): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === code;
}

function isFile(result: OpenResult): result is { filePath: string } {
  return typeof result === 'object';
}

/**
 * Decode the raw request target and resolve it under webDir.
 * `path.join` would let `..`, `%2e%2e`, `%2f`, or `\` escape the directory.
 */
function locateInsideWebDir(webDir: string, rawPath: string): { kind: 'inside'; filePath: string } | { kind: 'escape' } {
  let decoded: string;
  try {
    decoded = decodeURIComponent(rawPath.replaceAll('\\', '/'));
  } catch {
    return { kind: 'escape' };
  }
  decoded = decoded.replaceAll('\\', '/');
  if (decoded.includes('\0')) return { kind: 'escape' };

  const relative = decoded.replace(/^\/+/, '');
  const segments = relative.split('/');
  if (segments.some((segment) => path.posix.isAbsolute(segment) || path.win32.isAbsolute(segment))) {
    return { kind: 'escape' };
  }

  const root = path.resolve(webDir);
  const candidate = path.resolve(root, relative);
  if (!isContained(root, candidate)) return { kind: 'escape' };
  return { kind: 'inside', filePath: candidate };
}

async function openInside(webDir: string, candidate: string): Promise<OpenResult> {
  let rootReal: string;
  try {
    rootReal = await realpath(webDir);
  } catch (error: unknown) {
    if (isNodeError(error, 'ENOENT')) return 'missing';
    throw error;
  }

  let fileReal: string;
  try {
    fileReal = await realpath(candidate);
  } catch (error: unknown) {
    if (isNodeError(error, 'ENOENT')) return 'missing';
    throw error;
  }

  if (!isContained(rootReal, fileReal)) return 'escape';
  const info = await stat(fileReal);
  if (!info.isFile()) return 'not-file';
  return { filePath: fileReal };
}

function writeResponse(
  res: ServerResponse,
  status: number,
  body: string | Buffer,
  headers: Readonly<Record<string, string>>,
  method: string,
): void {
  const payload = typeof body === 'string' ? Buffer.from(body) : body;
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    ...headers,
    'content-length': String(payload.byteLength),
    'x-content-type-options': 'nosniff',
  });
  if (method === 'HEAD') {
    res.end();
    return;
  }
  res.end(payload);
}

function writeJson(
  res: ServerResponse,
  status: number,
  body: string,
  method: string,
  extra?: Readonly<Record<string, string>>,
): void {
  writeResponse(res, status, body, extra === undefined ? JSON_HEADERS : { ...JSON_HEADERS, ...extra }, method);
}

async function sendFile(res: ServerResponse, method: string, filePath: string, typePath: string): Promise<void> {
  const body = await readFile(filePath);
  const contentType = contentTypeFor(typePath);
  const headers: Record<string, string> = { 'content-type': contentType };
  if (contentType === 'text/html; charset=utf-8' || contentType === 'application/json') {
    headers['cache-control'] = 'no-store';
  }
  writeResponse(res, 200, body, headers, method);
}

function requestPath(url: string): string {
  const queryAt = url.indexOf('?');
  return queryAt === -1 ? url : url.slice(0, queryAt);
}

async function serveWeb(
  res: ServerResponse,
  method: string,
  webDir: string,
  rawPath: string,
): Promise<void> {
  const located = locateInsideWebDir(webDir, rawPath);
  if (located.kind === 'escape') {
    writeJson(res, 404, '{"error":"not_found"}', method);
    return;
  }
  if (method !== 'GET' && method !== 'HEAD') {
    writeJson(res, 404, '{"error":"not_found"}', method);
    return;
  }

  const opened = await openInside(webDir, located.filePath);
  if (opened === 'escape') {
    writeJson(res, 404, '{"error":"not_found"}', method);
    return;
  }
  if (isFile(opened)) {
    await sendFile(res, method, opened.filePath, located.filePath);
    return;
  }

  const indexPath = path.resolve(webDir, 'index.html');
  const index = await openInside(webDir, indexPath);
  if (index === 'escape' || !isFile(index)) {
    writeJson(res, 404, '{"error":"not_found"}', method);
    return;
  }
  await sendFile(res, method, index.filePath, indexPath);
}

async function handleRequest(
  req: IncomingMessage,
  res: ServerResponse,
  config: Config,
  authMode: AuthMode,
  provider: IdentityProvider,
  access: Access,
  authContext: AuthRouteContext,
  listenOrigin: string,
  photos: PhotoStore,
  backup: {
    db: ReturnType<typeof openDatabase>;
    clock: () => Date;
    maxBackupBytes: number;
    onRestored: () => void | Promise<void>;
  },
  imports: {
    store: ReturnType<typeof openStore>;
    channel: OperationChannel;
    clock: () => Date;
    ids: () => string;
    log?: (line: string) => void;
  },
  photoCollection: ReturnType<typeof createPhotoCollection>,
): Promise<void> {
  const method = req.method ?? 'GET';
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    res.setHeader(name, value);
  }
  if (req.url === undefined) {
    writeJson(res, 400, '{"error":"bad_request"}', method);
    return;
  }
  const pathname = requestPath(req.url);

  if (pathname === '/api/health') {
    if (method === 'GET' || method === 'HEAD') {
      writeJson(res, 200, '{"status":"ok"}', method);
      return;
    }
    writeJson(res, 405, '{"error":"method_not_allowed"}', method, { allow: 'GET, HEAD' });
    return;
  }

  if (isAuthRoute(pathname)) {
    await handleAuthRequest(req, res, method, pathname, req.url, authContext);
    return;
  }

  // In OIDC mode, publicly serve static web shell files so the browser can render Sign-in / Invite screens.
  // Never expose any /api/* path without authentication and authorization.
  if (
    authMode === 'oidc' &&
    config.webDir !== undefined &&
    pathname !== '/api' &&
    !pathname.startsWith('/api/') &&
    (method === 'GET' || method === 'HEAD')
  ) {
    await serveWeb(res, method, config.webDir, pathname);
    return;
  }

  const auth = authenticate(provider, req);
  if (!auth.ok) {
    writeJson(res, 401, '{"error":"unauthenticated"}', method, { 'cache-control': 'no-store' });
    return;
  }

  const resolved = access.resolve(auth.identity);
  if (!resolved.ok) {
    writeJson(res, 403, '{"error":"forbidden"}', method, { 'cache-control': 'no-store' });
    return;
  }
  setAuthenticatedUser(req, resolved.user);

  if (pathname === '/api/photos' || pathname.startsWith('/api/photos/')) {
    await handlePhotoRequest({
      req,
      res,
      method,
      pathname,
      photos,
      appOrigin: new URL(config.baseUrl).origin,
      listenOrigin,
    });
    return;
  }

  if (pathname === '/api/admin/backup' || pathname === '/api/admin/restore') {
    await handleBackupRequest({
      req,
      res,
      method,
      pathname,
      url: req.url,
      db: backup.db,
      dataDir: config.dataDir,
      clock: backup.clock,
      maxBackupBytes: backup.maxBackupBytes,
      role: resolved.user.role,
      appOrigin: new URL(config.baseUrl).origin,
      listenOrigin,
      onRestored: backup.onRestored,
    });
    return;
  }

  if (
    pathname === '/api/admin/photo-collection' ||
    pathname === '/api/admin/photo-collection/continue' ||
    pathname === '/api/admin/photo-collection/cancel'
  ) {
    await handlePhotoCollectionRequest({
      req,
      res,
      method,
      pathname,
      role: resolved.user.role,
      appOrigin: new URL(config.baseUrl).origin,
      listenOrigin,
      job: photoCollection,
    });
    return;
  }

  if (pathname === '/api/import/preview' || pathname === '/api/import/replace') {
    await handleImportRequest({
      req,
      res,
      method,
      pathname,
      role: resolved.user.role,
      appOrigin: new URL(config.baseUrl).origin,
      listenOrigin,
      store: imports.store,
      channel: imports.channel,
      clock: imports.clock,
      ids: imports.ids,
      ...(imports.log === undefined ? {} : { log: imports.log }),
    });
    return;
  }

  if (pathname === '/api' || pathname.startsWith('/api/')) {
    writeJson(res, 404, '{"error":"not_found"}', method);
    return;
  }

  if (config.webDir === undefined) {
    writeJson(res, 404, '{"error":"not_found"}', method);
    return;
  }

  await serveWeb(res, method, config.webDir, pathname);
}

function formatListenUrl(host: string, port: number): string {
  const hostname = host.includes(':') ? `[${host}]` : host;
  return `http://${hostname}:${String(port)}`;
}

function closeServer(server: Server): Promise<void> {
  const existing = closers.get(server);
  if (existing !== undefined) return existing;
  const closing = new Promise<void>((resolve, reject) => {
    server.close((error) => {
      if (error) reject(error);
      else resolve();
    });
    server.closeAllConnections();
  });
  closers.set(server, closing);
  return closing;
}

export async function startServer(
  config: Config,
  options?: StartServerOptions,
): Promise<RunningServer> {
  const authMode: AuthMode = config.authMode ?? 'tailscale';
  if (authMode !== 'oidc' && !isLoopbackHost(config.host) && !config.trustIdentityHeadersOnNonLoopback) {
    throw new Error(
      `Refusing to start on non-loopback host "${config.host}" without WARDBOARD_TRUST_IDENTITY_HEADERS_ON_NON_LOOPBACK=1`,
    );
  }

  await mkdir(config.dataDir, { recursive: true });
  await cleanupStaleTempFiles(config.dataDir);

  const db = openDatabase(databasePath(config.dataDir));
  let server: Server | undefined;
  let channel: OperationChannel | undefined;
  try {
    migrate(db);
    const clock = options?.clock ?? ((): Date => new Date());
    const ids = options?.ids ?? randomUUID;
    const access = createAccess(db, clock, ids);
    if (config.initialAdminLogin !== undefined) {
      access.bootstrapAdmin(config.initialAdminLogin);
    }
    const hasActiveAdmin = access
      .listUsers()
      .some((user) => user.role === 'admin' && user.revokedAt === null);

    const sessions = createSessionStore(db, clock);
    const provider =
      options?.identityProvider ??
      (authMode === 'oidc' ? sessionCookieIdentityProvider(sessions) : tailscaleIdentityProvider());
    const oidcClient = createOidcClient(clock);
    const transactions = createOidcTransactionStore(clock);
    const store = openStore(db, clock);
    const photos = createPhotoStore(config.dataDir);
    const appOrigin = new URL(config.baseUrl).origin;
    const maxBackupBytes = options?.maxBackupBytes ?? MAX_BACKUP_BYTES;
    const log = options?.log;
    const photoCollection = createPhotoCollection({
      dataDir: config.dataDir,
      photos,
      collector: options?.photoCollector,
      clock,
      ...(log === undefined ? {} : { log }),
    });
    let listenOrigin = '';
    channel = createOperationChannel({
      store,
      access,
      photos,
      clock,
      ids,
      baseUrl: config.baseUrl,
      ...(options?.wsHeartbeatIntervalMs !== undefined
        ? { heartbeatIntervalMs: options.wsHeartbeatIntervalMs }
        : {}),
      ...(options?.wsMaxBufferedBytes !== undefined
        ? { maxBufferedBytes: options.wsMaxBufferedBytes }
        : {}),
    });
    const operationChannel = channel;

    server = createServer((req, res) => {
      const authContext: AuthRouteContext = {
        config,
        authMode,
        provider,
        access,
        sessions,
        channel: operationChannel,
        oidcClient,
        transactions,
        appOrigin,
        listenOrigin,
        clock,
      };
      void handleRequest(
        req,
        res,
        config,
        authMode,
        provider,
        access,
        authContext,
        listenOrigin,
        photos,
        {
          db,
          clock,
          maxBackupBytes,
          onRestored: () => {
            operationChannel.closeAll(4000);
            return photoCollection.cancel().then(
              () => undefined,
              () => undefined,
            );
          },
        },
        {
          store,
          channel: operationChannel,
          clock,
          ids,
          ...(log === undefined ? {} : { log }),
        },
        photoCollection,
      ).catch(() => {
        if (res.headersSent || res.writableEnded) {
          res.destroy();
          return;
        }
        writeJson(res, 500, '{"error":"internal_error"}', req.method ?? 'GET');
      });
    });

    // Identity, then access, for every upgrade. Origin applies only to /api/ws.
    server.on('upgrade', (req, socket, head) => {
      socket.on('error', () => undefined);

      const auth = authenticate(provider, req);
      if (!auth.ok) {
        socket.end(rawJsonResponse('401 Unauthorized', '{"error":"unauthenticated"}', true));
        return;
      }

      const resolved = access.resolve(auth.identity);
      if (!resolved.ok) {
        socket.end(rawJsonResponse('403 Forbidden', '{"error":"forbidden"}', true));
        return;
      }
      setAuthenticatedUser(req, resolved.user);

      if (requestPath(req.url ?? '/') !== '/api/ws') {
        socket.end(rawJsonResponse('404 Not Found', '{"error":"not_found"}', false));
        return;
      }

      const originHeader = req.headers.origin;
      const origin = typeof originHeader === 'string' && originHeader.length > 0 ? originHeader : undefined;
      if (origin === undefined || (origin !== appOrigin && origin !== listenOrigin)) {
        socket.end(rawJsonResponse('403 Forbidden', '{"error":"forbidden"}', true));
        return;
      }

      operationChannel.handleUpgrade(req, socket, head, resolved.user, auth.identity);
    });

    server.on('clientError', (_error, socket) => {
      if (!socket.writable) {
        socket.destroy();
        return;
      }
      socket.end('HTTP/1.1 400 Bad Request\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n');
    });
    // Keep a listener so a late socket error cannot crash the process. Do not log request data.
    server.on('error', () => undefined);

    const listening = server;
    let listenPort = 0;
    await new Promise<void>((resolve, reject) => {
      const onError = (error: Error): void => {
        reject(error);
      };
      listening.once('error', onError);
      listening.listen(config.port, config.host, () => {
        listening.removeListener('error', onError);
        const address = listening.address();
        if (address === null || typeof address === 'string') {
          reject(new Error('Server did not bind a TCP port'));
          return;
        }
        listenOrigin = formatListenUrl(address.address, address.port);
        listenPort = address.port;
        resolve();
      });
    });
    if (listenOrigin === '' || listenPort === 0) {
      throw new Error('Server did not bind a TCP port');
    }

    let closing: Promise<void> | undefined;
    return {
      port: listenPort,
      url: listenOrigin,
      hasActiveAdmin,
      close: () => {
        closing ??= (async () => {
          try {
            await photoCollection.shutdown();
            operationChannel.terminate();
            await closeServer(listening);
          } finally {
            db.close();
          }
        })();
        return closing;
      },
    };
  } catch (error: unknown) {
    channel?.terminate();
    if (server !== undefined) {
      await closeServer(server).catch(() => undefined);
    }
    db.close();
    throw error;
  }
}
