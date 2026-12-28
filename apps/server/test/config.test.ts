import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ConfigError, parseConfig } from '../src/index.ts';
import { loadPhotoCollector, resolveServerOptions } from '../src/main.ts';

const validEnv = {
  WARDBOARD_DATA_DIR: '/var/lib/wardboard',
  WARDBOARD_BASE_URL: 'http://wardboard.example',
};

function capture(fn: () => unknown): unknown {
  try {
    fn();
  } catch (error: unknown) {
    return error;
  }
  return undefined;
}

describe('parseConfig', () => {
  it('parseConfig applies defaults', () => {
    const config = parseConfig(validEnv);

    expect(config.dataDir).toBe('/var/lib/wardboard');
    expect(config.baseUrl).toBe('http://wardboard.example');
    expect(config.port).toBe(8080);
    expect(config.host).toBe('127.0.0.1');
    expect(config.webDir).toBeUndefined();
  });

  it('parseConfig reports every problem at once', () => {
    const error = capture(() => parseConfig({ WARDBOARD_PORT: 'abc' }));

    expect(error).toBeInstanceOf(ConfigError);
    const message = error instanceof ConfigError ? error.message : '';
    expect(message).toContain('WARDBOARD_DATA_DIR');
    expect(message).toContain('WARDBOARD_BASE_URL');
    expect(message).toContain('WARDBOARD_PORT');
  });

  it('parseConfig rejects a relative data dir', () => {
    const error = capture(() =>
      parseConfig({
        ...validEnv,
        WARDBOARD_DATA_DIR: 'data',
      }),
    );

    expect(error).toBeInstanceOf(ConfigError);
    const message = error instanceof ConfigError ? error.message : '';
    expect(message).toContain('WARDBOARD_DATA_DIR');
  });

  it('parseConfig rejects non-http base URLs', () => {
    for (const baseUrl of ['ftp://x', 'localhost:8080', '']) {
      const error = capture(() =>
        parseConfig({
          ...validEnv,
          WARDBOARD_BASE_URL: baseUrl,
        }),
      );

      expect(error, baseUrl).toBeInstanceOf(ConfigError);
      const message = error instanceof ConfigError ? error.message : '';
      expect(message, baseUrl).toContain('WARDBOARD_BASE_URL');
    }
  });

  it('parseConfig strips a trailing slash from base URL', () => {
    const config = parseConfig({
      ...validEnv,
      WARDBOARD_BASE_URL: 'http://h/',
    });

    expect(config.baseUrl).toBe('http://h');
  });

  it('parseConfig strips multiple trailing slashes from base URL', () => {
    expect(
      parseConfig({
        ...validEnv,
        WARDBOARD_BASE_URL: 'https://ward.example///',
      }).baseUrl,
    ).toBe('https://ward.example');

    expect(
      parseConfig({
        ...validEnv,
        WARDBOARD_BASE_URL: 'http://localhost//',
      }).baseUrl,
    ).toBe('http://localhost');
  });

  it('parseConfig validates port bounds and format', () => {
    expect(parseConfig({ ...validEnv, WARDBOARD_PORT: '0' }).port).toBe(0);
    expect(parseConfig({ ...validEnv, WARDBOARD_PORT: '65535' }).port).toBe(65535);

    for (const port of ['-1', '65536', '80a', '1.5', '']) {
      const error = capture(() =>
        parseConfig({
          ...validEnv,
          WARDBOARD_PORT: port,
        }),
      );

      expect(error, port).toBeInstanceOf(ConfigError);
      const message = error instanceof ConfigError ? error.message : '';
      expect(message, port).toContain('WARDBOARD_PORT');
    }
  });

  it('parseConfig keeps an absolute web dir', () => {
    const config = parseConfig({
      ...validEnv,
      WARDBOARD_WEB_DIR: '/var/lib/wardboard/web',
    });

    expect(config.webDir).toBe('/var/lib/wardboard/web');
  });

  it('parseConfig rejects a relative web dir', () => {
    const error = capture(() =>
      parseConfig({
        ...validEnv,
        WARDBOARD_WEB_DIR: 'web',
      }),
    );

    expect(error).toBeInstanceOf(ConfigError);
    const message = error instanceof ConfigError ? error.message : '';
    expect(message).toContain('WARDBOARD_WEB_DIR');
  });

  it('trust flag defaults to false', () => {
    const config = parseConfig(validEnv);
    expect(config.trustIdentityHeadersOnNonLoopback).toBe(false);
  });

  it('initial admin login is optional and normalized', () => {
    expect(parseConfig(validEnv).initialAdminLogin).toBeUndefined();

    const config = parseConfig({
      ...validEnv,
      WARDBOARD_INITIAL_ADMIN_LOGIN: ' Mike@X.test ',
    });
    expect(config.initialAdminLogin).toBe('mike@x.test');
  });

  it('invalid initial admin login is a ConfigError', () => {
    for (const login of ['a b', 'a,b', '', '   ', 'a<b', 'a>b', 'a\u0007b', 'a'.repeat(255)]) {
      const error = capture(() =>
        parseConfig({
          ...validEnv,
          WARDBOARD_INITIAL_ADMIN_LOGIN: login,
        }),
      );

      expect(error, JSON.stringify(login)).toBeInstanceOf(ConfigError);
      const message = error instanceof ConfigError ? error.message : '';
      expect(message, JSON.stringify(login)).toContain('WARDBOARD_INITIAL_ADMIN_LOGIN');
    }
  });

  it('trust flag accepts only "1"', () => {
    const config = parseConfig({
      ...validEnv,
      WARDBOARD_TRUST_IDENTITY_HEADERS_ON_NON_LOOPBACK: '1',
    });
    expect(config.trustIdentityHeadersOnNonLoopback).toBe(true);

    for (const val of ['true', '0', '', 'yes']) {
      const error = capture(() =>
        parseConfig({
          ...validEnv,
          WARDBOARD_TRUST_IDENTITY_HEADERS_ON_NON_LOOPBACK: val,
        }),
      );
      expect(error, `val: ${JSON.stringify(val)}`).toBeInstanceOf(ConfigError);
      const message = error instanceof ConfigError ? error.message : '';
      expect(message, `val: ${JSON.stringify(val)}`).toContain(
        'WARDBOARD_TRUST_IDENTITY_HEADERS_ON_NON_LOOPBACK',
      );
    }
  });

  it('enablePhotoCollector defaults to false and accepts only "1"', () => {
    expect(parseConfig(validEnv).enablePhotoCollector).toBe(false);

    const enabled = parseConfig({
      ...validEnv,
      WARDBOARD_ENABLE_PHOTO_COLLECTOR: '1',
    });
    expect(enabled.enablePhotoCollector).toBe(true);

    for (const val of ['true', '0', '', 'yes']) {
      const error = capture(() =>
        parseConfig({
          ...validEnv,
          WARDBOARD_ENABLE_PHOTO_COLLECTOR: val,
        }),
      );
      expect(error, `val: ${JSON.stringify(val)}`).toBeInstanceOf(ConfigError);
      const message = error instanceof ConfigError ? error.message : '';
      expect(message, `val: ${JSON.stringify(val)}`).toContain('WARDBOARD_ENABLE_PHOTO_COLLECTOR');
    }
  });

  it('authMode defaults to tailscale, accepts empty string, and rejects invalid values', () => {
    const defaultCfg = parseConfig(validEnv);
    expect(defaultCfg.authMode).toBe('tailscale');
    expect(defaultCfg.oidc).toBeUndefined();

    const emptyCfg = parseConfig({ ...validEnv, WARDBOARD_AUTH_MODE: '' });
    expect(emptyCfg.authMode).toBe('tailscale');
    expect(emptyCfg.oidc).toBeUndefined();

    const explicitTailscale = parseConfig({
      ...validEnv,
      WARDBOARD_AUTH_MODE: 'tailscale',
      WARDBOARD_GOOGLE_CLIENT_ID: 'ignored-partial-id',
    });
    expect(explicitTailscale.authMode).toBe('tailscale');
    expect(explicitTailscale.oidc).toBeUndefined();

    for (const invalid of ['oauth', 'OIDC', 'local', '   ']) {
      const error = capture(() =>
        parseConfig({
          ...validEnv,
          WARDBOARD_AUTH_MODE: invalid,
        }),
      );
      expect(error, JSON.stringify(invalid)).toBeInstanceOf(ConfigError);
      const message = error instanceof ConfigError ? error.message : '';
      expect(message, JSON.stringify(invalid)).toContain('WARDBOARD_AUTH_MODE');
    }
  });

  it('oidc mode requires at least one configured provider', () => {
    const error = capture(() =>
      parseConfig({
        ...validEnv,
        WARDBOARD_AUTH_MODE: 'oidc',
      }),
    );
    expect(error).toBeInstanceOf(ConfigError);
    const message = error instanceof ConfigError ? error.message : '';
    expect(message).toMatch(/provider|google|apple/i);
  });

  it('oidc mode parses Google provider with default and custom issuer, and rejects partial Google config', () => {
    const googleCfg = parseConfig({
      ...validEnv,
      WARDBOARD_AUTH_MODE: 'oidc',
      WARDBOARD_GOOGLE_CLIENT_ID: 'google-client-id',
      WARDBOARD_GOOGLE_CLIENT_SECRET: 'google-client-secret',
    });
    expect(googleCfg.authMode).toBe('oidc');
    expect(googleCfg.oidc).toEqual({
      google: {
        clientId: 'google-client-id',
        clientSecret: 'google-client-secret',
        issuer: 'https://accounts.google.com',
      },
      sessionTtlSeconds: 1209600,
    });

    const customIssuer = parseConfig({
      ...validEnv,
      WARDBOARD_AUTH_MODE: 'oidc',
      WARDBOARD_GOOGLE_CLIENT_ID: 'google-client-id',
      WARDBOARD_GOOGLE_CLIENT_SECRET: 'google-client-secret',
      WARDBOARD_GOOGLE_ISSUER: 'http://127.0.0.1:9999///',
    });
    expect(customIssuer.oidc?.google?.issuer).toBe('http://127.0.0.1:9999');

    for (const env of [
      { ...validEnv, WARDBOARD_AUTH_MODE: 'oidc', WARDBOARD_GOOGLE_CLIENT_ID: 'only-id' },
      { ...validEnv, WARDBOARD_AUTH_MODE: 'oidc', WARDBOARD_GOOGLE_CLIENT_SECRET: 'only-secret' },
      {
        ...validEnv,
        WARDBOARD_AUTH_MODE: 'oidc',
        WARDBOARD_GOOGLE_CLIENT_ID: 'id',
        WARDBOARD_GOOGLE_CLIENT_SECRET: 'secret',
        WARDBOARD_GOOGLE_ISSUER: 'ftp://invalid.example',
      },
    ]) {
      const error = capture(() => parseConfig(env));
      expect(error).toBeInstanceOf(ConfigError);
      const message = error instanceof ConfigError ? error.message : '';
      expect(message).toMatch(/WARDBOARD_GOOGLE_/);
    }
  });

  it('oidc mode parses Apple provider, normalizes escaped newlines in PEM, and rejects partial Apple config', () => {
    const escapedPem = '-----BEGIN PRIVATE KEY-----\\nLINE1\\nLINE2\\n-----END PRIVATE KEY-----\\n';
    const expectedPem = '-----BEGIN PRIVATE KEY-----\nLINE1\nLINE2\n-----END PRIVATE KEY-----';

    const appleCfg = parseConfig({
      ...validEnv,
      WARDBOARD_AUTH_MODE: 'oidc',
      WARDBOARD_APPLE_CLIENT_ID: 'com.example.wardboard',
      WARDBOARD_APPLE_TEAM_ID: 'TEAM123456',
      WARDBOARD_APPLE_KEY_ID: 'KEY1234567',
      WARDBOARD_APPLE_PRIVATE_KEY: escapedPem,
    });
    expect(appleCfg.authMode).toBe('oidc');
    expect(appleCfg.oidc).toEqual({
      apple: {
        clientId: 'com.example.wardboard',
        teamId: 'TEAM123456',
        keyId: 'KEY1234567',
        privateKey: expectedPem,
        issuer: 'https://appleid.apple.com',
      },
      sessionTtlSeconds: 1209600,
    });

    const rawMultiline = parseConfig({
      ...validEnv,
      WARDBOARD_AUTH_MODE: 'oidc',
      WARDBOARD_APPLE_CLIENT_ID: 'com.example.wardboard',
      WARDBOARD_APPLE_TEAM_ID: 'TEAM123456',
      WARDBOARD_APPLE_KEY_ID: 'KEY1234567',
      WARDBOARD_APPLE_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\r\nLINE1\r\n-----END PRIVATE KEY-----\r\n',
      WARDBOARD_APPLE_ISSUER: 'http://127.0.0.1:9998/',
    });
    expect(rawMultiline.oidc?.apple?.privateKey).toBe(
      '-----BEGIN PRIVATE KEY-----\nLINE1\n-----END PRIVATE KEY-----',
    );
    expect(rawMultiline.oidc?.apple?.issuer).toBe('http://127.0.0.1:9998');

    const fullApple = {
      WARDBOARD_APPLE_CLIENT_ID: 'com.example.wardboard',
      WARDBOARD_APPLE_TEAM_ID: 'TEAM123456',
      WARDBOARD_APPLE_KEY_ID: 'KEY1234567',
      WARDBOARD_APPLE_PRIVATE_KEY: expectedPem,
    };
    for (const omitKey of Object.keys(fullApple) as Array<keyof typeof fullApple>) {
      const partialApple = Object.fromEntries(
        Object.entries(fullApple).filter(([key]) => key !== omitKey),
      );
      const partial: Record<string, string> = {
        ...validEnv,
        WARDBOARD_AUTH_MODE: 'oidc',
        ...partialApple,
      };
      const error = capture(() => parseConfig(partial));
      expect(error, `missing ${omitKey}`).toBeInstanceOf(ConfigError);
      const message = error instanceof ConfigError ? error.message : '';
      expect(message, `missing ${omitKey}`).toContain(omitKey);
    }

    const badAppleIssuer = capture(() =>
      parseConfig({
        ...validEnv,
        WARDBOARD_AUTH_MODE: 'oidc',
        ...fullApple,
        WARDBOARD_APPLE_ISSUER: 'not-a-url',
      }),
    );
    expect(badAppleIssuer).toBeInstanceOf(ConfigError);
    expect(badAppleIssuer instanceof ConfigError ? badAppleIssuer.message : '').toContain(
      'WARDBOARD_APPLE_ISSUER',
    );

    const bothProviders = parseConfig({
      ...validEnv,
      WARDBOARD_AUTH_MODE: 'oidc',
      WARDBOARD_GOOGLE_CLIENT_ID: 'gid',
      WARDBOARD_GOOGLE_CLIENT_SECRET: 'gsec',
      ...fullApple,
    });
    expect(bothProviders.oidc?.google?.clientId).toBe('gid');
    expect(bothProviders.oidc?.apple?.clientId).toBe('com.example.wardboard');
  });

  it('oidc mode validates WARDBOARD_SESSION_TTL_SECONDS bounds', () => {
    const baseOidc = {
      ...validEnv,
      WARDBOARD_AUTH_MODE: 'oidc',
      WARDBOARD_GOOGLE_CLIENT_ID: 'gid',
      WARDBOARD_GOOGLE_CLIENT_SECRET: 'gsec',
    };

    expect(parseConfig(baseOidc).oidc?.sessionTtlSeconds).toBe(1209600);
    expect(parseConfig({ ...baseOidc, WARDBOARD_SESSION_TTL_SECONDS: '1' }).oidc?.sessionTtlSeconds).toBe(1);
    expect(
      parseConfig({ ...baseOidc, WARDBOARD_SESSION_TTL_SECONDS: '7776000' }).oidc?.sessionTtlSeconds,
    ).toBe(7776000);

    for (const invalid of ['0', '-10', '1.5', 'abc', '', '7776001']) {
      const error = capture(() =>
        parseConfig({
          ...baseOidc,
          WARDBOARD_SESSION_TTL_SECONDS: invalid,
        }),
      );
      expect(error, JSON.stringify(invalid)).toBeInstanceOf(ConfigError);
      const message = error instanceof ConfigError ? error.message : '';
      expect(message, JSON.stringify(invalid)).toContain('WARDBOARD_SESSION_TTL_SECONDS');
    }
  });
});

describe('loadPhotoCollector', () => {
  it('throws a clear error when WARDBOARD_ENABLE_PHOTO_COLLECTOR=1 and collector module is missing', async () => {
    await expect(
      loadPhotoCollector({
        importModule: () => Promise.reject(new Error("Cannot find package '@wardboard/collector'")),
      }),
    ).rejects.toThrow(/WARDBOARD_ENABLE_PHOTO_COLLECTOR=1.*@wardboard\/collector/);
  });

  it('throws a clear error when collector module exports are invalid or config fails to load', async () => {
    await expect(
      loadPhotoCollector({
        importModule: () => Promise.resolve({}),
      }),
    ).rejects.toThrow(/WARDBOARD_ENABLE_PHOTO_COLLECTOR=1.*@wardboard\/collector/);

    await expect(
      loadPhotoCollector({
        configPath: '/nonexistent/wardboard/directory.json',
      }),
    ).rejects.toThrow(/WARDBOARD_ENABLE_PHOTO_COLLECTOR=1.*collector config/);
  });

  it('loads the workspace collector and directory config when available', async () => {
    const loaded = await loadPhotoCollector();
    expect(loaded).toBeDefined();
    expect(typeof loaded.collect).toBe('function');
    expect(typeof loaded.config.startUrl).toBe('string');
  });

  it('resolveServerOptions wires photoCollector only when WARDBOARD_ENABLE_PHOTO_COLLECTOR=1', async () => {
    let calls = 0;
    const loader = async () => {
      calls += 1;
      return loadPhotoCollector();
    };

    const disabledConfig = parseConfig(validEnv);
    expect(await resolveServerOptions(disabledConfig, loader)).toBeUndefined();
    expect(calls).toBe(0);

    const enabledConfig = parseConfig({ ...validEnv, WARDBOARD_ENABLE_PHOTO_COLLECTOR: '1' });
    const options = await resolveServerOptions(enabledConfig, loader);
    expect(calls).toBe(1);
    expect(options?.photoCollector).toBeDefined();
    expect(typeof options?.photoCollector?.collect).toBe('function');
  });

  it('main.ts returns 503 collector_unavailable by default when WARDBOARD_ENABLE_PHOTO_COLLECTOR is unset', async () => {
    const mainScript = new URL('../src/main.ts', import.meta.url).pathname;
    const dataDir = await mkdtemp(path.join(os.tmpdir(), 'wb-main-collector-'));
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      WARDBOARD_DATA_DIR: dataDir,
      WARDBOARD_BASE_URL: 'http://127.0.0.1',
      WARDBOARD_PORT: '0',
      WARDBOARD_INITIAL_ADMIN_LOGIN: 'admin@example.test',
    };
    delete env['WARDBOARD_ENABLE_PHOTO_COLLECTOR'];

    const child = spawn(process.execPath, [mainScript], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    try {
      const url = await new Promise<string>((resolve, reject) => {
        let stdout = '';
        let stderr = '';
        child.stdout.setEncoding('utf8');
        child.stderr.setEncoding('utf8');
        child.stdout.on('data', (chunk: string) => {
          stdout += chunk;
          const line = stdout.split('\n')[0]?.trim();
          if (line && line.startsWith('http://')) {
            resolve(line);
          }
        });
        child.stderr.on('data', (chunk: string) => {
          stderr += chunk;
        });
        child.on('error', reject);
        child.on('close', (code) => {
          reject(new Error(`main.ts exited early (${String(code)}): ${stderr}`));
        });
      });

      const res = await fetch(`${url}/api/admin/photo-collection`, {
        method: 'POST',
        headers: {
          origin: 'http://127.0.0.1',
          'tailscale-user-login': 'admin@example.test',
          'tailscale-user-name': 'Admin',
        },
      });
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({ error: 'collector_unavailable' });
    } finally {
      const closed = new Promise<void>((resolve) => {
        if (child.exitCode !== null) {
          resolve();
          return;
        }
        child.once('close', () => {
          resolve();
        });
        child.kill('SIGTERM');
      });
      await closed;
      await rm(dataDir, { recursive: true, force: true });
    }
  });
});
