import { useEffect, useId, useRef, useState, type ReactElement } from 'react';
import { Button } from '../../design/Button.tsx';
import {
  planImportReview,
  resolutionsFor,
  type ImportBlocked,
  type ImportResolution,
  type ImportReviewRow,
  type ImportRowKind,
  type ImportPreview,
} from './plan.ts';
import './import.css';

const NEW_PAGE_SIZE = 10;

export type ImportReplaceHandler = (input: {
  expectedVersion: number;
  resolutions: Record<string, ImportResolution>;
}) => Promise<
  | { ok: true; matched: number; created: number; removed: number }
  | { ok: false; code: string; currentVersion?: number }
>;

type ReplaceOutcome = Awaited<ReturnType<ImportReplaceHandler>>;

const DISCARDED = [
  'Phone',
  'Email',
  'Address',
  'Birth date',
  'Age',
  'Record number',
  'Class rosters',
  'Ministering',
] as const;

const NEW_PERSON_DETAIL = 'Not in WardBoard yet. Choose adult or youth.';

const KEPT = 'Names · youth/adult · gender · callings and positions · vacancies · outside-ward callings';

function newPersonDetail(needsCategory: boolean, needsGender: boolean): string {
  if (needsCategory && needsGender) return 'Not in WardBoard yet. Choose adult or youth, and male or female.';
  if (needsGender) return 'Not in WardBoard yet. Choose male or female.';
  return NEW_PERSON_DETAIL;
}

function identityCount(count: number): string {
  return count === 1 ? '1 identity' : `${String(count)} identities`;
}

function blockedMessage(blocked: ImportBlocked): string | null {
  if (blocked === 'duplicate_report') return 'This file was already imported. Replace stays off.';
  if (blocked === 'inconsistent_reports') return 'These reports disagree. Replace stays off.';
  return null;
}

function failureMessage(result: { code: string; currentVersion?: number }): string {
  if (result.code === 'stale' && result.currentVersion !== undefined && Number.isFinite(result.currentVersion)) {
    return `Current changed. It is now version ${String(result.currentVersion)}.`;
  }
  return `Replace did not run (${result.code}).`;
}

function successMessage(result: { matched: number; created: number; removed: number }): string {
  return `Replaced Current. Matched ${String(result.matched)}, created ${String(result.created)}, removed ${String(result.removed)}.`;
}

function replaceName(ready: boolean, unresolved: number): string {
  if (!ready && unresolved > 0) return `Resolve ${identityCount(unresolved)} to continue`;
  return 'Replace Current';
}

function statusClass(status: string): string {
  if (status === 'Duplicate report') return 'duplicate';
  if (status === 'Not collected yet') return 'later';
  return 'validated';
}

function matchPressed(choice: ImportResolution | undefined, memberId: string, kind: ImportRowKind): boolean {
  if (choice === undefined || choice.action !== 'match' || choice.memberId !== memberId) return false;
  if (kind === 'returning') return choice.confirmReturn === true;
  return true;
}

function ChoiceButton({
  label,
  pressed,
  onClick,
}: {
  label: string;
  pressed: boolean;
  onClick: () => void;
}): ReactElement {
  return (
    <Button
      variant={pressed ? 'primary' : 'secondary'}
      className={pressed ? 'wb-import-choice is-pressed' : 'wb-import-choice'}
      aria-pressed={pressed}
      aria-label={label}
      onClick={onClick}
    >
      {pressed ? <span aria-hidden="true">✓ </span> : null}
      {label}
    </Button>
  );
}

export function ImportReview({
  preview,
  expectedVersion,
  onReplace,
}: {
  preview: ImportPreview;
  expectedVersion: number;
  onReplace: ImportReplaceHandler;
}): ReactElement {
  const [choices, setChoices] = useState<Record<string, ImportResolution>>({});
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<ReplaceOutcome | null>(null);
  const [newPage, setNewPage] = useState(0);
  const [newCollapsed, setNewCollapsed] = useState(false);
  const [pendingFocusKey, setPendingFocusKey] = useState<string | null>(null);
  const pendingRef = useRef(false);
  const review = planImportReview(preview, expectedVersion === 0);
  const idBase = useId();
  const rowRefs = useRef(new Map<string, HTMLElement>());
  const decision = resolutionsFor(preview, choices);
  const blocked = blockedMessage(review.blocked);
  const ready = decision.ready;

  const individualRows = review.rows.filter(
    (row) => row.kind === 'namesake' || row.kind === 'resembles' || row.kind === 'report_conflict',
  );
  const returningRows = review.rows.filter((row) => row.kind === 'returning');
  const newRows = review.rows.filter((row) => row.kind === 'new');
  const orderedRows = [...individualRows, ...returningRows, ...newRows];

  const newPageCount = Math.max(1, Math.ceil(newRows.length / NEW_PAGE_SIZE));
  const clampedNewPage = Math.min(newPage, newPageCount - 1);
  const newPageStart = clampedNewPage * NEW_PAGE_SIZE;
  const visibleNewRows = newCollapsed ? [] : newRows.slice(newPageStart, newPageStart + NEW_PAGE_SIZE);

  const bulkEligibleNewRows = newRows.filter((row) => {
    if (row.key in decision.resolutions || !row.needsCategory) return false;
    const choice = choices[row.key];
    return choice?.action !== 'new' || choice.category === undefined;
  });

  function choose(key: string, resolution: ImportResolution): void {
    setChoices((current) => ({ ...current, [key]: resolution }));
    setResult(null);
  }

  function chooseMatch(row: ImportReviewRow, memberId: string): void {
    if (row.kind === 'returning') {
      choose(row.key, { action: 'match', memberId, confirmReturn: true });
      return;
    }
    choose(row.key, { action: 'match', memberId });
  }

  function acceptRemainingNewAsAdult(): void {
    if (bulkEligibleNewRows.length === 0) return;
    setChoices((current) => {
      const next = { ...current };
      for (const row of bulkEligibleNewRows) {
        const existing = current[row.key];
        const gender = existing?.action === 'new' ? existing.gender : undefined;
        next[row.key] =
          gender === undefined ? { action: 'new', category: 'adult' } : { action: 'new', category: 'adult', gender };
      }
      return next;
    });
    setResult(null);
  }

  const unresolvedRows = orderedRows.filter((row) => !(row.key in decision.resolutions));
  const firstUnresolved = unresolvedRows[0];

  useEffect(() => {
    if (pendingFocusKey === null) return;
    const element = rowRefs.current.get(pendingFocusKey);
    if (element === undefined) return;
    if (typeof element.scrollIntoView === 'function') element.scrollIntoView({ block: 'center' });
    element.focus({ preventScroll: true });
    setPendingFocusKey(null);
  }, [pendingFocusKey, clampedNewPage, newCollapsed]);

  function goToNext(): void {
    if (firstUnresolved === undefined) return;
    const existing = rowRefs.current.get(firstUnresolved.key);
    if (existing !== undefined) {
      if (typeof existing.scrollIntoView === 'function') existing.scrollIntoView({ block: 'center' });
      existing.focus({ preventScroll: true });
      return;
    }
    const newIndex = newRows.findIndex((row) => row.key === firstUnresolved.key);
    if (newIndex >= 0) {
      setNewCollapsed(false);
      setNewPage(Math.floor(newIndex / NEW_PAGE_SIZE));
      setPendingFocusKey(firstUnresolved.key);
    }
  }

  function chooseNew(row: ImportReviewRow): void {
    const current = choices[row.key];
    if (current?.action === 'new') return;
    choose(row.key, { action: 'new' });
  }

  function chooseCategory(row: ImportReviewRow, category: 'adult' | 'youth'): void {
    const current = choices[row.key];
    const gender = current?.action === 'new' ? current.gender : undefined;
    choose(row.key, gender === undefined ? { action: 'new', category } : { action: 'new', category, gender });
  }

  function chooseGender(row: ImportReviewRow, gender: 'M' | 'F'): void {
    const current = choices[row.key];
    const category = current?.action === 'new' ? current.category : undefined;
    choose(row.key, category === undefined ? { action: 'new', gender } : { action: 'new', category, gender });
  }

  async function runReplace(): Promise<void> {
    if (!ready || pendingRef.current) return;
    pendingRef.current = true;
    setPending(true);
    setResult(null);
    try {
      const outcome = await onReplace({ expectedVersion, resolutions: decision.resolutions });
      setResult(outcome);
    } catch {
      setResult({ ok: false, code: 'offline' });
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  }

  function renderRow(row: ImportReviewRow, rowIndex: number): ReactElement {
    const choice = choices[row.key];
    const noMatch = row.matchOptions.length === 0;
    const unresolved = !(row.key in decision.resolutions);
    const showCategory = row.needsCategory && (choice?.action === 'new' || noMatch);
    const showGender = row.needsGender && (choice?.action === 'new' || noMatch);
    const detail =
      noMatch && row.kind === 'new' && (row.needsCategory || row.needsGender)
        ? newPersonDetail(row.needsCategory, row.needsGender)
        : row.detail;
    const tagId = `${idBase}-tag-${String(rowIndex)}`;
    return (
      <article
        key={row.key}
        className={unresolved ? 'wb-import-row is-unresolved' : 'wb-import-row'}
        aria-label={row.name}
        aria-describedby={unresolved ? tagId : undefined}
        tabIndex={-1}
        ref={(element) => {
          if (element === null) rowRefs.current.delete(row.key);
          else rowRefs.current.set(row.key, element);
        }}
      >
        <div className="wb-import-person-copy">
          <p className="wb-import-person">{row.name}</p>
          {unresolved ? (
            <p className="wb-import-tag" id={tagId}>
              Needs a choice
            </p>
          ) : null}
          <p className="wb-import-muted">{noMatch && !row.needsCategory && !row.needsGender ? 'Will be added' : detail}</p>
        </div>
        <div className="wb-import-choices">
          {row.matchOptions.map((option) => (
            <ChoiceButton
              key={option.memberId}
              label={option.label}
              pressed={matchPressed(choice, option.memberId, row.kind)}
              onClick={() => {
                chooseMatch(row, option.memberId);
              }}
            />
          ))}
          {noMatch ? null : (
            <ChoiceButton
              label="Treat as new person"
              pressed={choice?.action === 'new'}
              onClick={() => {
                chooseNew(row);
              }}
            />
          )}
          {showCategory ? (
            <>
              <ChoiceButton
                label="Adult"
                pressed={choice?.action === 'new' && choice.category === 'adult'}
                onClick={() => {
                  chooseCategory(row, 'adult');
                }}
              />
              <ChoiceButton
                label="Youth"
                pressed={choice?.action === 'new' && choice.category === 'youth'}
                onClick={() => {
                  chooseCategory(row, 'youth');
                }}
              />
            </>
          ) : null}
          {showGender ? (
            <div role="group" aria-label={`Gender for ${row.name}`}>
              <ChoiceButton
                label="Male"
                pressed={choice?.action === 'new' && choice.gender === 'M'}
                onClick={() => {
                  chooseGender(row, 'M');
                }}
              />
              <ChoiceButton
                label="Female"
                pressed={choice?.action === 'new' && choice.gender === 'F'}
                onClick={() => {
                  chooseGender(row, 'F');
                }}
              />
            </div>
          ) : null}
        </div>
      </article>
    );
  }

  return (
    <div className="wb-import">
      <header className="wb-import-header">
        <p className="wb-import-eyebrow">IMPORT · REPLACE CURRENT</p>
        <h1>Review before replacing Current</h1>
        <ol className="wb-import-steps" aria-label="Import steps">
          <li>1 · Sources</li>
          <li aria-current="step">2 · Preview</li>
          <li>3 · Photos</li>
          <li>4 · Confirm</li>
        </ol>
      </header>

      <div className="wb-import-sources">
        {review.sources.map((source) => (
          <article key={source.name} className="wb-import-card" aria-label={`${source.name}, ${source.status}`}>
            <p className="wb-import-source-name">{source.name}</p>
            <p className="wb-import-muted">{source.detail}</p>
            <p className={`wb-import-status wb-import-status-${statusClass(source.status)}`}>{source.status}</p>
          </article>
        ))}
      </div>

      <div className="wb-import-stats">
        {review.stats.map((stat) => (
          <article key={stat.label} className="wb-import-card wb-import-stat" aria-label={`${stat.label} ${String(stat.value)}`}>
            <p className="wb-import-stat-value">{stat.value}</p>
            <p className="wb-import-stat-label">{stat.label}</p>
          </article>
        ))}
      </div>

      <div className="wb-import-split">
        <section className="wb-import-panel wb-import-decisions">
          <h2>Needs your decision · {identityCount(review.rows.length)}</h2>
          {review.rows.length === 0 ? (
            <p className="wb-import-muted">No identities need a decision.</p>
          ) : (
            <p className="wb-import-muted">Names alone aren&apos;t enough to merge. Choose how each row should be matched.</p>
          )}
          <p className="wb-import-count" aria-live="polite">
            {unresolvedRows.length > 0 ? `${String(unresolvedRows.length)} of ${String(review.rows.length)} need a choice` : ''}
          </p>
          {individualRows.length > 0 ? (
            <div className="wb-import-group">
              <div className="wb-import-group-head">
                <h3 className="wb-import-group-title">{`Needs individual review · ${String(individualRows.length)}`}</h3>
              </div>
              {individualRows.map((row, index) => renderRow(row, index))}
            </div>
          ) : null}
          {returningRows.length > 0 ? (
            <div className="wb-import-group">
              <div className="wb-import-group-head">
                <h3 className="wb-import-group-title">{`Returning members · ${String(returningRows.length)}`}</h3>
              </div>
              {returningRows.map((row, index) => renderRow(row, individualRows.length + index))}
            </div>
          ) : null}
          {newRows.length > 0 ? (
            <div className="wb-import-group">
              <div className="wb-import-group-head">
                <h3 className="wb-import-group-title">{`New members · ${String(newRows.length)}`}</h3>
                <div className="wb-import-group-actions">
                  {newRows.some((row) => row.needsCategory) ? (
                    <Button
                      variant="secondary"
                      className="wb-import-bulk"
                      disabled={bulkEligibleNewRows.length === 0}
                      onClick={acceptRemainingNewAsAdult}
                    >
                      {bulkEligibleNewRows.length > 0
                        ? `Accept remaining new as Adult (${String(bulkEligibleNewRows.length)})`
                        : 'Accept remaining new as Adult'}
                    </Button>
                  ) : null}
                  {newRows.length > NEW_PAGE_SIZE ? (
                    <Button
                      variant="secondary"
                      className="wb-import-collapse"
                      aria-expanded={!newCollapsed}
                      onClick={() => {
                        setNewCollapsed((value) => !value);
                      }}
                    >
                      {newCollapsed ? 'Show list' : 'Hide list'}
                    </Button>
                  ) : null}
                </div>
              </div>
              {visibleNewRows.map((row, index) =>
                renderRow(row, individualRows.length + returningRows.length + newPageStart + index),
              )}
              {!newCollapsed && newRows.length > NEW_PAGE_SIZE ? (
                <div className="wb-import-pager" aria-label="New members pagination">
                  <Button
                    variant="secondary"
                    disabled={clampedNewPage === 0}
                    onClick={() => {
                      setNewPage((page) => Math.max(0, page - 1));
                    }}
                  >
                    Previous page
                  </Button>
                  <span className="wb-import-muted">
                    {`Showing ${String(newPageStart + 1)}–${String(Math.min(newPageStart + NEW_PAGE_SIZE, newRows.length))} of ${String(newRows.length)}`}
                  </span>
                  <Button
                    variant="secondary"
                    disabled={clampedNewPage >= newPageCount - 1}
                    onClick={() => {
                      setNewPage((page) => Math.min(newPageCount - 1, page + 1));
                    }}
                  >
                    Next page
                  </Button>
                </div>
              ) : null}
            </div>
          ) : null}
        </section>

        <section className="wb-import-panel wb-import-discarded">
          <h2>Discarded before saving</h2>
          <p className="wb-import-muted">Fields outside the allow-list never reach storage, logs or backups.</p>
          <div className="wb-import-dropped-list">
            {DISCARDED.map((label) => (
              <span key={label} className="wb-import-dropped">
                {label}
              </span>
            ))}
          </div>
          <h3 className="wb-import-kept-label">Kept</h3>
          <p className="wb-import-kept">{KEPT}</p>
        </section>
      </div>

      {blocked === null ? null : (
        <p className="wb-import-alert" role="alert">
          {blocked}
        </p>
      )}

      <section className="wb-import-panel wb-import-confirm">
        <div className="wb-import-confirm-copy">
          <p className="wb-import-confirm-title">Replace Current with this preview</p>
          <p className="wb-import-muted">
            Proposals keep their own baselines. Notes and tags carry over only for confirmed matches.
          </p>
        </div>
        {firstUnresolved === undefined ? null : (
          <Button variant="secondary" className="wb-import-next" onClick={goToNext}>
            {`Go to next: ${firstUnresolved.name}`}
          </Button>
        )}
        <Button
          className="wb-import-replace"
          disabled={!ready || pending}
          onClick={() => {
            void runReplace();
          }}
        >
          {replaceName(ready, decision.unresolved)}
        </Button>
      </section>

      {result?.ok === true ? (
        <p className="wb-import-success" role="status">
          {successMessage(result)}
        </p>
      ) : null}
      {result?.ok === false ? (
        <p className="wb-import-alert" role="alert">
          {failureMessage(result)}
        </p>
      ) : null}
    </div>
  );
}
