import { useId, type ReactElement } from 'react';
import { Button } from '../design/Button.tsx';
import { RestoreBackupControl } from '../features/settings/RestoreBackupControl.tsx';
import '../features/settings/settings.css';
import './import-section.css';
import { postRestore } from './restore-client.ts';

function reloadAfterRestore(): void {
  window.location.assign('/');
}

/** Restore a backup onto a ward that has no Current yet. Admin only. */
export function RestoreSection({ onRestored = reloadAfterRestore }: { onRestored?: () => void }): ReactElement {
  const headingId = useId();

  return (
    <section className="wb-import-section" aria-labelledby={headingId}>
      <h2 id={headingId} className="wb-import-section-title">
        Restore a backup
      </h2>
      <p className="wb-import-section-note">
        Replace this empty WardBoard with a backup. Nothing changes until you confirm. Backups include members, photos,
        Current, every proposal, and settings.
      </p>
      <RestoreBackupControl
        validateRestore={(file) => postRestore('dry-run', file)}
        applyRestore={(file) => postRestore('apply', file)}
        onRestored={onRestored}
        statusClassName="wb-import-section-note"
        errorClassName="wb-import-section-error"
        renderTrigger={({ disabled, onClick }) => (
          <div className="wb-import-section-actions">
            <Button variant="secondary" disabled={disabled} onClick={onClick}>
              Restore from file…
            </Button>
          </div>
        )}
      />
    </section>
  );
}
