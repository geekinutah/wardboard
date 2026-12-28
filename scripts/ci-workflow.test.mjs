import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';

const workflowPath = join(import.meta.dirname, '..', '.github', 'workflows', 'ci.yml');

// Top-level `on:` triggers, accepting the block-mapping, list, and inline-list forms.
function triggers(text) {
  const lines = text.split('\n');
  const start = lines.findIndex((line) => /^["']?on["']?\s*:/.test(line));
  if (start === -1) return [];
  const inline = lines[start].replace(/^["']?on["']?\s*:/, '').trim();
  if (inline) return inline.replace(/[[\]]/g, '').split(',').map((t) => t.trim()).filter(Boolean);
  const found = [];
  for (const line of lines.slice(start + 1)) {
    if (/^\S/.test(line)) break;
    const match = /^\s{2}(?:-\s*)?([A-Za-z_]+)\s*:?\s*$/.exec(line) ?? /^\s{2}([A-Za-z_]+)\s*:/.exec(line);
    if (match) found.push(match[1]);
  }
  return found;
}

describe('ci workflow', () => {
  const text = readFileSync(workflowPath, 'utf8');

  it('ci workflow runs setup and verify', () => {
    assert.match(text, /^\s+run:\s*\.\/scripts\/setup\.sh\s*$/m);
    assert.match(text, /^\s+run:\s*\.\/scripts\/verify\.sh\s*$/m);
    assert.ok(text.indexOf('scripts/setup.sh') < text.indexOf('scripts/verify.sh'), 'setup runs before verify');
  });

  it('ci workflow reads the Node version from .node-version', () => {
    assert.match(text, /node-version-file:\s*['"]?\.node-version['"]?/);
    assert.match(text, /uses:\s*actions\/setup-node@/);
    assert.match(text, /uses:\s*pnpm\/action-setup@/);
  });

  it('ci workflow triggers on push and pull_request', () => {
    const on = triggers(text);
    assert.ok(on.includes('push'), `triggers: ${on.join(', ')}`);
    assert.ok(on.includes('pull_request'), `triggers: ${on.join(', ')}`);
  });

  it('ci workflow uses no secrets', () => {
    assert.doesNotMatch(text, /secrets\./);
  });

  it('ci workflow runs the docker smoke only through verify.sh', () => {
    assert.doesNotMatch(text, /^\s{2}docker-smoke\s*:/m, 'no docker-smoke job');
    assert.doesNotMatch(text, /docker-smoke\.sh/, 'the workflow must not call docker-smoke.sh directly');
    assert.match(text, /^\s+run:\s*\.\/scripts\/verify\.sh\s*$/m);
  });

  it('ci workflow defines top-level concurrency with cancel-in-progress', () => {
    const lines = text.split('\n');
    const start = lines.findIndex((line) => /^concurrency\s*:/.test(line));
    assert.notEqual(start, -1, 'top-level concurrency block is required');
    let end = start + 1;
    while (end < lines.length && !/^\S/.test(lines[end])) end += 1;
    const block = lines.slice(start, end).join('\n');
    assert.match(block, /^\s+group:\s*ci-\$\{\{\s*github\.ref\s*\}\}\s*$/m);
    assert.match(block, /^\s+cancel-in-progress:\s*true\s*$/m);
  });

  it('ci workflow sets timeout-minutes on the verify job', () => {
    const lines = text.split('\n');
    const start = lines.findIndex((line) => /^\s{2}verify\s*:/.test(line));
    assert.notEqual(start, -1, 'verify job exists');
    let end = start + 1;
    while (end < lines.length && !/^\s{0,2}\S/.test(lines[end])) end += 1;
    const job = lines.slice(start, end).join('\n');
    const match = /^\s{4}timeout-minutes:\s*(\d+)\s*$/m.exec(job);
    assert.ok(match !== null && Number(match[1]) > 0, 'verify job must set positive timeout-minutes');
  });

  it('ci workflow caches Playwright browsers before setup keyed on pnpm-lock.yaml', () => {
    const lines = text.split('\n');
    const cacheLine = lines.findIndex((line) => /^\s+uses:\s*actions\/cache@v4\s*$/.test(line));
    const setupLine = lines.findIndex((line) => /^\s+run:\s*\.\/scripts\/setup\.sh\s*$/.test(line));
    assert.notEqual(cacheLine, -1, 'actions/cache@v4 step is required');
    assert.ok(cacheLine < setupLine, 'Playwright cache step must run before ./scripts/setup.sh');

    let start = cacheLine;
    while (start > 0 && !/^\s+-\s/.test(lines[start])) start -= 1;
    let end = cacheLine + 1;
    while (end < lines.length && !/^\s+-\s/.test(lines[end])) end += 1;
    const step = lines.slice(start, end).join('\n');
    assert.match(step, /^\s+path:\s*~\/\.cache\/ms-playwright\s*$/m);
    assert.match(
      step,
      /^\s+key:\s*\$\{\{\s*runner\.os\s*\}\}-playwright-\$\{\{\s*hashFiles\('pnpm-lock\.yaml'\)\s*\}\}\s*$/m,
    );
  });
});
