import { useEffect, useId, useRef, useState, type ChangeEvent, type ReactElement, type ReactNode } from 'react';
import { restoreErrorText } from './messages.ts';
import type { BackupSummary, RestoreResult } from './types.ts';
import './settings.css';

export function formatBackupCurrentDate(createdAt: string): string | null {
  const date = new Date(createdAt);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(date);
}

export interface RestoreBackupControlProps {
  readonly validateRestore: (file: File) => Promise<RestoreResult>;
  readonly applyRestore: (file: File) => Promise<RestoreResult>;
  readonly onRestored: () => void;
  readonly renderTrigger: (trigger: {
    readonly disabled: boolean;
    readonly onClick: () => void;
  }) => ReactNode;
  readonly statusClassName?: string;
  readonly errorClassName?: string;
  readonly showSuccessStatus?: boolean;
  readonly disableEscape?: boolean;
}

/** Shared backup file picker, dry-run validation feedback, and restore confirmation modal. */
export function RestoreBackupControl({
  validateRestore,
  applyRestore,
  onRestored,
  renderTrigger,
  statusClassName = 'wb-settings-status',
  errorClassName = 'wb-settings-alert',
  showSuccessStatus = false,
  disableEscape = false,
}: RestoreBackupControlProps): ReactElement {
  const dialogTitleId = useId();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [checkingFileName, setCheckingFileName] = useState<string | null>(null);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [restoreSuccess, setRestoreSuccess] = useState(false);
  const [pendingRestore, setPendingRestore] = useState<{ file: File; summary: BackupSummary } | null>(null);
  const [isApplyingRestore, setIsApplyingRestore] = useState(false);
  const [restoreDialogError, setRestoreDialogError] = useState<string | null>(null);

  useEffect(() => {
    if (pendingRestore === null || isApplyingRestore || disableEscape) return;
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      setPendingRestore(null);
      setRestoreDialogError(null);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [pendingRestore, isApplyingRestore, disableEscape]);

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file === undefined) return;

    setCheckingFileName(file.name);
    setRestoreError(null);
    setRestoreSuccess(false);

    try {
      const result = await validateRestore(file);
      if (result.ok) {
        setPendingRestore({ file, summary: result.summary });
      } else {
        setRestoreError(restoreErrorText(result.code));
      }
    } finally {
      setCheckingFileName(null);
    }
  };

  const handleApplyRestore = async (): Promise<void> => {
    if (pendingRestore === null || isApplyingRestore) return;
    setIsApplyingRestore(true);
    setRestoreDialogError(null);

    try {
      const result = await applyRestore(pendingRestore.file);
      if (result.ok) {
        setPendingRestore(null);
        setRestoreSuccess(true);
        onRestored();
      } else {
        setRestoreDialogError(restoreErrorText(result.code));
      }
    } finally {
      setIsApplyingRestore(false);
    }
  };

  const dismissDialog = (): void => {
    if (isApplyingRestore) return;
    setPendingRestore(null);
    setRestoreDialogError(null);
  };

  return (
    <>
      {renderTrigger({
        disabled: checkingFileName !== null,
        onClick: () => {
          fileInputRef.current?.click();
        },
      })}

      <input
        ref={fileInputRef}
        type="file"
        accept=".backup,.tar,application/x-tar"
        aria-label="Backup file"
        style={{ display: 'none' }}
        onChange={(event) => {
          void handleFileChange(event);
        }}
      />

      {checkingFileName !== null ? (
        <div role="status" className={statusClassName}>
          Checking {checkingFileName}…
        </div>
      ) : null}

      {restoreError !== null && pendingRestore === null ? (
        <div role="alert" className={errorClassName}>
          {restoreError}
        </div>
      ) : null}

      {showSuccessStatus && restoreSuccess ? (
        <div role="status" className={statusClassName}>
          Restore complete.
        </div>
      ) : null}

      {pendingRestore !== null ? (
        <div className="wb-settings-backdrop" onClick={dismissDialog}>
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby={dialogTitleId}
            className="wb-settings-dialog"
            onClick={(event) => {
              event.stopPropagation();
            }}
          >
            <h3 id={dialogTitleId} className="wb-settings-dialog-title">
              Restore {pendingRestore.file.name}?
            </h3>

            <div className="wb-settings-summary-chips">
              <span className="wb-settings-chip wb-settings-chip-valid">✓ Archive valid</span>
              <span className="wb-settings-chip">{pendingRestore.summary.members} members</span>
              <span className="wb-settings-chip">{pendingRestore.summary.photos} photos</span>
              <span className="wb-settings-chip">{pendingRestore.summary.proposals} proposals</span>
              <span className="wb-settings-chip">{pendingRestore.summary.users} users</span>
              <span className="wb-settings-chip">
                {pendingRestore.summary.hasCurrent
                  ? (() => {
                      const formatted = formatBackupCurrentDate(pendingRestore.summary.createdAt);
                      return formatted === null ? 'Current board' : `Current from ${formatted}`;
                    })()
                  : 'No Current board'}
              </span>
            </div>

            <p className="wb-settings-dialog-text">
              Replaces everything in WardBoard for everyone. Open boards reload. If anything fails,
              nothing changes.
            </p>

            {restoreDialogError !== null ? (
              <div role="alert" className="wb-settings-alert">
                {restoreDialogError}
              </div>
            ) : null}

            <div className="wb-settings-dialog-actions">
              <button
                type="button"
                className="wb-settings-btn wb-settings-btn-secondary"
                onClick={dismissDialog}
                disabled={isApplyingRestore}
              >
                Cancel
              </button>
              <button
                type="button"
                className="wb-settings-btn wb-settings-btn-danger"
                onClick={() => {
                  void handleApplyRestore();
                }}
                disabled={isApplyingRestore}
              >
                {isApplyingRestore ? 'Restoring…' : 'Replace all data'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
