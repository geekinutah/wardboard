import {
  useCallback,
  useEffect,
  type CSSProperties,
  type ReactElement,
} from 'react';
import { memberId, type Board, type MemberId, type Ward } from '@wardboard/core';
import { Button } from '../design/Button.tsx';
import { NotesDialog, type NoteSaveResult } from '../features/person/NotesDialog.tsx';
import { PersonInspector } from '../features/person/PersonInspector.tsx';
import { assignPhoto } from '../features/photos/assignPhoto.ts';
import { PhotoUpload } from '../features/photos/PhotoUpload.tsx';
import { photoUrl, uploadPhoto } from '../features/photos/upload.ts';
import { useSync, useSyncClient } from '../sync/react.tsx';
import { MemberTagsSection } from './TagsWiring.tsx';

export interface PersonPanelProps {
  readonly board: Board | null;
  readonly ward: Ward | null;
  readonly readOnly: boolean;
  readonly selectedMemberId: string | null;
  readonly onClearSelection: () => void;
  readonly notesMemberId: string | null;
  readonly onOpenNotes: (memberId: string) => void;
  readonly onCloseNotes: () => void;
  readonly onSelectMember: (memberId: string) => void;
}

const PANEL_STYLE: CSSProperties = {
  position: 'fixed',
  top: 0,
  right: 0,
  bottom: 0,
  zIndex: 25,
  width: 'min(360px, 100vw)',
  overflowY: 'auto',
  boxSizing: 'border-box',
  background: 'var(--wb-surface)',
  borderLeft: '1px solid var(--wb-line)',
  boxShadow: '-8px 0 24px rgb(24 33 43 / 12%)',
};

const PANEL_BAR_STYLE: CSSProperties = {
  display: 'flex',
  justifyContent: 'flex-end',
  padding: '12px 16px 0 16px',
};

const INSPECTOR_WRAP_STYLE: CSSProperties = {
  marginLeft: '-1px',
};

const PHOTO_WRAP_STYLE: CSSProperties = {
  padding: '12px 16px 16px 16px',
};

export function PersonPanel({
  board,
  ward,
  readOnly,
  selectedMemberId,
  onClearSelection,
  notesMemberId,
  onOpenNotes,
  onCloseNotes,
  onSelectMember,
}: PersonPanelProps): ReactElement | null {
  const client = useSyncClient();
  const { send, me } = useSync();

  useEffect(() => {
    function findMemberId(target: EventTarget | null): string | null {
      if (!(target instanceof Element)) return null;
      const row = target.closest<HTMLElement>('.wb-dugout [data-member-id]');
      if (row === null) return null;
      return row.getAttribute('data-member-id');
    }

    function handleClick(event: MouseEvent): void {
      const id = findMemberId(event.target);
      if (id !== null) {
        onSelectMember(id);
      }
    }

    function handleDoubleClick(event: MouseEvent): void {
      const id = findMemberId(event.target);
      if (id !== null) {
        onOpenNotes(id);
      }
    }

    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape') {
        if (notesMemberId !== null) {
          // Dialog handles its own escape
          return;
        }
        if (selectedMemberId !== null) {
          onClearSelection();
        }
      }
    }

    document.addEventListener('click', handleClick);
    document.addEventListener('dblclick', handleDoubleClick);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('click', handleClick);
      document.removeEventListener('dblclick', handleDoubleClick);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [notesMemberId, selectedMemberId, onSelectMember, onOpenNotes, onClearSelection]);

  const notesMember =
    notesMemberId !== null && ward !== null
      ? ward.members[memberId(notesMemberId)]
      : undefined;

  const onSaveNote = useCallback(
    async (id: string, noteText: string | null): Promise<NoteSaveResult> => {
      const res = await client.updateMember(id, { note: noteText });
      if (res.ok) return { ok: true };
      return { ok: false, message: res.message };
    },
    [client],
  );

  const notesDialogElement =
    notesMember !== undefined ? (
      <NotesDialog
        member={notesMember}
        onSave={onSaveNote}
        onClose={onCloseNotes}
      />
    ) : null;

  if (board === null || ward === null || selectedMemberId === null) {
    return notesDialogElement;
  }

  const selectedMember = Object.hasOwn(ward.members, selectedMemberId)
    ? ward.members[memberId(selectedMemberId)]
    : undefined;

  return (
    <>
      <div className="shell-person-panel" style={PANEL_STYLE}>
        <div className="shell-person-panel-inner">
          <div className="shell-person-panel-bar" style={PANEL_BAR_STYLE}>
            <Button
              type="button"
              variant="secondary"
              onClick={onClearSelection}
              style={{ minWidth: 44, minHeight: 44 }}
            >
              Close
            </Button>
          </div>
          <div style={INSPECTOR_WRAP_STYLE}>
            <PersonInspector
              board={board}
              ward={ward}
              memberId={memberId(selectedMemberId)}
              readOnly={readOnly}
              onOpenNotes={(id) => {
                onOpenNotes(id);
              }}
              onAddToDugout={(id: MemberId) => {
                void send('addToDugout', { memberId: id });
              }}
            />
          </div>
          <MemberTagsSection ward={ward} memberId={selectedMemberId} />
          {selectedMember === undefined || me === null ? null : (
            <div className="shell-person-photo" style={PHOTO_WRAP_STYLE}>
              <PhotoUpload
                key={selectedMember.id}
                member={{ id: selectedMember.id, name: selectedMember.name, photoRef: selectedMember.photoRef }}
                currentUrl={selectedMember.photoRef === null ? null : photoUrl(selectedMember.photoRef)}
                upload={uploadPhoto}
                assign={async (id, ref) => {
                  const result = await assignPhoto(client, id, ref);
                  if (!result.ok) throw new Error(result.message);
                }}
              />
            </div>
          )}
        </div>
      </div>
      {notesDialogElement}
    </>
  );
}
