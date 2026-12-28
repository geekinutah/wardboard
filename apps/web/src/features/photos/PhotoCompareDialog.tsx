import { useEffect, useId, useLayoutEffect, useRef, type ReactElement } from 'react';
import { Button } from '../../design/Button.tsx';
import { avatarColor, initials } from '../../design/person.ts';
import './photos.css';

const FOCUSABLE_SELECTOR =
  'a[href], button:not(:disabled), input:not(:disabled):not([type="hidden"]), textarea:not(:disabled), select:not(:disabled), [tabindex]:not([tabindex="-1"])';

function trapDialogTab(event: KeyboardEvent, container: HTMLElement | null): void {
  if (event.key !== 'Tab' || container === null) return;
  const focusable = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (first === undefined || last === undefined) return;
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || !container.contains(active)) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
    return;
  }
  if (event.shiftKey && active === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && active === last) {
    event.preventDefault();
    first.focus();
  }
}

export type PhotoCompareDialogProps = {
  readonly memberName: string;
  readonly currentUrl: string | null;
  readonly incomingUrl: string;
  readonly sourceLabel: string;
  readonly index: number;
  readonly total: number;
  readonly skippedHousehold: number;
  readonly error?: string | null | undefined;
  readonly onKeepCurrent: () => void;
  readonly onUseNew: () => void;
  readonly onCancelImport: () => void;
};

function householdSentence(count: number): string | null {
  if (count <= 0) return null;
  if (count === 1) return "1 household image was skipped — it isn't offered as a portrait.";
  return `${String(count)} household images were skipped — they aren't offered as portraits.`;
}

export function PhotoCompareDialog({
  memberName,
  currentUrl,
  incomingUrl,
  sourceLabel,
  index,
  total,
  skippedHousehold,
  error = null,
  onKeepCurrent,
  onUseNew,
  onCancelImport,
}: PhotoCompareDialogProps): ReactElement {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const keepCurrentRef = useRef<HTMLButtonElement>(null);
  const currentAlt = `Current portrait of ${memberName}`;
  const incomingAlt = `Incoming portrait of ${memberName}`;
  const skipped = householdSentence(skippedHousehold);
  const width = total <= 0 ? 0 : Math.round((Math.min(index, total) / total) * 100);

  useLayoutEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    keepCurrentRef.current?.focus();
    return () => {
      if (previous !== null && previous.isConnected) {
        previous.focus();
      }
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onCancelImport();
        return;
      }
      trapDialogTab(event, dialogRef.current);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [onCancelImport]);

  return (
    <div className="wb-photo-compare-backdrop">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="wb-photo-compare-dialog"
      >
        <div className="wb-photo-compare-heading">
          <h2 id={titleId} className="wb-photo-compare-title">{`Replace ${memberName}'s photo?`}</h2>
          <p className="wb-photo-compare-step">{`${sourceLabel} · ${String(index)} of ${String(total)}`}</p>
        </div>
        <div
          className="wb-photo-compare-progress"
          role="progressbar"
          aria-valuenow={index}
          aria-valuemin={1}
          aria-valuemax={total}
        >
          <span className="wb-photo-compare-progress-fill" style={{ width: `${String(width)}%` }} />
        </div>
        <div className="wb-photo-compare-figures">
          <figure className="wb-photo-compare-figure">
            <span className="wb-photo-compare-kicker">CURRENT</span>
            {currentUrl === null ? (
              <div
                role="img"
                aria-label={currentAlt}
                className="wb-photo-compare-placeholder"
                style={{ background: avatarColor(memberName) }}
              >
                {initials(memberName)}
              </div>
            ) : (
              <img className="wb-photo-compare-portrait" alt={currentAlt} src={currentUrl} />
            )}
            <figcaption className="wb-photo-compare-caption">Current portrait</figcaption>
          </figure>
          <figure className="wb-photo-compare-figure wb-photo-compare-figure-incoming">
            <span className="wb-photo-compare-kicker wb-photo-compare-kicker-incoming">INCOMING</span>
            <img className="wb-photo-compare-portrait" alt={incomingAlt} src={incomingUrl} />
            <figcaption className="wb-photo-compare-caption">Incoming portrait</figcaption>
          </figure>
        </div>
        {skipped === null ? null : <p className="wb-photo-compare-skipped">{skipped}</p>}
        {error === null || error === '' ? null : (
          <p className="wb-photo-upload-alert" role="alert">
            {error}
          </p>
        )}
        <div className="wb-photo-compare-actions">
          <Button variant="ghost" onClick={onCancelImport}>
            Cancel import
          </Button>
          <div className="wb-photo-compare-actions-main">
            <button
              ref={keepCurrentRef}
              type="button"
              className="wb-button wb-button-secondary"
              onClick={onKeepCurrent}
            >
              Keep Current
            </button>
            <Button variant="primary" onClick={onUseNew}>
              Use New Photo
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
