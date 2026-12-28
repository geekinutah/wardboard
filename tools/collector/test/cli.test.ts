import { spawn } from 'node:child_process';
import { constants, existsSync } from 'node:fs';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve as resolvePath } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CANARIES, FIXTURE_NAMES, startDirectoryServer, type DirectoryServer } from './support/directory-server.ts';
import { bundleDir, rawFixtureConfig, removeTemp, tempStaging, workDir } from './support/run.ts';

const CLI = new URL('../src/cli.ts', import.meta.url).pathname;
const SIGN_IN = 'Sign in to the directory in the browser window that opened, then press Enter here.';

type CliRun = { code: number | null; stdout: string; stderr: string };

/**
 * Runs the real `collect` entry point. When the sign-in prompt appears, it
 * either presses Enter or sends Ctrl-C (SIGINT).
 */
function runCli(
  args: string[],
  onPrompt: 'enter' | 'sigint' | 'enter-then-eof' | 'eof-at-prompt' | 'piped-enter-eof' = 'enter',
): Promise<CliRun> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI, ...args], { stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let prompted = false;
    if (onPrompt === 'piped-enter-eof') {
      child.stdin.end('\n');
    }
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk;
      if (!prompted && stdout.includes(SIGN_IN)) {
        prompted = true;
        if (onPrompt === 'enter') child.stdin.write('\n');
        else if (onPrompt === 'enter-then-eof') child.stdin.end('\n');
        else if (onPrompt === 'eof-at-prompt') child.stdin.end();
        else if (onPrompt === 'sigint') child.kill('SIGINT');
      }
    });
    child.stderr.on('data', (chunk: string) => (stderr += chunk));
    child.on('error', reject);
    child.on('close', (code) => {
      resolve({ code, stdout, stderr });
    });
  });
}

let server: DirectoryServer;
const temps: string[] = [];

async function staging(): Promise<string> {
  const dir = await tempStaging();
  temps.push(dir);
  return dir;
}

async function writeConfig(dir: string, edit: (raw: Record<string, unknown>) => void = () => undefined): Promise<string> {
  const raw = await rawFixtureConfig(server);
  edit(raw);
  const path = join(dir, 'config.json');
  await writeFile(path, JSON.stringify(raw));
  return path;
}

beforeEach(async () => {
  server = await startDirectoryServer();
});

afterEach(async () => {
  await server.close();
  for (const dir of temps.splice(0)) await removeTemp(dir);
});

describe('collect CLI', () => {
  it('the CLI prints counts, not names', async () => {
    const configDir = await staging();
    const dir = await staging();
    const config = await writeConfig(configDir);
    const run = await runCli(['--', '--staging', dir, '--config', config, '--headless']);
    expect(run.stderr).toBe('');
    expect(run.code).toBe(0);
    expect(run.stdout).toContain(SIGN_IN);
    expect(run.stdout).toContain(
      `Done. 8 portraits, 2 missing, 1 failed, 2 household images skipped. Bundle: ${bundleDir(dir)}`,
    );
    expect(run.stdout).toContain('Households 5 of 5');
    const output = run.stdout + run.stderr;
    for (const name of FIXTURE_NAMES) expect(output).not.toContain(name);
    for (const canary of CANARIES) expect(output).not.toContain(canary);
    expect(output).not.toContain(server.origin);

    // --cleanup through the CLI removes the collection.
    const cleaned = await runCli(['--staging', dir, '--cleanup']);
    expect(cleaned.code).toBe(0);
    expect(existsSync(workDir(dir))).toBe(false);
  });

  it('Ctrl-C at the sign-in prompt cancels with exit 1', async () => {
    const configDir = await staging();
    const dir = await staging();
    const config = await writeConfig(configDir);
    const run = await runCli(['--staging', dir, '--config', config, '--headless'], 'sigint');
    expect(run.code).toBe(1);
    expect(run.stdout).toContain(
      'Collection cancelled. Run again with --resume to continue or --cleanup to delete what was collected.',
    );
  });

  it('piped newline followed immediately by stdin EOF confirms sign-in and completes collection', async () => {
    const configDir = await staging();
    const dir1 = await staging();
    const dir2 = await staging();
    const dir3 = await staging();
    const config = await writeConfig(configDir);

    // Case 1: newline piped before prompt and stdin immediately closed (e.g. `printf "\n" | collect ...`).
    const piped = await runCli(['--staging', dir1, '--config', config, '--headless'], 'piped-enter-eof');
    expect(piped.stderr).toBe('');
    expect(piped.code).toBe(0);
    expect(piped.stdout).toContain('Done. 8 portraits');

    // Case 2: newline written at prompt followed immediately by stdin EOF.
    const atPrompt = await runCli(['--staging', dir2, '--config', config, '--headless'], 'enter-then-eof');
    expect(atPrompt.stderr).toBe('');
    expect(atPrompt.code).toBe(0);
    expect(atPrompt.stdout).toContain('Done. 8 portraits');

    // Case 3: EOF with no newline while waiting at sign-in prompt still cancels with exit 1.
    const eofCancel = await runCli(['--staging', dir3, '--config', config, '--headless'], 'eof-at-prompt');
    expect(eofCancel.code).toBe(1);
    expect(eofCancel.stdout).toContain('Collection cancelled.');
  });

  it('bad arguments, invalid config and refused staging exit 2', async () => {
    const configDir = await staging();
    const dir = await staging();

    const noStaging = await runCli(['--headless']);
    expect(noStaging.code).toBe(2);

    const both = await runCli(['--staging', dir, '--resume', '--cleanup']);
    expect(both.code).toBe(2);

    const unknown = await runCli(['--staging', dir, '--profile', 'x']);
    expect(unknown.code).toBe(2);

    const badConfig = await writeConfig(configDir, (raw) => {
      (raw.retries as Record<string, unknown>).image = 9;
    });
    const invalid = await runCli(['--staging', dir, '--config', badConfig, '--headless']);
    expect(invalid.code).toBe(2);
    expect(invalid.stdout + invalid.stderr).toContain('Invalid collector config: retries.image');

    await mkdir(join(dir, 'repo', '.git'), { recursive: true });
    const goodConfig = await writeConfig(configDir);
    const git = await runCli(['--staging', join(dir, 'repo', 'staging'), '--config', goodConfig, '--headless']);
    expect(git.code).toBe(2);
    expect(git.stdout + git.stderr).toContain('Choose a staging folder outside any Git repository.');
    expect(existsSync(join(dir, 'repo', 'staging'))).toBe(false);
    expect(existsSync(workDir(dir))).toBe(false);
    expect(server.requests).toEqual([]);
  });

  it('declares an executable wardboard-collector bin entry that runs cleanly', async () => {
    const pkgPath = new URL('../package.json', import.meta.url).pathname;
    const pkg = JSON.parse(await readFile(pkgPath, 'utf8')) as { bin?: Record<string, string> };
    expect(pkg.bin?.['wardboard-collector']).toBe('./src/cli.ts');

    const binPath = resolvePath(pkgPath, '..', pkg.bin?.['wardboard-collector'] ?? '');
    const source = await readFile(binPath, 'utf8');
    expect(source.startsWith('#!/usr/bin/env node\n')).toBe(true);
    await expect(access(binPath, constants.X_OK)).resolves.toBeUndefined();

    const configDir = await staging();
    const dir = await staging();
    const config = await writeConfig(configDir);
    const run = await new Promise<CliRun>((resolve, reject) => {
      const child = spawn(binPath, ['--staging', dir, '--config', config, '--headless'], {
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      let stdout = '';
      let stderr = '';
      let prompted = false;
      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', (chunk: string) => {
        stdout += chunk;
        if (!prompted && stdout.includes(SIGN_IN)) {
          prompted = true;
          child.stdin.write('\n');
        }
      });
      child.stderr.on('data', (chunk: string) => (stderr += chunk));
      child.on('error', reject);
      child.on('close', (code) => {
        resolve({ code, stdout, stderr });
      });
    });

    expect(run.stderr).toBe('');
    expect(run.code).toBe(0);
    expect(run.stdout).toContain(`Done. 8 portraits, 2 missing, 1 failed, 2 household images skipped. Bundle: ${bundleDir(dir)}`);
  });
});
