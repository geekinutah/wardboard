#!/usr/bin/env node
// Automated ledger, evidence, and active-claim file-scope check.
// Zero dependencies, pure Node ESM. Run via `node scripts/ledger-check.mjs`.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const VALID_STATUS_STATES = new Set(['todo', 'in progress', 'verifying', 'done', 'blocked']);
const ACTIVE_STATUS_STATES = new Set(['in progress', 'verifying']);
const VALID_BACKLOG_PRIORITIES = new Set(['P0', 'P1', 'P2', 'P3']);
const VALID_BACKLOG_STATES = new Set(['candidate', 'accepted', 'resolved', 'declined']);
const REQUIRED_BACKLOG_SECTIONS = ['Finding', 'Risk', 'Direction', 'Evidence'];
const STRICT_EVIDENCE_MIN_TASK = 122;

const CANONICAL_VERIFICATION_HEADING_RE =
  /^# Independent verification, round (\d+) \(([^,]+),\s*(.+)\): (PASS|FAIL|BLOCKED)[ \t]*$/gm;
const HISTORICAL_VERIFIER_HEADING_RE =
  /^#{1,2}\s+(?:Round\s+\d+\s*[:—-]\s*(?:Independent\s+)?Verifier|Verifier\s+report\b).*$/gim;
const HISTORICAL_RESULT_PASS_RE = /^#{0,3}\s*Result:\s*PASS\b/im;
const HISTORICAL_RESULT_FAIL_RE = /^#{0,3}\s*Result:\s*(?:FAIL|BLOCKED)\b/im;
const CONTRACT_FILE_RE = /^(T-\d+)-.+\.md$/;
const BACKLOG_FILE_RE = /^(B-\d+)-.+\.md$/;

function splitTableRow(line) {
  const trimmed = line.trim();
  if (!trimmed.startsWith('|')) return null;
  const withoutLeading = trimmed.slice(1);
  const withoutTrailing = withoutLeading.endsWith('|') ? withoutLeading.slice(0, -1) : withoutLeading;
  return withoutTrailing.split('|').map((cell) => cell.trim());
}

/**
 * Parse task rows from `docs/tasks/STATUS.md`.
 */
export function parseStatusRows(markdown) {
  if (typeof markdown !== 'string') return [];
  const rows = [];
  for (const line of markdown.split(/\r?\n/)) {
    const cells = splitTableRow(line);
    if (!cells || cells.length < 5) continue;
    const id = cells[0];
    if (!/^T-\d+$/.test(id)) continue;
    const roundsRaw = cells[4];
    rows.push({
      id,
      taskNumber: Number(id.slice(2)),
      title: cells[1],
      milestone: cells[2],
      state: cells[3],
      roundsRaw,
      rounds: /^\d+$/.test(roundsRaw) ? Number(roundsRaw) : null,
      humanChecks: cells[5] ?? '',
    });
  }
  return rows;
}

/**
 * Parse index rows from `docs/tasks/BACKLOG.md`.
 */
export function parseBacklogRows(markdown) {
  if (typeof markdown !== 'string') return [];
  const rows = [];
  for (const line of markdown.split(/\r?\n/)) {
    const cells = splitTableRow(line);
    if (!cells || cells.length < 5) continue;
    const id = cells[0];
    if (!/^B-\d+$/.test(id)) continue;
    rows.push({
      id,
      priority: cells[1],
      area: cells[2],
      state: cells[3],
      finding: cells[4],
    });
  }
  return rows;
}

function normalizeScopePath(rawPath) {
  if (typeof rawPath !== 'string') return '';
  let value = rawPath.trim().replaceAll('\\', '/');
  if (value === '') return '';
  value = value.replace(/^\.\//, '');
  value = value.replace(/\s+\([^)]*\)\s*$/, '');
  value = value.replace(/\/+$/, '');
  if (value === '') return '';

  const segments = value.split('/');
  const literalSegments = [];
  let sawWildcard = false;
  for (const segment of segments) {
    if (segment === '') continue;
    if (/[*?[]/.test(segment)) {
      sawWildcard = true;
      break;
    }
    literalSegments.push(segment);
  }
  if (literalSegments.length === 0) {
    return sawWildcard ? '.' : '';
  }
  return literalSegments.join('/');
}

/**
 * Parse and normalize paths listed under `## Scope` -> `May change:` in a task contract.
 */
export function parseContractMayChange(markdown) {
  if (typeof markdown !== 'string') return [];
  const scopeMatch = /^## Scope[ \t]*\r?\n([\s\S]*?)(?=^## |(?![\s\S]))/m.exec(markdown);
  const scopeSection = scopeMatch ? scopeMatch[1] : '';
  if (scopeSection === '') return [];

  const lines = scopeSection.split(/\r?\n/);
  let inMayChange = false;
  const paths = [];

  for (const line of lines) {
    if (!inMayChange) {
      if (/^May change:[ \t]*$/i.test(line.trim())) {
        inMayChange = true;
      }
      continue;
    }

    const trimmed = line.trim();
    if (trimmed === '') continue;
    if (/^(?:Must not change:|New dependencies|## )/i.test(trimmed)) break;

    const bulletMatch = /^[-*][ \t]+(.+)$/.exec(trimmed);
    if (!bulletMatch) break;

    const body = bulletMatch[1].trim();
    const backtickMatch = /^`([^`]+)`/.exec(body);
    const rawPath = backtickMatch
      ? backtickMatch[1]
      : body
          .replace(/\s+\([^)]*\).*$/, '')
          .replace(/\s+[—–-]\s+.*$/, '')
          .trim();

    const normalized = normalizeScopePath(rawPath);
    if (normalized !== '') {
      paths.push(normalized);
    }
  }

  return paths;
}

/**
 * Returns true if two file/directory scope paths overlap (identical path or
 * one directory/glob prefix contains the other on a path-segment boundary).
 */
export function scopesOverlap(pathA, pathB) {
  const a = normalizeScopePath(pathA);
  const b = normalizeScopePath(pathB);
  if (a === '' || b === '') return false;
  if (a === '.' || b === '.') return true;
  if (a === b) return true;
  return a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
}

function indexFilesById(dirPath, pattern) {
  const byId = new Map();
  const duplicates = [];
  for (const name of readdirSync(dirPath).sort()) {
    const match = pattern.exec(name);
    if (!match) continue;
    const id = match[1];
    if (byId.has(id)) {
      duplicates.push({ id, files: [byId.get(id), name] });
    } else {
      byId.set(id, name);
    }
  }
  return { byId, duplicates };
}

function extractCanonicalVerifications(content) {
  const matches = [];
  for (const match of content.matchAll(CANONICAL_VERIFICATION_HEADING_RE)) {
    matches.push({
      round: Number(match[1]),
      harness: match[2].trim(),
      model: match[3].trim(),
      verdict: match[4],
      raw: match[0],
    });
  }
  return matches;
}

function hasHistoricalPassingVerification(content) {
  const headings = [...content.matchAll(HISTORICAL_VERIFIER_HEADING_RE)];
  if (headings.length === 0) return false;
  const last = headings[headings.length - 1];
  const headingText = last[0];
  if (/\bPASS\b[ \t]*$/i.test(headingText)) return true;
  if (/\b(?:FAIL|BLOCKED)\b[ \t]*$/i.test(headingText)) return false;

  const sectionStart = (last.index ?? 0) + headingText.length;
  const rest = content.slice(sectionStart);
  const nextHeading = /^#{1,2}\s+/m.exec(rest);
  const sectionBody = nextHeading ? rest.slice(0, nextHeading.index) : rest;
  if (HISTORICAL_RESULT_FAIL_RE.test(sectionBody)) return false;
  return HISTORICAL_RESULT_PASS_RE.test(sectionBody);
}

function checkStatusAndEvidence({ tasksDir, evidenceDir, errors }) {
  const statusPath = join(tasksDir, 'STATUS.md');
  if (!existsSync(statusPath)) {
    errors.push('Missing docs/tasks/STATUS.md');
    return [];
  }

  const statusRows = parseStatusRows(readFileSync(statusPath, 'utf8'));
  const { byId: contractsById, duplicates: duplicateContracts } = indexFilesById(tasksDir, CONTRACT_FILE_RE);
  for (const dup of duplicateContracts) {
    errors.push(`Duplicate contract files for ${dup.id}: ${dup.files.join(', ')}`);
  }

  const seenStatusIds = new Set();
  for (const row of statusRows) {
    if (seenStatusIds.has(row.id)) {
      errors.push(`Duplicate STATUS.md row for ${row.id}`);
    }
    seenStatusIds.add(row.id);

    if (!VALID_STATUS_STATES.has(row.state)) {
      errors.push(`${row.id}: invalid STATUS.md state "${row.state}"`);
    }
    if (row.rounds === null) {
      errors.push(`${row.id}: invalid STATUS.md rounds value "${row.roundsRaw}"`);
    }
    if (!contractsById.has(row.id)) {
      errors.push(`${row.id}: missing matching task contract file docs/tasks/${row.id}-*.md`);
    }

    if (row.state === 'done') {
      const evidencePath = join(evidenceDir, `${row.id}.md`);
      if (!existsSync(evidencePath)) {
        errors.push(`${row.id}: done task is missing evidence file docs/tasks/evidence/${row.id}.md`);
        continue;
      }
      const evidenceContent = readFileSync(evidencePath, 'utf8');
      if (evidenceContent.trim() === '') {
        errors.push(`${row.id}: evidence file docs/tasks/evidence/${row.id}.md is empty`);
        continue;
      }

      const canonical = extractCanonicalVerifications(evidenceContent);
      if (row.taskNumber >= STRICT_EVIDENCE_MIN_TASK) {
        if (canonical.length === 0) {
          errors.push(
            `${row.id}: evidence file must contain a canonical "# Independent verification, round <N> (<harness>, <model>): <PASS|FAIL|BLOCKED>" heading`,
          );
          continue;
        }
        const last = canonical[canonical.length - 1];
        if (last.harness === '' || last.model === '') {
          errors.push(`${row.id}: last verification heading has empty harness or model: "${last.raw}"`);
        }
        if (last.verdict !== 'PASS') {
          errors.push(`${row.id}: last verification heading must end with ": PASS", got "${last.raw}"`);
        }
        if (row.rounds === null || last.round !== row.rounds) {
          errors.push(
            `${row.id}: last verification heading round (${last.round}) does not match STATUS.md rounds (${row.roundsRaw})`,
          );
        }
      } else if (canonical.length > 0) {
        const last = canonical[canonical.length - 1];
        if (last.verdict !== 'PASS') {
          errors.push(`${row.id}: last verification heading must end with ": PASS", got "${last.raw}"`);
        }
      } else if (!hasHistoricalPassingVerification(evidenceContent)) {
        errors.push(`${row.id}: historical evidence file does not record a passing verifier result`);
      }
    }
  }

  for (const [id, fileName] of contractsById) {
    if (!seenStatusIds.has(id)) {
      errors.push(`Orphan task contract ${fileName} (${id}) is not in STATUS.md`);
    }
  }

  // Active-claim file-scope overlap check
  const activeScopes = [];
  for (const row of statusRows) {
    if (!ACTIVE_STATUS_STATES.has(row.state)) continue;
    const contractFile = contractsById.get(row.id);
    if (!contractFile) continue;
    const contractContent = readFileSync(join(tasksDir, contractFile), 'utf8');
    activeScopes.push({
      id: row.id,
      state: row.state,
      paths: parseContractMayChange(contractContent),
    });
  }

  for (let i = 0; i < activeScopes.length; i += 1) {
    for (let j = i + 1; j < activeScopes.length; j += 1) {
      const left = activeScopes[i];
      const right = activeScopes[j];
      for (const leftPath of left.paths) {
        for (const rightPath of right.paths) {
          if (scopesOverlap(leftPath, rightPath)) {
            errors.push(
              `Active scope overlap between ${left.id} (${left.state}: ${leftPath}) and ${right.id} (${right.state}: ${rightPath})`,
            );
          }
        }
      }
    }
  }

  return statusRows;
}

function checkBacklog({ tasksDir, backlogDir, errors }) {
  const backlogIndexPath = join(tasksDir, 'BACKLOG.md');
  if (!existsSync(backlogIndexPath)) {
    errors.push('Missing docs/tasks/BACKLOG.md');
    return [];
  }
  if (!existsSync(backlogDir)) {
    errors.push('Missing docs/tasks/backlog directory');
    return [];
  }

  const backlogRows = parseBacklogRows(readFileSync(backlogIndexPath, 'utf8'));
  const { byId: backlogFilesById, duplicates: duplicateBacklogFiles } = indexFilesById(
    backlogDir,
    BACKLOG_FILE_RE,
  );
  for (const dup of duplicateBacklogFiles) {
    errors.push(`Duplicate backlog files for ${dup.id}: ${dup.files.join(', ')}`);
  }

  const seenBacklogIds = new Set();
  for (const row of backlogRows) {
    if (seenBacklogIds.has(row.id)) {
      errors.push(`Duplicate BACKLOG.md row for ${row.id}`);
    }
    seenBacklogIds.add(row.id);

    if (!VALID_BACKLOG_PRIORITIES.has(row.priority)) {
      errors.push(`${row.id}: invalid BACKLOG.md priority "${row.priority}"`);
    }
    if (!VALID_BACKLOG_STATES.has(row.state)) {
      errors.push(`${row.id}: invalid BACKLOG.md state "${row.state}"`);
    }

    const fileName = backlogFilesById.get(row.id);
    if (!fileName) {
      errors.push(`${row.id}: missing matching backlog file docs/tasks/backlog/${row.id}-*.md`);
      continue;
    }

    const itemContent = readFileSync(join(backlogDir, fileName), 'utf8');
    const filePriority = /^\*\*Priority:\*\*\s*(.+)$/m.exec(itemContent)?.[1]?.trim() ?? null;
    const fileState = /^\*\*State:\*\*\s*(.+)$/m.exec(itemContent)?.[1]?.trim() ?? null;

    if (filePriority !== row.priority) {
      errors.push(
        `${row.id}: priority mismatch between BACKLOG.md (${row.priority}) and ${fileName} (${filePriority ?? 'missing'})`,
      );
    }
    if (fileState !== row.state) {
      errors.push(
        `${row.id}: state mismatch between BACKLOG.md (${row.state}) and ${fileName} (${fileState ?? 'missing'})`,
      );
    }

    for (const section of REQUIRED_BACKLOG_SECTIONS) {
      const sectionRe = new RegExp(`^## ${section}\\b`, 'm');
      if (!sectionRe.test(itemContent)) {
        errors.push(`${row.id}: ${fileName} is missing required section "## ${section}"`);
      }
    }
  }

  for (const [id, fileName] of backlogFilesById) {
    if (!seenBacklogIds.has(id)) {
      errors.push(`Orphan backlog file ${fileName} (${id}) is not in BACKLOG.md`);
    }
  }

  return backlogRows;
}

/**
 * Validate STATUS.md, task contracts, evidence records, BACKLOG.md, backlog
 * item files, and active-claim file-scope disjointness for `repoRoot`.
 */
export function checkRepositoryLedger(repoRoot) {
  const errors = [];
  const tasksDir = join(repoRoot, 'docs/tasks');
  const backlogDir = join(tasksDir, 'backlog');
  const evidenceDir = join(tasksDir, 'evidence');

  if (!existsSync(tasksDir)) {
    return { ok: false, errors: ['Missing docs/tasks directory'] };
  }

  checkStatusAndEvidence({ tasksDir, evidenceDir, errors });
  checkBacklog({ tasksDir, backlogDir, errors });

  return { ok: errors.length === 0, errors };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const result = checkRepositoryLedger(repoRoot);
  if (result.ok) {
    const statusRows = parseStatusRows(readFileSync(join(repoRoot, 'docs/tasks/STATUS.md'), 'utf8'));
    const backlogRows = parseBacklogRows(readFileSync(join(repoRoot, 'docs/tasks/BACKLOG.md'), 'utf8'));
    const activeCount = statusRows.filter((row) => ACTIVE_STATUS_STATES.has(row.state)).length;
    console.log(
      `ledger-check: OK (${statusRows.length} tasks, ${activeCount} active, ${backlogRows.length} backlog)`,
    );
  } else {
    for (const error of result.errors) {
      console.error(`ledger-check: ERROR: ${error}`);
    }
    process.exitCode = 1;
  }
}
