import { useEffect, useId, useState, type ReactElement } from 'react';
import { avatarColor, initials } from '../../design/person.ts';
import type { PhoneFillCandidateRow } from './model.ts';
import './phone-person.css';

export interface PhoneFillSheetProps {
  /** The vacant calling's title. */
  readonly title: string;
  /** Its organization, as the move sheet labels it. */
  readonly orgLabel: string;
  /** Eligible candidate rows (either full unfiltered list or pre-filtered by `query`). */
  readonly candidates: readonly PhoneFillCandidateRow[];
  readonly query: string;
  /** Unfiltered eligible candidate count when the caller pre-filters `candidates`. */
  readonly unfilteredCount?: number | undefined;
  /** Total dugout members before excluding members already in this list. */
  readonly dugoutCount?: number | undefined;
  readonly onQueryChange: (query: string) => void;
  readonly onSelect: (memberId: string) => void;
  readonly onCancel: () => void;
}

function SearchIcon(): ReactElement {
  return (
    <svg className="wb-phone-move-search-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </svg>
  );
}

/** Tap a vacancy on the phone: choose someone from the dugout to fill it. */
export function PhoneFillSheet({
  title,
  orgLabel,
  candidates,
  query,
  unfilteredCount,
  dugoutCount,
  onQueryChange,
  onSelect,
  onCancel,
}: PhoneFillSheetProps): ReactElement {
  const titleId = useId();
  const q = query.trim().toLowerCase();
  const [observedUnfiltered, setObservedUnfiltered] = useState<{
    readonly target: string;
    readonly count: number;
  } | null>(() => (q === '' ? { target: `${title}\u0000${orgLabel}`, count: candidates.length } : null));

  const targetKey = `${title}\u0000${orgLabel}`;

  useEffect(() => {
    if (q === '') {
      setObservedUnfiltered({ target: targetKey, count: candidates.length });
    } else if (candidates.length > 0) {
      setObservedUnfiltered((prev) =>
        prev !== null && prev.target === targetKey && prev.count >= candidates.length
          ? prev
          : { target: targetKey, count: candidates.length },
      );
    }
  }, [q, candidates.length, targetKey]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onCancel();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [onCancel]);

  const visible =
    q === ''
      ? candidates
      : candidates.filter(
          (row) =>
            row.name.toLowerCase().includes(q) ||
            row.matchedTagNames.some((tag) => tag.toLowerCase().includes(q)),
        );

  const trackedCount =
    observedUnfiltered !== null && observedUnfiltered.target === targetKey ? observedUnfiltered.count : 0;
  const effectiveUnfilteredCount =
    unfilteredCount !== undefined
      ? unfilteredCount
      : candidates.length > 0
        ? candidates.length
        : q === ''
          ? 0
          : trackedCount;

  const empty =
    effectiveUnfilteredCount > 0
      ? 'No matching people.'
      : dugoutCount !== undefined && dugoutCount > 0
        ? 'Everyone in the dugout is already in this list.'
        : 'No one in the dugout.';

  return (
    <>
      <div className="wb-phone-sheet-scrim" onClick={onCancel} aria-hidden="true" />
      <div role="dialog" aria-modal="true" aria-labelledby={titleId} className="wb-phone-sheet-dialog">
        <span className="wb-phone-sheet-handle" aria-hidden="true" />

        <div className="wb-phone-move-header">
          <h2 id={titleId} className="wb-phone-move-title">
            Fill {title}
          </h2>
          <span className="wb-phone-move-subtitle">{orgLabel}</span>
        </div>

        <label className="wb-phone-move-search-label">
          <SearchIcon />
          <input
            type="search"
            aria-label="Find a person"
            placeholder="Find a person…"
            value={query}
            onChange={(event) => {
              onQueryChange(event.target.value);
            }}
            className="wb-phone-move-search-input"
          />
        </label>

        <span className="wb-section-label">Dugout</span>

        {visible.length === 0 ? (
          <p className="wb-phone-move-empty">{empty}</p>
        ) : (
          <div className="wb-phone-move-destinations">
            {visible.map((row) => {
              const matches = row.matchedTagNames.join(', ');
              const matchSuffix = matches === '' ? '' : `, Matches ${matches}`;
              return (
                <button
                  type="button"
                  key={row.memberId}
                  className="wb-phone-fill-row"
                  aria-label={`${row.name}, ${row.detail}${matchSuffix}`}
                  onClick={() => {
                    onSelect(row.memberId);
                  }}
                >
                  <span className="wb-phone-fill-avatar" style={{ backgroundColor: avatarColor(row.name) }} aria-hidden="true">
                    {initials(row.name)}
                  </span>
                  <span className="wb-phone-move-dest-info">
                    <span className="wb-phone-move-dest-title">{row.name}</span>
                    <span className="wb-phone-move-dest-org">{row.detail}</span>
                  </span>
                  {matches === '' ? null : <span className="wb-phone-move-dest-badge">Matches {matches}</span>}
                </button>
              );
            })}
          </div>
        )}

        <div className="wb-phone-move-actions">
          <button type="button" className="wb-phone-move-action-btn" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </div>
    </>
  );
}
