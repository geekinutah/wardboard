import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
  type RefObject,
} from 'react';
import {
  diffBoards,
  removedState,
  vacancies,
  type AddAssignmentRequest,
  type AddCallingGroupRequest,
  type Board,
  type MemberId,
  type Proposal,
  type RemovedState,
  type SetOversightRequest,
  type Ward,
} from '@wardboard/core';
import type { ProposalSummary } from '@wardboard/server';
import type { AuthMode } from '../features/auth/types.ts';
import { Canvas, type SelectTarget } from '../features/canvas/Canvas.tsx';
import {
  cameraReducer,
  INITIAL_CAMERA,
  type Camera,
  type CameraAction,
  type ZoomTarget,
} from '../features/canvas/camera.ts';
import type { PresentationStatus } from '../features/presentation/Presentation.tsx';
import { Button } from '../design/Button.tsx';
import { RemovedSummary } from '../features/removed/RemovedSummary.tsx';
import { removedRows, type RemovedRows } from '../features/removed/rows.ts';
import { checkHealth, type HealthClient, type HealthState } from '../health.ts';
import type { Me, ProposalView } from '../sync/protocol.ts';
import { ConnectionIndicator, SyncBanner, useBaseline, useMe, useSync, useSyncClient } from '../sync/react.tsx';
import { EditingLayer, ShellSearch } from './EditingLayer.tsx';
import { SummaryMode } from './SummaryMode.tsx';
import { AcceptedMode } from './AcceptedMode.tsx';
import { StartProposal, StartProposalTabButton } from './StartProposal.tsx';
import { OUT_OF_UNIT_ID, renderBoardLevel, useCurrentBoard } from './board-levels.tsx';
import { PresentMode } from './PresentMode.tsx';
import { navigate, SETTINGS_PATH } from './navigation.ts';
import { PersonPanel } from './PersonPanel.tsx';
import './settings-route.css';

const STATUS_TEXT: Readonly<Record<HealthState, string>> = {
  pending: 'Checking server…',
  ok: 'Server: ok',
  unreachable: 'Server unreachable',
};

const TAB_DATE = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
});

const IMPORTED_DATE = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC',
});

function formatUtc(formatter: Intl.DateTimeFormat, iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return formatter.format(date);
}

function byTabOrder(a: ProposalSummary, b: ProposalSummary): number {
  if (a.tabOrder !== b.tabOrder) return a.tabOrder - b.tabOrder;
  return a.id.localeCompare(b.id, 'en');
}

function roleLabel(role: Me['role']): string {
  return role === 'admin' ? 'Admin' : 'Editor';
}

/** Walk the camera up until the open org and group still exist on this board. */
function safeCamera(board: Board, camera: Camera): Camera {
  let next = camera;
  for (let step = 0; step < 2; step += 1) {
    if (next.level === 3) {
      const groupId = next.groupId;
      if (groupId !== null && Object.hasOwn(board.callingGroups, groupId)) return next;
      next = cameraReducer(next, { type: 'up' });
      continue;
    }
    if (next.level === 2) {
      const orgId = next.orgId;
      if (orgId !== null && (orgId === OUT_OF_UNIT_ID || Object.hasOwn(board.boardGroups, orgId))) return next;
      next = cameraReducer(next, { type: 'up' });
      continue;
    }
    return next;
  }
  return next;
}

function BrandMark(): ReactElement {
  return (
    <svg className="shell-mark" width="28" height="28" viewBox="0 0 28 28" aria-hidden="true">
      <rect x="2" y="2" width="10" height="10" rx="2" fill="currentColor" />
      <rect x="16" y="2" width="10" height="10" rx="2" fill="none" stroke="currentColor" strokeWidth="2" strokeDasharray="3 2" />
      <rect x="2" y="16" width="10" height="10" rx="2" fill="none" stroke="currentColor" strokeWidth="2" />
      <rect x="16" y="16" width="10" height="10" rx="2" fill="currentColor" opacity="0.45" />
    </svg>
  );
}

function SettingsLink(): ReactElement {
  function onClick(event: MouseEvent<HTMLAnchorElement>): void {
    // Let modified clicks open a new tab or window as usual.
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigate(SETTINGS_PATH);
  }
  return (
    <a href={SETTINGS_PATH} className="shell-settings-link" onClick={onClick}>
      Settings
    </a>
  );
}

export function BoardShell({
  healthClient,
  hidden = false,
  authMode = 'tailscale',
  onSignOut,
}: {
  healthClient: HealthClient;
  hidden?: boolean;
  authMode?: AuthMode;
  onSignOut?: (() => void | Promise<void>) | undefined;
}): ReactElement {
  const currentBoard = useCurrentBoard();
  const me = useMe();
  const baseline = useBaseline();
  const client = useSyncClient();
  const { boards, board, ward, proposal, subscribedBoardId, open, send, settings, status } = useSync();

  const shellRef = useRef<HTMLDivElement>(null);
  const [health, setHealth] = useState<HealthState>('pending');
  const [signingOut, setSigningOut] = useState(false);
  const [presenting, setPresenting] = useState(false);
  const [selectedMemberId, setSelectedMemberId] = useState<string | null>(null);
  const [notesMemberId, setNotesMemberId] = useState<string | null>(null);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [acceptedOpen, setAcceptedOpen] = useState(false);
  const [startProposalOpen, setStartProposalOpen] = useState(false);
  const openedCurrent = useRef(false);
  const savedCameraRef = useRef<Camera>(INITIAL_CAMERA);
  const cameraDispatchRef = useRef<((action: CameraAction) => void) | null>(null);

  useEffect(() => {
    if (!hidden) return;
    const active = document.activeElement;
    if (active instanceof HTMLElement && shellRef.current?.contains(active) === true) {
      active.blur();
      if (document.activeElement === active) {
        const hadTabIndex = document.body.hasAttribute('tabindex');
        if (!hadTabIndex) document.body.setAttribute('tabindex', '-1');
        document.body.focus({ preventScroll: true });
        if (!hadTabIndex) document.body.removeAttribute('tabindex');
      }
    }
  }, [hidden]);

  const dispatchCamera = useCallback((action: CameraAction): void => {
    savedCameraRef.current = cameraReducer(savedCameraRef.current, action);
    cameraDispatchRef.current?.(action);
  }, []);

  useEffect(() => {
    let active = true;
    void checkHealth(healthClient).then((result) => {
      if (active) setHealth(result);
    });
    return () => {
      active = false;
    };
  }, [healthClient]);

  useEffect(() => {
    if (openedCurrent.current) return;
    if (boards === null || boards.current === null) return;
    openedCurrent.current = true;
    if (subscribedBoardId === null) open(boards.current.boardId);
  }, [boards, subscribedBoardId, open]);

  // Presentation is the only shell consumer of settings. Fetch it on entry
  // (and again after a reconnect while presenting) so that the shell's normal
  // request sequence stays unchanged for boards that are never presented.
  useEffect(() => {
    if (!presenting || status !== 'live') return;
    void client.loadSettings();
  }, [client, presenting, status]);

  const selectBoard = useCallback(
    (nextBoardId: string): void => {
      setAcceptedOpen(false);
      if (nextBoardId === subscribedBoardId) return;
      setSummaryOpen(false);
      setSelectedMemberId(null);
      setNotesMemberId(null);
      dispatchCamera({ type: 'fit' });
      open(nextBoardId);
    },
    [subscribedBoardId, dispatchCamera, open],
  );

  const onAddPosition = useCallback(
    (request: AddAssignmentRequest): void => {
      void send('addAssignment', request);
    },
    [send],
  );

  const onAddGroup = useCallback(
    (request: AddCallingGroupRequest): void => {
      void send('addCallingGroup', request);
    },
    [send],
  );

  const onSetOversight = useCallback(
    (request: SetOversightRequest): void => {
      void send('setOversight', request);
    },
    [send],
  );

  const onAddToDugout = useCallback(
    (id: MemberId): void => {
      void send('addToDugout', { memberId: id });
    },
    [send],
  );

  const proposals = useMemo(
    () => (boards === null ? [] : [...boards.proposals].sort(byTabOrder)),
    [boards],
  );
  const readOnly = proposal === null || proposal.status === 'accepted';
  const tabBoardIds = useMemo(
    () => (boards === null ? [] : [boards.current?.boardId ?? '', ...proposals.map((item) => item.boardId)]),
    [boards, proposals],
  );
  const ready = board !== null && ward !== null;
  const presentTitle = proposal === null ? 'Current' : proposal.name;
  const presentStatus: PresentationStatus =
    proposal === null ? 'current' : proposal.status === 'accepted' ? 'accepted' : 'draft';

  const { removed, summaryRows } = useMemo<{
    removed: RemovedState | undefined;
    summaryRows: RemovedRows | null;
  }>(() => {
    if (
      proposal === null ||
      baseline === null ||
      board === null ||
      ward === null ||
      currentBoard === null ||
      currentBoard.kind !== 'current'
    ) {
      return { removed: undefined, summaryRows: null };
    }
    const fullProposal: Proposal = {
      id: proposal.id,
      name: proposal.name,
      status: proposal.status,
      rationale: proposal.rationale,
      accepted: null,
      tabOrder: 0,
      createdAt: '',
      updatedAt: '',
      baseline,
      board,
    };
    return {
      removed: removedState(fullProposal, currentBoard, ward),
      summaryRows: removedRows(fullProposal, currentBoard, ward),
    };
  }, [proposal, baseline, board, ward, currentBoard]);

  if (presenting && ready && !hidden) {
    return (
      <div className="shell" ref={shellRef}>
        <PresentMode
          board={board}
          ward={ward}
          baseline={baseline}
          title={presentTitle}
          status={presentStatus}
          baselineCapturedAt={null}
          showNeedsApproval={settings?.showNeedsApproval ?? false}
          onExit={() => {
            setPresenting(false);
          }}
        />
      </div>
    );
  }

  return (
    <div
      className="shell"
      ref={shellRef}
      onKeyDownCapture={(event) => {
        if (hidden) event.stopPropagation();
      }}
    >
      <header className="shell-header">
        <div className="shell-brand">
          <BrandMark />
          <span>WardBoard</span>
        </div>
        <div className="shell-tabs" role="tablist" aria-label="Boards">
          {boards?.current === undefined || boards.current === null ? null : (
            <TabButton
              selected={subscribedBoardId === boards.current.boardId}
              onSelect={() => {
                selectBoard(boards.current === null ? '' : boards.current.boardId);
              }}
            >
              {'Current '}
              <span className="shell-tab-meta">{`imported ${formatUtc(TAB_DATE, boards.current.importedAt)}`}</span>
            </TabButton>
          )}
          {proposals.map((item) => (
            <TabButton
              key={item.id}
              selected={subscribedBoardId === item.boardId}
              onSelect={() => {
                selectBoard(item.boardId);
              }}
            >
              {item.status === 'accepted' ? (
                <>
                  {`${item.name} `}
                  <span className="shell-tab-meta">Accepted</span>
                </>
              ) : (
                item.name
              )}
            </TabButton>
          ))}
          <StartProposalTabButton
            onClick={() => {
              setSummaryOpen(false);
              setAcceptedOpen(false);
              setStartProposalOpen(true);
            }}
          />
        </div>
        <ShellSearch
          board={board}
          ward={ward}
          tabBoardIds={tabBoardIds}
          readOnly={readOnly}
          onSelectBoard={selectBoard}
          onCameraChange={dispatchCamera}
        />
        {me === null ? null : (
          <p className="shell-account">
            <span className="shell-account-name">{me.displayName}</span>
            <span className="shell-account-role">{roleLabel(me.role)}</span>
          </p>
        )}
        {me === null ? null : <SettingsLink />}
        {me !== null && authMode === 'oidc' && onSignOut !== undefined ? (
          <button
            type="button"
            className="shell-signout-btn"
            disabled={signingOut}
            onClick={() => {
              if (signingOut) return;
              setSigningOut(true);
              void Promise.resolve(onSignOut()).finally(() => {
                setSigningOut(false);
              });
            }}
          >
            {signingOut ? 'Signing out…' : 'Sign out'}
          </button>
        ) : null}
        <Button
          variant="secondary"
          disabled={!ready}
          onClick={() => {
            setPresenting(true);
          }}
        >
          Present
        </Button>
        <ConnectionIndicator />
      </header>
      <main className="shell-main">
        {acceptedOpen ? (
          <AcceptedMode
            key={proposal === null ? 'current' : proposal.id}
            openedFromProposalId={proposal === null ? null : proposal.id}
            proposal={proposal}
            baseline={baseline}
            board={board}
            ward={ward}
            current={currentBoard}
            onExit={() => {
              setAcceptedOpen(false);
            }}
          />
        ) : summaryOpen && proposal !== null ? (
          <>
            <StartProposal
              isOpen={!hidden && startProposalOpen}
              onOpen={() => {
                setStartProposalOpen(true);
              }}
              onClose={() => {
                setStartProposalOpen(false);
              }}
            />
            <SummaryMode
              proposal={proposal}
              baseline={baseline}
              board={board}
              ward={ward}
              current={currentBoard}
              importedAt={boards?.current?.importedAt ?? null}
              onExit={() => {
                setSummaryOpen(false);
              }}
            />
          </>
        ) : (
          <>
            {ready ? (
              <section className="shell-status-strip" aria-label="Board status">
                <StatusBadge proposal={proposal} />
                <p className="shell-date">
                  {proposal === null
                    ? `Imported ${formatUtc(IMPORTED_DATE, boards?.current?.importedAt ?? '')}`
                    : 'Compared with its baseline'}
                </p>
                <Counts board={board} proposal={proposal} baseline={baseline} />
                {proposal !== null ? (
                  <Button
                    variant="secondary"
                    className="shell-summary-button"
                    onClick={() => {
                      setSummaryOpen(true);
                    }}
                  >
                    Summary
                  </Button>
                ) : null}
                {proposal !== null || (boards?.proposals.some((item) => item.status === 'accepted' && typeof item.acceptedAt === 'string') ?? false) ? (
                  <Button
                    variant="secondary"
                    className="shell-summary-button"
                    onClick={() => {
                      setAcceptedOpen(true);
                    }}
                  >
                    {proposal !== null ? 'Status' : 'Accepted proposals'}
                  </Button>
                ) : null}
              </section>
            ) : null}
            <StartProposal
              isOpen={!hidden && startProposalOpen}
              onOpen={() => {
                setStartProposalOpen(true);
              }}
              onClose={() => {
                setStartProposalOpen(false);
              }}
            />
            <div className="shell-body">
              <SyncBanner />
              <p className="shell-status" role="status" data-state={health}>
                {STATUS_TEXT[health]}
              </p>
              {proposal !== null && summaryRows !== null ? <RemovedSummary rows={summaryRows} /> : null}
              {ready ? (
                <>
                  <EditingLayer
                    board={board}
                    ward={ward}
                    proposal={proposal}
                    baseline={baseline}
                    me={me}
                    readOnly={readOnly}
                    onCameraChange={dispatchCamera}
                  >
                    <div
                      className="shell-canvas"
                      onClick={(event) => {
                        const target = event.target;
                        if (!(target instanceof Element)) return;
                        if (target.closest('button, a, input, textarea, select')) return;
                        if (target.closest('[data-member-id]')) return;
                        if (target.closest('[data-zoom-target]')) return;
                        setSelectedMemberId(null);
                      }}
                    >
                      <BoardCanvas
                        board={board}
                        ward={ward}
                        baseline={baseline}
                        readOnly={readOnly}
                        removed={removed}
                        savedCameraRef={savedCameraRef}
                        cameraDispatchRef={cameraDispatchRef}
                        onSelectMember={setSelectedMemberId}
                        onOpenNotes={setNotesMemberId}
                        onAddPosition={onAddPosition}
                        onAddGroup={onAddGroup}
                        onSetOversight={onSetOversight}
                        onAddToDugout={onAddToDugout}
                      />
                    </div>
                  </EditingLayer>
                  {hidden ? null : (
                    <PersonPanel
                      board={board}
                      ward={ward}
                      readOnly={readOnly}
                      selectedMemberId={selectedMemberId}
                      onClearSelection={() => {
                        setSelectedMemberId(null);
                      }}
                      notesMemberId={notesMemberId}
                      onOpenNotes={(id) => {
                        setNotesMemberId(id);
                      }}
                      onCloseNotes={() => {
                        setNotesMemberId(null);
                      }}
                      onSelectMember={(id) => {
                        setSelectedMemberId(id);
                      }}
                    />
                  )}
                </>
              ) : (
                <p className="shell-loading">Loading board…</p>
              )}
            </div>
          </>
        )}
      </main>
    </div>
  );
}

function TabButton({
  selected,
  onSelect,
  children,
}: {
  selected: boolean;
  onSelect: () => void;
  children: ReactNode;
}): ReactElement {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (selected && typeof ref.current?.scrollIntoView === 'function') {
      ref.current.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }, [selected]);
  return (
    <button ref={ref} type="button" role="tab" className="shell-tab" aria-selected={selected} onClick={onSelect}>
      {children}
    </button>
  );
}

function StatusBadge({ proposal }: { proposal: ProposalView | null }): ReactElement {
  if (proposal === null) return <span className="shell-badge shell-badge-current">CURRENT</span>;
  if (proposal.status === 'accepted') return <span className="shell-badge shell-badge-accepted">ACCEPTED</span>;
  return <span className="shell-badge shell-badge-proposed">PROPOSED</span>;
}

function BoardCanvas({
  board,
  ward,
  baseline,
  readOnly,
  removed,
  savedCameraRef,
  cameraDispatchRef,
  onSelectMember,
  onOpenNotes,
  onAddPosition,
  onAddGroup,
  onSetOversight,
  onAddToDugout,
}: {
  board: Board;
  ward: Ward;
  baseline: Board | null;
  readOnly: boolean;
  removed: RemovedState | undefined;
  savedCameraRef: RefObject<Camera>;
  cameraDispatchRef: RefObject<((action: CameraAction) => void) | null>;
  onSelectMember: (id: string | null) => void;
  onOpenNotes: (id: string) => void;
  onAddPosition: (request: AddAssignmentRequest) => void;
  onAddGroup: (request: AddCallingGroupRequest) => void;
  onSetOversight: (request: SetOversightRequest) => void;
  onAddToDugout: (memberId: MemberId) => void;
}): ReactElement {
  const [camera, dispatch] = useReducer(cameraReducer, undefined, () => savedCameraRef.current);
  const [selection, setSelection] = useState<ZoomTarget | null>(null);
  const fallbackKey = useRef<string | null>(null);
  const prevBoardIdRef = useRef(board.id);

  const handleCameraChange = useCallback(
    (action: CameraAction): void => {
      savedCameraRef.current = cameraReducer(savedCameraRef.current, action);
      dispatch(action);
    },
    [savedCameraRef],
  );

  useLayoutEffect(() => {
    cameraDispatchRef.current = dispatch;
    return () => {
      cameraDispatchRef.current = null;
    };
  }, [cameraDispatchRef, dispatch]);

  useEffect(() => {
    if (prevBoardIdRef.current !== board.id) {
      prevBoardIdRef.current = board.id;
      setSelection(null);
    }
  }, [board.id]);

  const shown = safeCamera(board, camera);

  useLayoutEffect(() => {
    if (shown.level === camera.level) return;
    // One step per commit. StrictMode runs this effect twice; clearing the
    // key in cleanup would drop a second level.
    const key = `${board.id}:${String(board.version)}:${String(camera.level)}:${camera.orgId ?? ''}:${camera.groupId ?? ''}`;
    if (fallbackKey.current === key) return;
    fallbackKey.current = key;
    handleCameraChange({ type: 'up' });
  }, [board, camera, shown.level, handleCameraChange]);

  const onSelect = useCallback(
    (target: SelectTarget): void => {
      if (target.kind === 'member') {
        onSelectMember(target.id);
        return;
      }
      onSelectMember(null);
      setSelection(target);
    },
    [onSelectMember],
  );

  // Key level rendering on structural level/org/group only so pan/zoom x/y/scale
  // ticks do not recompute WardOverview/OrganizationView/GroupDetail.
  const renderedLevel = useMemo(
    () =>
      renderBoardLevel(
        { level: shown.level, orgId: shown.orgId, groupId: shown.groupId, scale: 1, x: 0, y: 0 },
        {
          board,
          ward,
          baseline,
          selection,
          readOnly,
          removed,
          onAddPosition,
          onAddGroup,
          onSetOversight,
          onAddToDugout,
          onCameraChange: handleCameraChange,
        },
      ),
    [
      shown.level,
      shown.orgId,
      shown.groupId,
      board,
      ward,
      baseline,
      selection,
      readOnly,
      removed,
      onAddPosition,
      onAddGroup,
      onSetOversight,
      onAddToDugout,
      handleCameraChange,
    ],
  );

  const renderLevel = useCallback(() => renderedLevel, [renderedLevel]);

  return (
    <Canvas
      camera={shown}
      onCameraChange={handleCameraChange}
      onSelect={onSelect}
      onOpenNotes={onOpenNotes}
      selection={selection}
      renderLevel={renderLevel}
    />
  );
}

const Counts = memo(function Counts({
  board,
  proposal,
  baseline,
}: {
  board: Board;
  proposal: ProposalView | null;
  baseline: Board | null;
}): ReactElement {
  const vacant = useMemo(() => vacancies(board).length, [board]);
  const diff = useMemo(
    () => (proposal !== null && baseline !== null ? diffBoards(baseline, board) : null),
    [proposal, baseline, board],
  );
  return (
    <div className="shell-counts">
      {diff === null ? null : (
        <>
          <span className="shell-count shell-count-callings">{`+ ${String(diff.callings.length)} suggested callings`}</span>
          <span className="shell-count shell-count-releases">{`\u2212 ${String(diff.releases.length)} suggested releases`}</span>
        </>
      )}
      <span className="shell-count shell-count-vacant">{`${String(vacant)} vacant positions`}</span>
    </div>
  );
});
