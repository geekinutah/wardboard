import { readdir, readFile } from 'node:fs/promises';
import type { IncomingMessage } from 'node:http';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import * as serverIndex from '../../src/index.ts';
import * as identityModule from '../../src/identity/index.ts';

async function findTsFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await findTsFiles(fullPath)));
    } else if (entry.isFile() && entry.name.endsWith('.ts')) {
      files.push(fullPath);
    }
  }
  return files;
}

describe('identity header isolation', () => {
  it('only src/identity reads tailscale identity headers', async () => {
    const srcDir = path.resolve(__dirname, '../../src');
    const identityDir = path.resolve(srcDir, 'identity');
    const tsFiles = await findTsFiles(srcDir);

    const violatingFiles: string[] = [];
    let insideCount = 0;

    for (const filePath of tsFiles) {
      const content = await readFile(filePath, 'utf8');
      const hasTailscaleUser = /tailscale-user/i.test(content);
      const isInsideIdentity = filePath.startsWith(identityDir + path.sep);

      if (hasTailscaleUser) {
        if (isInsideIdentity) {
          insideCount++;
        } else {
          violatingFiles.push(path.relative(srcDir, filePath));
        }
      }
    }

    expect(violatingFiles, 'Files outside src/identity/ containing tailscale-user').toEqual([]);
    expect(insideCount, 'At least one file in src/identity/ must contain tailscale-user').toBeGreaterThan(0);
  });

  it('only src/identity reads request cookies or references wardboard_session', async () => {
    const srcDir = path.resolve(__dirname, '../../src');
    const identityDir = path.resolve(srcDir, 'identity');
    const tsFiles = await findTsFiles(srcDir);

    const cookieHeaderViolations: string[] = [];
    const sessionCookieNameViolations: string[] = [];
    let cookieInsideCount = 0;
    let sessionNameInsideCount = 0;

    for (const filePath of tsFiles) {
      const content = await readFile(filePath, 'utf8');
      const isInsideIdentity = filePath.startsWith(identityDir + path.sep);
      const readsHeadersCookie =
        /headers\s*(?:\.\s*cookie|\[\s*['"`]cookie['"`]\s*\])/i.test(content) ||
        /headerName\s*===\s*['"`]cookie['"`]/i.test(content);
      const refsSessionCookieName = /\bwardboard_session\b/i.test(content);

      if (readsHeadersCookie) {
        if (isInsideIdentity) {
          cookieInsideCount++;
        } else {
          cookieHeaderViolations.push(path.relative(srcDir, filePath));
        }
      }
      if (refsSessionCookieName) {
        if (isInsideIdentity) {
          sessionNameInsideCount++;
        } else {
          sessionCookieNameViolations.push(path.relative(srcDir, filePath));
        }
      }
    }

    expect(
      cookieHeaderViolations,
      'Files outside src/identity/ reading headers.cookie',
    ).toEqual([]);
    expect(
      sessionCookieNameViolations,
      'Files outside src/identity/ referencing wardboard_session',
    ).toEqual([]);
    expect(cookieInsideCount, 'src/identity/ must read request cookies').toBeGreaterThan(0);
    expect(sessionNameInsideCount, 'src/identity/ must define wardboard_session').toBeGreaterThan(0);
  });

  it('does not export a mutable authenticatedIdentities WeakMap from identity or server index', () => {
    expect('authenticatedIdentities' in identityModule).toBe(false);
    expect('authenticatedIdentities' in serverIndex).toBe(false);
    expect(Object.values(identityModule).some((value) => value instanceof WeakMap)).toBe(false);
    expect(Object.values(serverIndex).some((value) => value instanceof WeakMap)).toBe(false);

    const req = {} as IncomingMessage;
    expect(identityModule.getAuthenticatedIdentity(req)).toBeUndefined();
    const provider = identityModule.fixtureIdentityProvider({
      login: 'reader@example.test',
      displayName: 'Reader',
    });
    expect(identityModule.authenticate(provider, req).ok).toBe(true);
    expect(identityModule.getAuthenticatedIdentity(req)).toEqual({
      login: 'reader@example.test',
      displayName: 'Reader',
    });
  });
});
