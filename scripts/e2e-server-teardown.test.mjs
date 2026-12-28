import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createConnection } from 'node:net';
import { join } from 'node:path';
import { describe, it } from 'node:test';

import { startCheckoutServer, webDistDir } from '../apps/web/e2e/checkout-server.ts';

const root = join(import.meta.dirname, '..');

/**
 * Attempt a TCP connection to `url`'s loopback host/port. Resolves with `true`
 * if the port accepts a connection, or rejects with the socket error (e.g.
 * `ECONNREFUSED`) when closed.
 */
function probeTcp(url) {
  const parsed = new URL(url);
  return new Promise((resolve, reject) => {
    const socket = createConnection({
      host: parsed.hostname,
      port: Number(parsed.port),
    });
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', (error) => {
      socket.destroy();
      reject(error);
    });
  });
}

/**
 * Ensure `apps/web/dist/index.html` exists for `startCheckoutServer()` even on
 * a fresh checkout before `vite build` runs; cleans up only what it created.
 */
function ensurePlaceholderWebBuild() {
  const indexPath = join(webDistDir, 'index.html');
  if (existsSync(indexPath)) return () => {};
  const distExisted = existsSync(webDistDir);
  mkdirSync(webDistDir, { recursive: true });
  writeFileSync(indexPath, '<!doctype html><title>WardBoard</title>\n');
  return () => {
    if (distExisted) rmSync(indexPath, { force: true });
    else rmSync(webDistDir, { recursive: true, force: true });
  };
}

describe('e2e server teardown (B-006)', () => {
  it('startCheckoutServer() serves /api/health and stop() removes the temp data dir and closes the TCP port', async () => {
    const cleanupDist = ensurePlaceholderWebBuild();
    let server;
    try {
      server = await startCheckoutServer();
      assert.equal(existsSync(server.dataDir), true, 'temp dataDir must exist while server is running');
      assert.equal(
        existsSync(join(server.dataDir, 'wardboard.sqlite')),
        true,
        'seeded SQLite database must exist inside temp dataDir',
      );

      const response = await fetch(`${server.url}/api/health`);
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { status: 'ok' });

      const { dataDir, url } = server;
      await server.stop();
      server = undefined;

      assert.equal(existsSync(dataDir), false, `temp dataDir was leaked after stop(): ${dataDir}`);
      await assert.rejects(
        () => probeTcp(url),
        (error) => {
          assert.equal(error.code, 'ECONNREFUSED', `expected ECONNREFUSED after stop(), got ${error.code}`);
          return true;
        },
      );
    } finally {
      if (server !== undefined) await server.stop();
      cleanupDist();
    }
  });

  it('worker-scoped e2e fixture stops the checkout server in a finally block', () => {
    const fixture = readFileSync(join(root, 'apps/web/e2e/support/e2e-test.ts'), 'utf8');
    assert.match(fixture, /await\s+startCheckoutServer\(\)/);
    assert.match(fixture, /finally\s*\{[\s\S]*?await\s+server\.stop\(\)/);
  });
});
