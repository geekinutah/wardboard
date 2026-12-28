import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  checkRepositoryLedger,
  parseBacklogRows,
  parseContractMayChange,
  parseStatusRows,
  scopesOverlap,
} from './ledger-check.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const tempDirs = [];

function createTempRepo() {
  const root = mkdtempSync(join(tmpdir(), 'wardboard-ledger-check-'));
  tempDirs.push(root);
  mkdirSync(join(root, 'docs/tasks/backlog'), { recursive: true });
  mkdirSync(join(root, 'docs/tasks/evidence'), { recursive: true });
  return root;
}

function writeRepoFile(root, relPath, content) {
  const fullPath = join(root, relPath);
  mkdirSync(dirname(fullPath), { recursive: true });
  writeFileSync(fullPath, content, 'utf8');
}

function makeStatusDoc(rows) {
  const header = [
    '# Task status',
    '',
    '| Task | Title | Milestone | State | Rounds | Human checks pending |',
    '|---|---|---|---|---|---|',
  ];
  return [...header, ...rows, ''].join('\n');
}

function makeBacklogDoc(rows) {
  const header = [
    '# Engineering backlog',
    '',
    '| ID | Priority | Area | State | Finding |',
    '|---|---|---|---|---|',
  ];
  return [...header, ...rows, ''].join('\n');
}

function makeContract({ title = 'Sample', mayChange = ['`scripts/foo.mjs`'] } = {}) {
  const bullets = mayChange.map((entry) => `- ${entry}`);
  return [
    `# ${title}`,
    '',
    '## Goal',
    'Sample goal.',
    '',
    '## Scope',
    'May change:',
    ...bullets,
    '',
    'Must not change:',
    '- anything else',
    '',
  ].join('\n');
}

function makeBacklogItem({ id = 'B-001', priority = 'P2', area = 'tooling', state = 'candidate', sections = ['Finding', 'Risk', 'Direction', 'Evidence'] } = {}) {
  const body = sections.map((name) => `## ${name}\n\nDetails for ${name.toLowerCase()}.\n`).join('\n');
  return [
    `# ${id}: Sample item`,
    '',
    `**Priority:** ${priority}  `,
    `**Area:** ${area}  `,
    `**State:** ${state}  `,
    '**Found:** 2026-12-28  ',
    '**Promoted to:** —',
    '',
    body,
  ].join('\n');
}

function seedMinimalValidRepo(root) {
  writeRepoFile(
    root,
    'docs/tasks/STATUS.md',
    makeStatusDoc([
      '| T-122 | Sample done | — | done | 1 | none |',
      '| T-123 | Sample active | — | in progress | 0 | none |',
    ]),
  );
  writeRepoFile(root, 'docs/tasks/T-122-sample-done.md', makeContract({ title: 'T-122: Sample done', mayChange: ['`scripts/a.mjs`'] }));
  writeRepoFile(root, 'docs/tasks/T-123-sample-active.md', makeContract({ title: 'T-123: Sample active', mayChange: ['`scripts/b.mjs`'] }));
  writeRepoFile(
    root,
    'docs/tasks/evidence/T-122.md',
    '# Independent verification, round 1 (Codex, gpt-6.1-sol): PASS\n\nAll checks passed.\n',
  );
  writeRepoFile(
    root,
    'docs/tasks/BACKLOG.md',
    makeBacklogDoc(['| B-001 | P2 | tooling | candidate | Sample finding |']),
  );
  writeRepoFile(root, 'docs/tasks/backlog/B-001-sample-item.md', makeBacklogItem());
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop(), { recursive: true, force: true });
  }
});

describe('ledger-check', () => {
  it('passes on the live WardBoard repository', () => {
    const result = checkRepositoryLedger(REPO_ROOT);
    assert.equal(result.ok, true, `Expected live repo to pass, got errors:\n${result.errors.join('\n')}`);
    assert.deepEqual(result.errors, []);
  });

  it('detects duplicate STATUS IDs and missing contract files', () => {
    const root = createTempRepo();
    seedMinimalValidRepo(root);
    writeRepoFile(
      root,
      'docs/tasks/STATUS.md',
      makeStatusDoc([
        '| T-122 | Sample done | — | done | 1 | none |',
        '| T-122 | Duplicate done | — | done | 1 | none |',
        '| T-123 | Missing contract | — | todo | 0 | none |',
      ]),
    );
    rmSync(join(root, 'docs/tasks/T-123-sample-active.md'));
    writeRepoFile(root, 'docs/tasks/T-124-orphan.md', makeContract({ title: 'T-124: Orphan' }));

    const result = checkRepositoryLedger(root);
    assert.equal(result.ok, false);
    assert.ok(result.errors.some((e) => /duplicate.*T-122/i.test(e)), `Expected duplicate T-122 error, got: ${result.errors.join('; ')}`);
    assert.ok(result.errors.some((e) => /T-123.*missing|missing.*T-123/i.test(e)), `Expected missing T-123 contract error, got: ${result.errors.join('; ')}`);
    assert.ok(result.errors.some((e) => /T-124.*not in STATUS|orphan.*T-124/i.test(e)), `Expected orphan T-124 error, got: ${result.errors.join('; ')}`);
  });

  it('enforces strict PASS evidence heading and round match for T-122+', () => {
    // Missing evidence file
    const missingRoot = createTempRepo();
    seedMinimalValidRepo(missingRoot);
    rmSync(join(missingRoot, 'docs/tasks/evidence/T-122.md'));
    const missingRes = checkRepositoryLedger(missingRoot);
    assert.equal(missingRes.ok, false);
    assert.ok(missingRes.errors.some((e) => /T-122.*evidence/i.test(e)));

    // Multi-round ending in FAIL
    const failRoot = createTempRepo();
    seedMinimalValidRepo(failRoot);
    writeRepoFile(
      failRoot,
      'docs/tasks/STATUS.md',
      makeStatusDoc([
        '| T-122 | Sample done | — | done | 2 | none |',
        '| T-123 | Sample active | — | in progress | 0 | none |',
      ]),
    );
    writeRepoFile(
      failRoot,
      'docs/tasks/evidence/T-122.md',
      [
        '# Independent verification, round 1 (Codex, gpt-6.1-sol): PASS',
        'Round 1 passed.',
        '# Independent verification, round 2 (Codex, gpt-6.1-sol): FAIL',
        'Round 2 failed.',
      ].join('\n'),
    );
    const failRes = checkRepositoryLedger(failRoot);
    assert.equal(failRes.ok, false);
    assert.ok(failRes.errors.some((e) => /T-122.*PASS/i.test(e)), `Expected FAIL verdict error, got: ${failRes.errors.join('; ')}`);

    // Multi-round ending in BLOCKED
    const blockedRoot = createTempRepo();
    seedMinimalValidRepo(blockedRoot);
    writeRepoFile(
      blockedRoot,
      'docs/tasks/evidence/T-122.md',
      '# Independent verification, round 1 (Codex, gpt-6.1-sol): BLOCKED\n',
    );
    const blockedRes = checkRepositoryLedger(blockedRoot);
    assert.equal(blockedRes.ok, false);
    assert.ok(blockedRes.errors.some((e) => /T-122.*PASS/i.test(e)));

    // Round mismatch (heading round 1, STATUS rounds 2)
    const mismatchRoot = createTempRepo();
    seedMinimalValidRepo(mismatchRoot);
    writeRepoFile(
      mismatchRoot,
      'docs/tasks/STATUS.md',
      makeStatusDoc([
        '| T-122 | Sample done | — | done | 2 | none |',
        '| T-123 | Sample active | — | in progress | 0 | none |',
      ]),
    );
    const mismatchRes = checkRepositoryLedger(mismatchRoot);
    assert.equal(mismatchRes.ok, false);
    assert.ok(mismatchRes.errors.some((e) => /T-122.*round/i.test(e)), `Expected round mismatch error, got: ${mismatchRes.errors.join('; ')}`);

    // Multi-round where round 1 is FAIL and round 2 is PASS (STATUS Rounds = 2) -> must pass
    const multiPassRoot = createTempRepo();
    seedMinimalValidRepo(multiPassRoot);
    writeRepoFile(
      multiPassRoot,
      'docs/tasks/STATUS.md',
      makeStatusDoc([
        '| T-122 | Sample done | — | done | 2 | none |',
        '| T-123 | Sample active | — | in progress | 0 | none |',
      ]),
    );
    writeRepoFile(
      multiPassRoot,
      'docs/tasks/evidence/T-122.md',
      [
        '# Independent verification, round 1 (Antigravity, Gemini Helium (High)): FAIL',
        'Found an issue.',
        '# Independent verification, round 2 (Antigravity, Gemini Helium (High)): PASS',
        'Verified fixed.',
      ].join('\n'),
    );
    const multiPassRes = checkRepositoryLedger(multiPassRoot);
    assert.equal(multiPassRes.ok, true, `Expected multi-round PASS to succeed, got: ${multiPassRes.errors.join('\n')}`);
  });

  it('detects BACKLOG index/file drift, orphans, and missing template sections', () => {
    const root = createTempRepo();
    seedMinimalValidRepo(root);
    writeRepoFile(
      root,
      'docs/tasks/BACKLOG.md',
      makeBacklogDoc([
        '| B-001 | P1 | tooling | accepted | Mismatched priority and state |',
        '| B-002 | P2 | tooling | candidate | Missing file |',
        '| B-003 | P2 | tooling | candidate | Missing Evidence section |',
        '| B-004 | P9 | tooling | bogus | Invalid priority and state |',
      ]),
    );
    writeRepoFile(
      root,
      'docs/tasks/backlog/B-003-missing-evidence.md',
      makeBacklogItem({ id: 'B-003', sections: ['Finding', 'Risk', 'Direction'] }),
    );
    writeRepoFile(root, 'docs/tasks/backlog/B-004-invalid.md', makeBacklogItem({ id: 'B-004', priority: 'P9', state: 'bogus' }));
    writeRepoFile(root, 'docs/tasks/backlog/B-005-orphan.md', makeBacklogItem({ id: 'B-005' }));

    const result = checkRepositoryLedger(root);
    assert.equal(result.ok, false);
    assert.ok(result.errors.some((e) => /B-001.*priority/i.test(e)), `Expected B-001 priority error, got: ${result.errors.join('; ')}`);
    assert.ok(result.errors.some((e) => /B-001.*state/i.test(e)), `Expected B-001 state error, got: ${result.errors.join('; ')}`);
    assert.ok(result.errors.some((e) => /B-002.*missing/i.test(e)), `Expected B-002 missing file error, got: ${result.errors.join('; ')}`);
    assert.ok(result.errors.some((e) => /B-003.*Evidence/i.test(e)), `Expected B-003 missing Evidence error, got: ${result.errors.join('; ')}`);
    assert.ok(result.errors.some((e) => /B-004.*priority/i.test(e)), `Expected B-004 invalid priority error, got: ${result.errors.join('; ')}`);
    assert.ok(result.errors.some((e) => /B-004.*state/i.test(e)), `Expected B-004 invalid state error, got: ${result.errors.join('; ')}`);
    assert.ok(result.errors.some((e) => /B-005.*orphan|B-005.*not in BACKLOG/i.test(e)), `Expected B-005 orphan error, got: ${result.errors.join('; ')}`);
  });

  it('detects overlapping file scopes across active in-progress/verifying tasks', () => {
    // Identical file overlap between in progress and verifying
    const sameRoot = createTempRepo();
    seedMinimalValidRepo(sameRoot);
    writeRepoFile(
      sameRoot,
      'docs/tasks/STATUS.md',
      makeStatusDoc([
        '| T-122 | Active A | — | in progress | 0 | none |',
        '| T-123 | Active B | — | verifying | 1 | none |',
      ]),
    );
    writeRepoFile(sameRoot, 'docs/tasks/T-122-sample-done.md', makeContract({ title: 'T-122', mayChange: ['`scripts/verify.sh`'] }));
    writeRepoFile(sameRoot, 'docs/tasks/T-123-sample-active.md', makeContract({ title: 'T-123', mayChange: ['`scripts/verify.sh`'] }));
    const sameRes = checkRepositoryLedger(sameRoot);
    assert.equal(sameRes.ok, false);
    assert.ok(sameRes.errors.some((e) => /T-122/.test(e) && /T-123/.test(e) && /scripts\/verify\.sh/.test(e)));

    // Glob/directory prefix overlap
    const globRoot = createTempRepo();
    seedMinimalValidRepo(globRoot);
    writeRepoFile(
      globRoot,
      'docs/tasks/STATUS.md',
      makeStatusDoc([
        '| T-122 | Active A | — | in progress | 0 | none |',
        '| T-123 | Active B | — | in progress | 0 | none |',
      ]),
    );
    writeRepoFile(globRoot, 'docs/tasks/T-122-sample-done.md', makeContract({ title: 'T-122', mayChange: ['`apps/web/e2e/**`'] }));
    writeRepoFile(globRoot, 'docs/tasks/T-123-sample-active.md', makeContract({ title: 'T-123', mayChange: ['`apps/web/e2e/smoke.spec.ts`'] }));
    const globRes = checkRepositoryLedger(globRoot);
    assert.equal(globRes.ok, false);
    assert.ok(globRes.errors.some((e) => /T-122/.test(e) && /T-123/.test(e) && /overlap/i.test(e)));

    // Passes when active scopes are disjoint
    const disjointRoot = createTempRepo();
    seedMinimalValidRepo(disjointRoot);
    writeRepoFile(
      disjointRoot,
      'docs/tasks/STATUS.md',
      makeStatusDoc([
        '| T-122 | Active A | — | in progress | 0 | none |',
        '| T-123 | Active B | — | verifying | 1 | none |',
      ]),
    );
    writeRepoFile(disjointRoot, 'docs/tasks/T-122-sample-done.md', makeContract({ title: 'T-122', mayChange: ['`scripts/a.mjs` (new)'] }));
    writeRepoFile(disjointRoot, 'docs/tasks/T-123-sample-active.md', makeContract({ title: 'T-123', mayChange: ['`scripts/b.mjs` — description'] }));
    const disjointRes = checkRepositoryLedger(disjointRoot);
    assert.equal(disjointRes.ok, true, `Expected disjoint active scopes to pass, got: ${disjointRes.errors.join('\n')}`);

    // Passes when one overlapping task is done
    const doneRoot = createTempRepo();
    seedMinimalValidRepo(doneRoot);
    writeRepoFile(doneRoot, 'docs/tasks/T-122-sample-done.md', makeContract({ title: 'T-122', mayChange: ['`scripts/verify.sh`'] }));
    writeRepoFile(doneRoot, 'docs/tasks/T-123-sample-active.md', makeContract({ title: 'T-123', mayChange: ['`scripts/verify.sh`'] }));
    const doneRes = checkRepositoryLedger(doneRoot);
    assert.equal(doneRes.ok, true, `Expected overlap with done task to pass, got: ${doneRes.errors.join('\n')}`);
  });

  it('ignores non-overlapping prefix lookalikes', () => {
    assert.equal(scopesOverlap('apps/web/src/a', 'apps/web/src/ab'), false);
    assert.equal(scopesOverlap('apps/web/src/ab', 'apps/web/src/a'), false);
    assert.equal(scopesOverlap('apps/web/src/a/', 'apps/web/src/ab/file.ts'), false);
    assert.equal(scopesOverlap('apps/web/e2e/**', 'apps/web/e2e/smoke.spec.ts'), true);
    assert.equal(scopesOverlap('apps/web/e2e/', 'apps/web/e2e/nested/file.ts'), true);
  });

  it('parses May change bullets with annotations, descriptions, and globs', () => {
    const contract = makeContract({
      mayChange: [
        '`scripts/foo.mjs` (new)',
        '`scripts/bar.mjs` — update helper behavior',
        '`apps/web/e2e/**` (all e2e files)',
        '`apps/web/e2e/*.spec.ts` (update imports to `./support/e2e-test.ts`)',
        '`docs/agents/controller.md/`',
      ],
    });
    assert.deepEqual(parseContractMayChange(contract), [
      'scripts/foo.mjs',
      'scripts/bar.mjs',
      'apps/web/e2e',
      'apps/web/e2e',
      'docs/agents/controller.md',
    ]);
  });

  it('parses STATUS.md and BACKLOG.md table rows cleanly', () => {
    const statusRows = parseStatusRows(
      makeStatusDoc(['| T-124 | Ledger check | — (agent infra) | in progress | 0 | none |']),
    );
    assert.equal(statusRows.length, 1);
    assert.equal(statusRows[0].id, 'T-124');
    assert.equal(statusRows[0].taskNumber, 124);
    assert.equal(statusRows[0].state, 'in progress');
    assert.equal(statusRows[0].rounds, 0);

    const backlogRows = parseBacklogRows(
      makeBacklogDoc(['| B-042 | P1 | server / web | resolved | Sample finding |']),
    );
    assert.equal(backlogRows.length, 1);
    assert.equal(backlogRows[0].id, 'B-042');
    assert.equal(backlogRows[0].priority, 'P1');
    assert.equal(backlogRows[0].state, 'resolved');
  });

  it('rejects invalid STATUS state/rounds and failing historical evidence files', () => {
    const root = createTempRepo();
    seedMinimalValidRepo(root);
    writeRepoFile(
      root,
      'docs/tasks/STATUS.md',
      makeStatusDoc([
        '| T-114 | Historical done | — | done | 1 | none |',
        '| T-123 | Invalid state | — | paused | abc | none |',
      ]),
    );
    writeRepoFile(root, 'docs/tasks/T-114-historical.md', makeContract({ title: 'T-114' }));
    writeRepoFile(root, 'docs/tasks/evidence/T-114.md', '# Verifier report, round 1: FAIL\n');

    const result = checkRepositoryLedger(root);
    assert.equal(result.ok, false);
    assert.ok(result.errors.some((e) => /T-114.*passing verifier/i.test(e)), `Expected T-114 historical failure error, got: ${result.errors.join('; ')}`);
    assert.ok(result.errors.some((e) => /T-123.*state/i.test(e)), `Expected T-123 invalid state error, got: ${result.errors.join('; ')}`);
    assert.ok(result.errors.some((e) => /T-123.*rounds/i.test(e)), `Expected T-123 invalid rounds error, got: ${result.errors.join('; ')}`);
  });
});
