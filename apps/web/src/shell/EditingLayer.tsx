import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactElement,
  type ReactNode,
} from 'react';
import {
  callingGroupId,
  callingsOf,
  type Board,
  type CallingGroupId,
  type Ward,
} from '@wardboard/core';
import type { CameraAction, ZoomTarget } from '../features/canvas/camera.ts';
import { DndSurface } from '../features/dnd/DndSurface.tsx';
import type { DropOp } from '../features/dnd/types.ts';
import { DugoutPanel } from '../features/dugout/DugoutPanel.tsx';
import { SearchBox, type SearchHighlight, type SearchTarget } from '../features/search/SearchBox.tsx';
import { Button } from '../design/Button.tsx';
import type { SyncClient } from '../sync/client.ts';
import type { Me, ProposalView } from '../sync/protocol.ts';
import { useSyncClient, useSyncSelector } from '../sync/react.tsx';
import { committedListPosition, coreProposal, sendOpsWithApproval, useCommittedBoard } from './shared-edit.ts';
import './editing.css';

export { committedListPosition };

const EMPTY_HIGHLIGHT: SearchHighlight = { memberIds: [], positionIds: [] };

type HighlightStore = {
  value: SearchHighlight;
  listeners: Set<() => void>;
};

const highlightStores = new WeakMap<SyncClient, HighlightStore>();

function getHighlightStore(client: SyncClient): HighlightStore {
  let store = highlightStores.get(client);
  if (store === undefined) {
    store = { value: EMPTY_HIGHLIGHT, listeners: new Set() };
    highlightStores.set(client, store);
  }
  return store;
}

function setClientHighlight(client: SyncClient, next: SearchHighlight): void {
  const store = getHighlightStore(client);
  const sameMembers =
    store.value.memberIds.length === next.memberIds.length &&
    store.value.memberIds.every((id, index) => id === next.memberIds[index]);
  const samePositions =
    store.value.positionIds.length === next.positionIds.length &&
    store.value.positionIds.every((id, index) => id === next.positionIds[index]);
  if (sameMembers && samePositions) return;
  store.value = next;
  for (const listener of [...store.listeners]) listener();
}

function useSearchHighlight(client: SyncClient): SearchHighlight {
  return useSyncExternalStore(
    (onStoreChange) => {
      const store = getHighlightStore(client);
      store.listeners.add(onStoreChange);
      return () => {
        store.listeners.delete(onStoreChange);
      };
    },
    () => getHighlightStore(client).value,
    () => EMPTY_HIGHLIGHT,
  );
}

/** The element search focuses when a person has no calling. */
const DUGOUT_REGION_ID = 'wb-editing-dugout';

/**
 * Phone widths (the dugout stacks under the canvas) and touch-primary screens.
 * Phones get their own interaction model (SPEC §10, B-032), so desktop drag and
 * drop stays off there and a swipe on a card scrolls the page.
 */
export const NO_DRAG_MEDIA = '(max-width: 1023px), (hover: none) and (pointer: coarse)';

function subscribeNoDrag(onChange: () => void): () => void {
  if (typeof window.matchMedia !== 'function') return () => undefined;
  const list = window.matchMedia(NO_DRAG_MEDIA);
  list.addEventListener('change', onChange);
  return () => {
    list.removeEventListener('change', onChange);
  };
}

function readNoDrag(): boolean {
  // Without matchMedia (jsdom), the shell is the desktop one.
  return typeof window.matchMedia === 'function' && window.matchMedia(NO_DRAG_MEDIA).matches;
}

/** True while the window is phone-sized or touch-primary; follows changes. */
function useNoDrag(): boolean {
  return useSyncExternalStore(subscribeNoDrag, readNoDrag, () => false);
}

const ZOOM_TARGET_PATTERN = /^(org|group):(.+)$/u;

function parseZoomTarget(value: string): ZoomTarget | null {
  const match = ZOOM_TARGET_PATTERN.exec(value);
  const kind = match?.[1];
  const id = match?.[2];
  if (id === undefined || id.length === 0) return null;
  if (kind === 'org') return { kind: 'org', id };
  if (kind === 'group') return { kind: 'group', id };
  return null;
}

export interface EditingLayerProps {
  readonly board: Board;
  readonly ward: Ward;
  /** The proposal view from the sync state, or null on Current. */
  readonly proposal: ProposalView | null;
  readonly baseline: Board | null;
  readonly me: Me | null;
  /** Current and Accepted boards. */
  readonly readOnly: boolean;
  readonly onCameraChange: (action: CameraAction) => void;
  readonly children: ReactNode;
}

/**
 * Desktop editing: one drag-and-drop surface around the canvas and the dugout
 * panel. Each completed drop is sent to the server one operation at a time.
 */
export function EditingLayer({
  board,
  ward,
  proposal,
  baseline,
  me,
  readOnly,
  onCameraChange,
  children,
}: EditingLayerProps): ReactElement {
  const client = useSyncClient();
  const highlight = useSearchHighlight(client);
  const layerRef = useRef<HTMLDivElement>(null);
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const { boardRef, mountedRef, committedBoard } = useCommittedBoard(board);

  const highlightActive = highlight.memberIds.length > 0 || highlight.positionIds.length > 0;

  useLayoutEffect(() => {
    const root = layerRef.current;
    if (root === null) return;
    const memberSet = new Set<string>(highlight.memberIds);
    const positionSet = new Set<string>(highlight.positionIds);
    for (const node of root.querySelectorAll<HTMLElement>('[data-search-highlighted]')) {
      node.removeAttribute('data-search-highlighted');
    }
    if (memberSet.size === 0 && positionSet.size === 0) return;
    for (const node of root.querySelectorAll<HTMLElement>('[data-member-id], [data-position-id]')) {
      const member = node.getAttribute('data-member-id');
      const position = node.getAttribute('data-position-id');
      if (
        (member !== null && memberSet.has(member)) ||
        (position !== null && positionSet.has(position))
      ) {
        node.setAttribute('data-search-highlighted', 'true');
      }
    }
  }, [highlight, board, children]);

  function fail(message: string): void {
    if (mountedRef.current) setFailure(message);
  }

  async function sendAll(ops: readonly DropOp[]): Promise<void> {
    const result = await sendOpsWithApproval({
      ops,
      before: boardRef.current,
      send: client.send,
      committedBoard,
    });
    if (result.ok) return;
    if (result.approvalPositionMissing) {
      fail(result.message);
      return;
    }
    // Offline, stale, and rejected ops are already surfaced by SyncBanner (B-037).
    if (result.code === 'offline' || result.code === 'cancelled') return;
    const notice = client.getState().notice;
    if (notice !== null && (notice.kind === 'stale' || notice.kind === 'rejected')) return;
    fail(result.message);
  }

  function onCommit(ops: readonly DropOp[]): void {
    setFailure(null);
    setSending(true);
    void sendAll(ops).finally(() => {
      if (mountedRef.current) setSending(false);
    });
  }

  function onHoverOpen(value: string): void {
    const target = parseZoomTarget(value);
    if (target !== null) onCameraChange({ type: 'enter', target });
  }

  const noDrag = useNoDrag();
  const core = coreProposal(proposal, baseline, board);
  // Without the baseline, approvals can't be checked, so nothing is draggable yet.
  const locked = readOnly || noDrag || core === null || sending;

  return (
    <div
      ref={layerRef}
      className="editing-layer"
      {...(highlightActive ? { 'data-search-filter-active': 'true' } : {})}
    >
      {failure === null ? null : (
        <div role="alert" className="editing-alert">
          <p className="editing-alert-text">{`Couldn't apply the change: ${failure}`}</p>
          <Button
            variant="secondary"
            onClick={() => {
              setFailure(null);
            }}
          >
            Dismiss
          </Button>
        </div>
      )}
      {!readOnly && noDrag ? (
        <p className="editing-no-drag-hint">
          Drag and drop is off in narrow or touch windows. Widen the window to drag cards.
        </p>
      ) : null}
      <DndSurface
        board={board}
        ward={ward}
        proposal={readOnly ? null : core}
        me={{ displayName: me?.displayName ?? '' }}
        readOnly={locked}
        onCommit={onCommit}
        onHoverOpen={onHoverOpen}
      >
        <div className="editing-layout">
          <div className="editing-canvas">{children}</div>
          <div className="editing-dugout" id={DUGOUT_REGION_ID} tabIndex={-1} data-editing-dugout="">
            <DugoutPanel board={board} ward={ward} />
          </div>
        </div>
      </DndSurface>
    </div>
  );
}

/** The root board group of a calling group (nested groups walk up their parents). */
function rootBoardGroup(board: Board, groupId: CallingGroupId): string | null {
  const seen = new Set<string>();
  let group = board.callingGroups[groupId];
  while (group !== undefined && !seen.has(group.id)) {
    seen.add(group.id);
    if (group.parent.kind === 'boardGroup') return group.parent.id;
    group = board.callingGroups[group.parent.id];
  }
  return null;
}

function zoomToGroup(board: Board, groupId: CallingGroupId, dispatch: (action: CameraAction) => void): boolean {
  const org = rootBoardGroup(board, groupId);
  if (org === null) return false;
  dispatch({ type: 'fit' });
  dispatch({ type: 'enter', target: { kind: 'org', id: org } });
  dispatch({ type: 'enter', target: { kind: 'group', id: groupId } });
  return true;
}

function SearchIcon(): ReactElement {
  return (
    <svg className="shell-search-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </svg>
  );
}

export interface ShellSearchProps {
  readonly board: Board | null;
  readonly ward: Ward | null;
  /** Board ids still listed as tabs (Current and proposals). */
  readonly tabBoardIds: readonly string[];
  readonly readOnly: boolean;
  readonly onSelectBoard: (boardId: string) => void;
  readonly onCameraChange: (action: CameraAction) => void;
}

/**
 * The header search. Boards seen this session stay searchable under
 * "All proposals & Current"; the active board is always the live one.
 */
export function ShellSearch({
  board,
  ward,
  tabBoardIds,
  readOnly,
  onSelectBoard,
  onCameraChange,
}: ShellSearchProps): ReactElement {
  const client = useSyncClient();
  const status = useSyncSelector((state) => state.status);
  const { send, fetchBoard } = client;
  const rootRef = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState<ReadonlyMap<string, Board>>(() => new Map());
  const seenRef = useRef(seen);
  seenRef.current = seen;
  const [wideScope, setWideScope] = useState(false);
  const mountedRef = useRef(true);
  const wideVisitRef = useRef(0);
  const requestedIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      wideVisitRef.current += 1;
      requestedIdsRef.current.clear();
      setClientHighlight(client, EMPTY_HIGHLIGHT);
    };
  }, [client]);

  useEffect(() => {
    if (board === null) return;
    setSeen((previous) => {
      if (previous.get(board.id) === board) return previous;
      const next = new Map(previous);
      next.set(board.id, board);
      return next;
    });
  }, [board]);

  useEffect(() => {
    if (wideScope) return;
    wideVisitRef.current += 1;
    requestedIdsRef.current.clear();
  }, [wideScope]);

  useEffect(() => {
    if (!wideScope || status !== 'live' || board === null) return;
    const visit = wideVisitRef.current;
    for (const id of tabBoardIds) {
      if (id === '' || id === board.id || seenRef.current.has(id) || requestedIdsRef.current.has(id)) continue;
      requestedIdsRef.current.add(id);
      void fetchBoard(id).then((fetched) => {
        requestedIdsRef.current.delete(id);
        if (!mountedRef.current || wideVisitRef.current !== visit || fetched === null) return;
        setSeen((previous) => {
          if (previous.get(fetched.id) === fetched) return previous;
          const next = new Map(previous);
          next.set(fetched.id, fetched);
          return next;
        });
      });
    }
  }, [wideScope, status, board, tabBoardIds, fetchBoard]);

  if (board === null || ward === null) {
    return (
      <label className="shell-search-field">
        <SearchIcon />
        <input
          className="shell-search"
          type="search"
          aria-label="Search people, callings, tags"
          placeholder="Search people, callings, tags"
          readOnly
        />
      </label>
    );
  }

  const active = board;
  const others = [...seen.values()].filter((item) => item.id !== active.id && tabBoardIds.includes(item.id));

  function leaveSearch(): void {
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && rootRef.current?.contains(focused) === true) focused.blur();
  }

  function openDugout(): void {
    const region = document.getElementById(DUGOUT_REGION_ID);
    if (region === null) return;
    if (typeof region.scrollIntoView === 'function') region.scrollIntoView({ block: 'nearest' });
    region.focus({ preventScroll: true });
  }

  /** Zooms to a group on `boardId`, opening that board first when it isn't active. */
  function goToGroup(boardId: string, groupId: CallingGroupId): void {
    const target = boardId === active.id ? active : seen.get(boardId);
    if (target === undefined) return;
    if (boardId !== active.id) onSelectBoard(boardId);
    zoomToGroup(target, groupId, onCameraChange);
  }

  function onNavigate(target: SearchTarget): void {
    switch (target.kind) {
      case 'person': {
        const first = callingsOf(active, target.memberId)[0];
        leaveSearch();
        if (first === undefined) {
          openDugout();
          return;
        }
        zoomToGroup(active, first.callingGroupId, onCameraChange);
        return;
      }
      case 'calling':
        leaveSearch();
        goToGroup(target.boardId, target.callingGroupId);
        return;
      case 'group': {
        leaveSearch();
        if (target.groupKind === 'callingGroup') {
          goToGroup(target.boardId, callingGroupId(target.id));
          return;
        }
        if (target.boardId !== active.id) onSelectBoard(target.boardId);
        onCameraChange({ type: 'fit' });
        onCameraChange({ type: 'enter', target: { kind: 'org', id: target.id } });
        return;
      }
      case 'tag':
        // SearchBox presses the tag filter; matches are highlighted, nothing moves.
        return;
    }
  }

  return (
    <div className="editing-search" ref={rootRef}>
      <SearchBox
        ward={ward}
        active={active}
        boards={[active, ...others]}
        readOnly={readOnly}
        onNavigate={onNavigate}
        onAddToDugout={(request) => {
          void send('addToDugout', request);
        }}
        onHighlight={(next) => {
          setClientHighlight(client, next);
        }}
        onScopeChange={setWideScope}
        onClose={() => undefined}
      />
    </div>
  );
}
