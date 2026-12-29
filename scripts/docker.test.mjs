import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, it } from 'node:test';

const root = join(import.meta.dirname, '..');
const read = (path) => readFileSync(join(root, path), 'utf8');
const pinnedPnpm = JSON.parse(read('package.json')).packageManager.split('@')[1];

/**
 * YAML-lite scan: collect the items of every `ports:` list in the document
 * (no dependencies allowed for structural tests).
 */
function portsEntries(text) {
  const lines = text.split('\n');
  const entries = [];
  let collecting = false;
  let keyIndent = -1;
  for (const line of lines) {
    if (!collecting) {
      const key = /^(\s*)ports:\s*$/.exec(line);
      if (key !== null) {
        collecting = true;
        keyIndent = key[1].length;
      }
      continue;
    }
    const trimmed = line.trim();
    if (trimmed === '' || trimmed.startsWith('#')) continue;
    const indent = line.search(/\S/);
    if (indent <= keyIndent) {
      collecting = false;
      continue;
    }
    if (!trimmed.startsWith('-')) {
      collecting = false;
      continue;
    }
    entries.push(line.trim().replace(/^-\s*/, '').replace(/^["']|["']$/g, ''));
  }
  return entries;
}

/** Non-comment lines of the first `environment:` block. */
function environmentLines(text) {
  const lines = text.split('\n');
  const entries = [];
  let collecting = false;
  let keyIndent = -1;
  for (const line of lines) {
    if (!collecting) {
      const key = /^(\s*)environment:\s*$/.exec(line);
      if (key !== null) {
        collecting = true;
        keyIndent = key[1].length;
      }
      continue;
    }
    const trimmed = line.trim();
    if (trimmed === '' || trimmed.startsWith('#')) continue;
    const indent = line.search(/\S/);
    if (indent <= keyIndent) break;
    entries.push(trimmed);
  }
  return entries;
}

describe('docker/Dockerfile', () => {
  it('Dockerfile Node version matches .node-version', () => {
    const nodeVersion = read('.node-version').trim().replace(/^v/, '');
    const [major, minor] = nodeVersion.split('.');
    const froms = [...read('docker/Dockerfile').matchAll(/^FROM\s+(?:--platform=\S+\s+)?node:(\S+)/gm)].map(
      (m) => m[1],
    );

    assert.ok(froms.length >= 2, `expected at least two build stages, found: ${froms.join(', ')}`);
    for (const tag of froms) {
      const match = /^v?(\d+)\.(\d+)/.exec(tag);
      assert.ok(match !== null, `unrecognizable Node base tag: ${tag}`);
      assert.equal(
        `${match[1]}.${match[2]}`,
        `${major}.${minor}`,
        `FROM node:${tag} does not agree with .node-version (${nodeVersion})`,
      );
    }
  });

  it('Dockerfile pins pnpm to packageManager', () => {
    const text = read('docker/Dockerfile');
    const args = [...text.matchAll(/^\s*ARG\s+PNPM_VERSION=(\S+)/gm)].map((m) => m[1]);

    assert.ok(args.length > 0, 'Dockerfile declares no PNPM_VERSION build arg');
    for (const version of args) {
      assert.equal(version, pinnedPnpm, `PNPM_VERSION ${version} drifts from packageManager pnpm@${pinnedPnpm}`);
    }
    // The version must come from the arg, not a second hand-written literal.
    assert.match(text, /npm install -g pnpm@\$\{PNPM_VERSION\}/, 'pnpm must be installed from ${PNPM_VERSION}');
  });

  it('Dockerfile runs as non-root with a health check and /data volume', () => {
    const text = read('docker/Dockerfile');

    const users = [...text.matchAll(/^\s*USER\s+(\S+)/gm)].map((m) => m[1]);
    assert.ok(users.length > 0, 'Dockerfile sets no USER directive');
    for (const user of users) {
      const name = user.split(':')[0];
      assert.notEqual(name, 'root', `runtime USER must not be root (found ${user})`);
      assert.notEqual(name, '0', `runtime USER must not be uid 0 (found ${user})`);
    }

    assert.match(text, /^\s*HEALTHCHECK\b/m, 'missing HEALTHCHECK');
    assert.match(text, /^\s*VOLUME\s+\/data\b/m, 'missing VOLUME /data');
    assert.match(text, /WARDBOARD_DATA_DIR=\/data/, 'WARDBOARD_DATA_DIR must default to /data');
  });

  it('Dockerfile installs workspace deps before COPY . ., prunes pnpm store, and reads WARDBOARD_PORT in HEALTHCHECK', () => {
    const text = read('docker/Dockerfile');

    const installIdx = text.indexOf('RUN pnpm install --frozen-lockfile');
    const copyAllIdx = text.indexOf('COPY . .');
    assert.notEqual(installIdx, -1, 'build stage must run pnpm install --frozen-lockfile');
    assert.notEqual(copyAllIdx, -1, 'build stage must COPY . .');
    assert.ok(
      installIdx < copyAllIdx,
      'build stage must copy workspace manifests and run pnpm install --frozen-lockfile BEFORE COPY . . for layer caching',
    );
    assert.match(text, /\/root\/\.local\/share\/pnpm/, 'runtime stage must prune /root/.local/share/pnpm store bloat');
    assert.match(
      text,
      /HEALTHCHECK[\s\S]*process\.env\.WARDBOARD_PORT/,
      'HEALTHCHECK must read process.env.WARDBOARD_PORT instead of hard-coding port 8080',
    );
  });

  it('Dockerfile omits WARDBOARD_TRUST_IDENTITY_HEADERS_ON_NON_LOOPBACK=1 and disables previews in build stage', () => {
    const text = read('docker/Dockerfile');
    const activeLines = text
      .split('\n')
      .filter((line) => !line.trim().startsWith('#'))
      .join('\n');

    assert.doesNotMatch(
      activeLines,
      /WARDBOARD_TRUST_IDENTITY_HEADERS_ON_NON_LOOPBACK\s*=\s*1/,
      'Dockerfile must not enable WARDBOARD_TRUST_IDENTITY_HEADERS_ON_NON_LOOPBACK=1 by default',
    );

    const previewsIdx = activeLines.indexOf('VITE_DISABLE_PREVIEWS=1');
    const buildIdx = activeLines.indexOf('RUN pnpm --filter web run build');
    assert.notEqual(previewsIdx, -1, 'build stage must set VITE_DISABLE_PREVIEWS=1');
    assert.notEqual(buildIdx, -1, 'build stage must run pnpm --filter web run build');
    assert.ok(previewsIdx < buildIdx, 'VITE_DISABLE_PREVIEWS=1 must be set before web build');
  });
});

describe('docker/compose.yaml', () => {
  it('compose publishes only on loopback', () => {
    const entries = portsEntries(read('docker/compose.yaml'));

    assert.ok(entries.length >= 1, 'compose service declares no ports');
    for (const entry of entries) {
      assert.ok(entry.startsWith('127.0.0.1:'), `port entry "${entry}" is not loopback-only`);
    }
  });

  it('compose keeps data in the wardboard-data volume and restarts unless-stopped', () => {
    const text = read('docker/compose.yaml');

    assert.match(text, /wardboard-data:\s*\/data/, 'wardboard-data must be mounted at /data');
    assert.match(text, /^\s*restart:\s*unless-stopped\s*$/m, 'restart policy must be unless-stopped');
  });

  it('compose enables container runtime hardening (cap_drop, no-new-privileges, read_only, tmpfs)', () => {
    const text = read('docker/compose.yaml');

    assert.match(text, /cap_drop:[\s\S]*-\s*ALL\b/, 'compose must drop ALL capabilities');
    assert.match(text, /security_opt:[\s\S]*no-new-privileges:true/, 'compose must enable no-new-privileges:true');
    assert.match(text, /^\s*read_only:\s*true\s*$/m, 'compose must set read_only: true');
    assert.match(text, /tmpfs:[\s\S]*-\s*\/tmp\b/, 'compose must mount /tmp as tmpfs');
  });

  it('compose passes through optional OIDC environment variables with safe defaults and no hardcoded secrets', () => {
    const lines = environmentLines(read('docker/compose.yaml'));
    const byKey = new Map(
      lines
        .filter((entry) => entry.includes(':'))
        .map((entry) => {
          const sep = entry.indexOf(':');
          return [entry.slice(0, sep).trim(), entry.slice(sep + 1).trim()];
        }),
    );

    assert.equal(
      byKey.get('WARDBOARD_AUTH_MODE'),
      '${WARDBOARD_AUTH_MODE:-tailscale}',
      'WARDBOARD_AUTH_MODE must default to tailscale',
    );
    assert.equal(
      byKey.get('WARDBOARD_SESSION_TTL_SECONDS'),
      '${WARDBOARD_SESSION_TTL_SECONDS:-1209600}',
      'WARDBOARD_SESSION_TTL_SECONDS must default to 1209600 so empty-string config errors cannot occur in oidc mode',
    );

    for (const key of [
      'WARDBOARD_GOOGLE_CLIENT_ID',
      'WARDBOARD_GOOGLE_CLIENT_SECRET',
      'WARDBOARD_APPLE_CLIENT_ID',
      'WARDBOARD_APPLE_TEAM_ID',
      'WARDBOARD_APPLE_KEY_ID',
      'WARDBOARD_APPLE_PRIVATE_KEY',
    ]) {
      assert.equal(
        byKey.get(key),
        `\${${key}:-}`,
        `${key} must pass through with an empty :- fallback and no hardcoded secret`,
      );
    }
  });
});

describe('.dockerignore', () => {
  it('dockerignore keeps fixtures, data and env out', () => {
    const entries = read('.dockerignore')
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line !== '' && !line.startsWith('#'));

    for (const required of [
      'node_modules',
      '**/node_modules',
      'fixtures/',
      'data/',
      '.env',
      '**/.env',
      '**/.env.*',
      '**/.DS_Store',
      'staging/',
      'coverage/',
      'apps/web/dist',
      'docs/',
    ]) {
      assert.ok(entries.includes(required), `.dockerignore must list ${required}`);
    }
  });

  it('dockerignore excludes fixtures directories at any depth', () => {
    const entries = read('.dockerignore')
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line !== '' && !line.startsWith('#'));

    const idx = entries.findIndex((line) => line === '**/fixtures/' || line === '**/fixtures');
    assert.notEqual(
      idx,
      -1,
      '.dockerignore must list **/fixtures/ so fixtures/ directories at any depth (e.g. packages/core/src/fixtures/) stay out of the image',
    );

    for (const line of entries.slice(idx + 1)) {
      assert.ok(
        !line.startsWith('!') || !line.includes('fixtures'),
        `a later "${line}" re-includes fixtures after the ${entries[idx]} exclusion`,
      );
    }
  });
});

describe('scripts (docker edge cases)', () => {
  const smoke = join(import.meta.dirname, 'docker-smoke.sh');
  const setup = join(import.meta.dirname, 'setup.sh');
  const dirs = [];

  afterEach(() => {
    while (dirs.length > 0) rmSync(dirs.pop(), { recursive: true, force: true });
  });

  /** Resolve a tool on the *current* test PATH (to seed the sandbox). */
  function toolPath(tool) {
    const result = spawnSync('/bin/sh', ['-c', `command -v ${tool}`], { encoding: 'utf8' });
    assert.equal(result.status, 0, `${tool} is not available in the test environment`);
    assert.ok(result.stdout.trim().length > 0, `${tool} is not available in the test environment`);
    return result.stdout.trim();
  }

  /**
   * A PATH that has the standard tools the scripts use — but deliberately no
   * `docker` — so the docker-missing branch runs deterministically.
   */
  function dockerlessPath(extraScripts = {}) {
    const bin = mkdtempSync(join(tmpdir(), 'wardboard-no-docker-'));
    dirs.push(bin);
    for (const tool of ['bash', 'sh', 'env', 'dirname', 'date']) {
      symlinkSync(toolPath(tool), join(bin, tool));
    }
    for (const [name, body] of Object.entries(extraScripts)) {
      writeFileSync(join(bin, name), body, { mode: 0o755 });
    }
    return bin;
  }

  it('docker-smoke.sh exits non-zero with a clear message when docker is missing', () => {
    const bin = dockerlessPath();
    assert.notEqual(
      spawnSync('/bin/sh', ['-c', 'command -v perl'], { env: { PATH: bin } }).status,
      0,
      'sandbox must omit perl',
    );
    const result = spawnSync(join(bin, 'bash'), [smoke], { encoding: 'utf8', env: { PATH: bin } });

    assert.notEqual(result.status, 0, `smoke must fail without docker: ${result.stdout}${result.stderr}`);
    const output = `${result.stdout}\n${result.stderr}`;
    assert.match(output, /docker/i, 'failure must name docker');
    assert.match(output, /OrbStack|Docker Engine/, 'failure must point at an install');
    // It must stop at the check, before doing any docker work.
    assert.doesNotMatch(output, /building image/i);
  });

  it('docker-smoke.sh exits non-zero with a clear message when the docker daemon is unreachable', () => {
    const log = join(mkdtempSync(join(tmpdir(), 'wardboard-docker-log-')), 'calls.txt');
    dirs.push(join(log, '..'));
    const fakeDocker = `#!/usr/bin/env bash\necho "$*" >> '${log}'\nif [ "$1" = "info" ]; then exit 1; fi\nexit 0\n`;
    const bin = dockerlessPath({ docker: fakeDocker });
    assert.notEqual(
      spawnSync('/bin/sh', ['-c', 'command -v perl'], { env: { PATH: bin } }).status,
      0,
      'sandbox must omit perl',
    );
    const result = spawnSync(join(bin, 'bash'), [smoke], { encoding: 'utf8', env: { PATH: bin } });

    assert.notEqual(result.status, 0, `smoke must fail when the daemon is down: ${result.stdout}${result.stderr}`);
    assert.ok(
      result.stderr.startsWith('docker smoke: Docker daemon is not reachable'),
      `unexpected stderr: ${result.stderr}`,
    );
    assert.match(result.stderr, /OrbStack|Docker/);
    assert.match(result.stderr, /cannot pass/i);
    const calls = readFileSync(log, 'utf8').split('\n').filter(Boolean);
    assert.ok(calls.some((c) => c.startsWith('info')), `docker info was never called: ${calls.join('|')}`);
    assert.ok(!calls.some((c) => c.startsWith('build')), `a build was attempted: ${calls.join('|')}`);

    // Also run with slot held and `date` present on PATH so a missing `docker info`
    // guard would actually reach `docker build` rather than aborting earlier.
    writeFileSync(log, '');
    const withSlot = spawnSync(join(bin, 'bash'), [smoke], {
      encoding: 'utf8',
      env: { PATH: bin, WARDBOARD_DOCKER_SLOT_HELD: '1' },
    });
    assert.notEqual(withSlot.status, 0);
    assert.ok(withSlot.stderr.startsWith('docker smoke: Docker daemon is not reachable'));
    const withSlotCalls = readFileSync(log, 'utf8').split('\n').filter(Boolean);
    assert.ok(withSlotCalls.some((c) => c.startsWith('info')), 'docker info was never called');
    assert.ok(!withSlotCalls.some((c) => c.startsWith('build')), `a build was attempted: ${withSlotCalls.join('|')}`);
  });

  it('setup.sh prints a Docker hint but stays non-fatal when docker is missing', () => {
    const fakePnpm = `#!/usr/bin/env bash\nif [ "$1" = "--version" ]; then echo '${pinnedPnpm}'; exit 0; fi\nexit 0\n`;
    const bin = dockerlessPath({ pnpm: fakePnpm });
    symlinkSync(toolPath('node'), join(bin, 'node'));

    const result = spawnSync(join(bin, 'bash'), [setup], { encoding: 'utf8', env: { PATH: bin } });

    assert.equal(result.status, 0, `setup.sh must not fail when docker is missing: ${result.stderr}`);
    const output = `${result.stdout}\n${result.stderr}`;
    assert.match(output, /Docker not found/);
    assert.match(output, /OrbStack/);
  });

  function smokeSandbox({ exportLines = [], signalOnBuild = '' } = {}) {
    const work = mkdtempSync(join(tmpdir(), 'wardboard-smoke-sandbox-'));
    dirs.push(work);
    const bin = join(work, 'bin');
    const log = join(work, 'docker.log');
    const counter = join(work, 'date.count');
    writeFileSync(counter, '0\n');
    const binTools = ['bash', 'sh', 'env', 'dirname', 'grep'];
    const result = spawnSync('/bin/sh', ['-c', `mkdir -p '${bin}'`]);
    assert.equal(result.status, 0);
    for (const tool of binTools) symlinkSync(toolPath(tool), join(bin, tool));

    // Monotonically incrementing fake clock so multiple `date +%s` calls for
    // IMAGE/NAME/VOLUME would visibly diverge if STAMP were not cached.
    writeFileSync(
      join(bin, 'date'),
      [
        '#!/usr/bin/env bash',
        `IFS= read -r n < '${counter}'`,
        'n=$((n + 1))',
        `echo "$n" > '${counter}'`,
        'echo $((1700000000 + n))',
        '',
      ].join('\n'),
      { mode: 0o755 },
    );
    writeFileSync(
      join(bin, 'docker'),
      [
        '#!/usr/bin/env bash',
        `echo "$*" >> '${log}'`,
        'case "$1" in',
        '  info) exit 0 ;;',
        `  build) ${signalOnBuild ? `kill -${signalOnBuild} "$PPID"` : ':'}; exit 0 ;;`,
        '  inspect) echo healthy; exit 0 ;;',
        '  port) echo 127.0.0.1:12345; exit 0 ;;',
        '  exec) if [ "${3:-}" = "id" ]; then echo 1000; fi; exit 0 ;;',
        '  export) exit 0 ;;',
        '  *) exit 0 ;;',
        'esac',
        '',
      ].join('\n'),
      { mode: 0o755 },
    );
    writeFileSync(
      join(bin, 'curl'),
      [
        '#!/usr/bin/env bash',
        'args="$*"',
        'case "$args" in',
        '  */api/health*) echo \'{"status":"ok"}\' ;;',
        '  *stranger@example.test*) printf "403" ;;',
        '  *smoke@example.test*) echo "<html>WardBoard</html>" ;;',
        '  *) printf "401" ;;',
        'esac',
        '',
      ].join('\n'),
      { mode: 0o755 },
    );
    writeFileSync(
      join(bin, 'tar'),
      ['#!/usr/bin/env bash', ...exportLines.map((line) => `echo '${line}'`), ''].join('\n'),
      { mode: 0o755 },
    );
    return { bin, log };
  }

  it('docker-smoke.sh uses one STAMP for IMAGE, NAME, and VOLUME and rejects tools/ in image', () => {
    const clean = smokeSandbox({ exportLines: ['app/apps/server/src/main.ts'] });
    const okRun = spawnSync(join(clean.bin, 'bash'), [smoke], {
      encoding: 'utf8',
      env: { PATH: clean.bin, WARDBOARD_DOCKER_SLOT_HELD: '1' },
    });
    assert.equal(okRun.status, 0, `${okRun.stdout}\n${okRun.stderr}`);
    assert.match(okRun.stdout, /no tools\/ in the image/);
    assert.match(okRun.stdout, /docker smoke: OK/);

    const calls = readFileSync(clean.log, 'utf8').split('\n').filter(Boolean);
    const buildLine = calls.find((c) => c.startsWith('build '));
    const volLine = calls.find((c) => c.startsWith('volume create '));
    const runLine = calls.find((c) => c.startsWith('run '));
    assert.ok(buildLine && volLine && runLine, `missing expected docker calls: ${calls.join(' | ')}`);
    const imageStamp = /-t wardboard:smoke-(\S+)/.exec(buildLine)?.[1];
    const volumeStamp = /^volume create wardboard-smoke-(\S+)/.exec(volLine)?.[1];
    const nameStamp = /--name wardboard-smoke-(\S+)/.exec(runLine)?.[1];
    assert.ok(imageStamp && volumeStamp && nameStamp, 'missing stamps in docker calls');
    assert.equal(imageStamp, volumeStamp, 'IMAGE and VOLUME must share the same STAMP');
    assert.equal(imageStamp, nameStamp, 'IMAGE and NAME must share the same STAMP');
    assert.match(
      runLine,
      /-e WARDBOARD_TRUST_IDENTITY_HEADERS_ON_NON_LOOPBACK=1\b/,
      'docker-smoke.sh must pass -e WARDBOARD_TRUST_IDENTITY_HEADERS_ON_NON_LOOPBACK=1 on docker run',
    );
    assert.ok(
      calls.some((c) => c === `rm -f -v wardboard-smoke-${imageStamp}-image`),
      `probe container cleanup must use docker rm -f -v to drop anonymous volumes: ${calls.join(' | ')}`,
    );

    const withTools = smokeSandbox({ exportLines: ['app/tools/collector/package.json'] });
    const badRun = spawnSync(join(withTools.bin, 'bash'), [smoke], {
      encoding: 'utf8',
      env: { PATH: withTools.bin, WARDBOARD_DOCKER_SLOT_HELD: '1' },
    });
    assert.notEqual(badRun.status, 0, 'smoke must fail when tools/ exists in the image');
    assert.match(badRun.stderr, /tools/i);

    for (const [label, leaked] of [
      ['.env', 'app/.env'],
      ['.env.local', 'app/docker/.env.local'],
      ['.DS_Store', 'app/.DS_Store'],
    ]) {
      const sb = smokeSandbox({ exportLines: ['app/apps/server/src/main.ts', leaked] });
      const res = spawnSync(join(sb.bin, 'bash'), [smoke], {
        encoding: 'utf8',
        env: { PATH: sb.bin, WARDBOARD_DOCKER_SLOT_HELD: '1' },
      });
      assert.notEqual(res.status, 0, `smoke must fail when ${label} exists in the image`);
      assert.match(res.stderr, new RegExp(label.replace('.', '\\.'), 'i'));
    }
  });

  it('docker-smoke.sh keeps set -euo pipefail, never sets +e, and removes probe with rm -f -v', () => {
    const active = read('scripts/docker-smoke.sh')
      .split('\n')
      .filter((line) => !line.trim().startsWith('#'))
      .join('\n');

    assert.match(active, /^\s*set -euo pipefail\s*$/m, 'docker-smoke.sh must enable set -euo pipefail');
    assert.doesNotMatch(active, /\bset\s+\+[A-Za-z]*e\b/, 'docker-smoke.sh must not disable errexit with set +e');
    assert.doesNotMatch(active, /\bset\s+\+o\s+errexit\b/, 'docker-smoke.sh must not disable errexit');
    assert.match(active, /docker rm -f -v "\$PROBE_NAME"/, 'probe cleanup must pass -f -v to docker rm');
  });

  it('docker-smoke.sh runs cleanup once and preserves exit code on INT and TERM', () => {
    for (const [sig, expectedCode] of [
      ['INT', 130],
      ['TERM', 143],
    ]) {
      const sb = smokeSandbox({ signalOnBuild: sig });
      const res = spawnSync(join(sb.bin, 'bash'), [smoke], {
        encoding: 'utf8',
        env: { PATH: sb.bin, WARDBOARD_DOCKER_SLOT_HELD: '1' },
      });
      assert.equal(res.status, expectedCode, `${sig}: expected exit ${expectedCode}, got ${res.status} (${res.stderr})`);
      const calls = readFileSync(sb.log, 'utf8').split('\n').filter(Boolean);
      const rmImageCalls = calls.filter((c) => c.startsWith('rmi '));
      const rmVolCalls = calls.filter((c) => c.startsWith('volume rm '));
      const rmContainerCalls = calls.filter((c) => c.startsWith('rm -f '));
      assert.equal(rmImageCalls.length, 1, `${sig}: expected cleanup to rmi once, got ${rmImageCalls.length}`);
      assert.equal(rmVolCalls.length, 1, `${sig}: expected cleanup to volume rm once, got ${rmVolCalls.length}`);
      assert.ok(rmContainerCalls.length >= 1, `${sig}: expected cleanup to rm container`);
    }
  });
});

describe('verify.sh docker smoke step', () => {
  it('verify.sh runs the docker smoke as an unconditional final step', () => {
    const lines = read('scripts/verify.sh').split('\n');
    const stepIdx = lines.map((l, i) => (/^step\s+"/.test(l) ? i : -1)).filter((i) => i !== -1);
    const last = stepIdx[stepIdx.length - 1];
    assert.match(lines[last], /^step\s+"docker smoke: \.\/scripts\/docker-smoke\.sh"\s*$/, 'last step must be the docker smoke');

    const rest = lines.slice(last + 1).filter((l) => l.trim() !== '' && !l.trim().startsWith('#'));
    assert.deepEqual(rest, ['./scripts/docker-smoke.sh'], 'the smoke must be the only command, exactly, after its step line');

    // Not nested in a conditional, case or function.
    const before = lines.slice(0, last).filter((l) => !l.trim().startsWith('#'));
    let depth = 0;
    for (const l of before) {
      if (/^\s*(if|case|while|for|until)\b/.test(l) || /\(\)\s*\{\s*$/.test(l) || /^\s*function\b/.test(l)) depth++;
      if (/^\s*(fi|esac|done)\b/.test(l) || /^\}/.test(l)) depth--;
    }
    assert.equal(depth, 0, 'the smoke step is inside an unclosed if/case/loop/function');

    const text = lines.filter((l) => !l.trim().startsWith('#')).join('\n');
    assert.doesNotMatch(text, /SKIP|NO_DOCKER/i, 'verify.sh must not reference a skip variable');
  });

  it('verify.sh contains no exit or return outside on_exit', () => {
    const lines = read('scripts/verify.sh').split('\n');
    const outsideOnExit = [];
    let inOnExit = false;
    for (const raw of lines) {
      const line = raw.replace(/#.*$/, '');
      if (!inOnExit && /^\s*on_exit\s*\(\)\s*\{/.test(line)) {
        inOnExit = true;
        continue;
      }
      if (inOnExit) {
        if (/^\s*\}\s*$/.test(line)) inOnExit = false;
        continue;
      }
      outsideOnExit.push(line);
    }
    assert.equal(inOnExit, false, 'on_exit() block was not closed');
    assert.doesNotMatch(
      outsideOnExit.join('\n'),
      /\b(?:exit|return)\b/,
      'verify.sh must not call exit or return outside on_exit',
    );
  });
});

