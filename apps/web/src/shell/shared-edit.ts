import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import type { AssignmentId, Board, BoardId, MemberId, PositionId, Proposal } from '@wardboard/core';
import type { OpKind } from '@wardboard/server';
import type { OpOutcome } from '../sync/client.ts';
import type { ProposalView } from '../sync/protocol.ts';

/** One server operation sent by desktop or phone editing. */
export type EditableOp = {
  readonly kind: OpKind;
  readonly request: object;
};

export type BoardWaiter = {
  readonly boardId: BoardId;
  readonly version: number;
  readonly resolve: (board: Board | null) => void;
};

export type SendOpsResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly code: string;
      readonly message: string;
      readonly approvalPositionMissing?: true;
    };

/** The core proposal DndSurface / preflight needs, or null on Current or before the baseline loads. */
export function coreProposal(view: ProposalView | null, baseline: Board | null, board: Board): Proposal | null {
  if (view === null || baseline === null || board.kind !== 'proposal') return null;
  return {
    id: view.id,
    name: view.name,
    rationale: view.rationale,
    status: view.status,
    // Only Draft proposals are edited here; acceptance details never matter to a placement.
    accepted: null,
    baseline,
    board,
    tabOrder: 0,
    createdAt: '',
    updatedAt: '',
  };
}

/**
 * B-031. The position the server gave `member` in `assignment`: one the member
 * holds on the committed board, did not hold before the drop, and has no approval.
 */
export function committedListPosition(
  before: Board,
  committed: Board,
  assignment: AssignmentId,
  member: MemberId,
): PositionId | null {
  const approved = new Set(
    committed.approvals.filter((approval) => approval.memberId === member).map((approval) => approval.positionId),
  );
  const candidates = Object.values(committed.positions)
    .filter(
      (position) =>
        position.assignmentId === assignment &&
        committed.placements[position.id] === member &&
        before.placements[position.id] !== member &&
        !approved.has(position.id),
    )
    .sort((left, right) => left.order - right.order || left.id.localeCompare(right.id, 'en'));
  return candidates[0]?.id ?? null;
}

/**
 * Tracks the latest synced board and lets async edit sequences await a committed
 * server version on the same board (resolving `null` if another board opens or
 * the component unmounts).
 */
export function useCommittedBoard(board: Board): {
  readonly boardRef: RefObject<Board>;
  readonly mountedRef: RefObject<boolean>;
  readonly committedBoard: (boardId: BoardId, version: number) => Promise<Board | null>;
} {
  const boardRef = useRef(board);
  const waitersRef = useRef<BoardWaiter[]>([]);
  const mountedRef = useRef(true);

  useLayoutEffect(() => {
    boardRef.current = board;
    const waiting = waitersRef.current;
    if (waiting.length === 0) return;
    waitersRef.current = waiting.filter((waiter) => {
      if (waiter.boardId !== board.id) {
        waiter.resolve(null);
        return false;
      }
      if (board.version >= waiter.version) {
        waiter.resolve(board);
        return false;
      }
      return true;
    });
  }, [board]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      const waiting = waitersRef.current;
      waitersRef.current = [];
      for (const waiter of waiting) waiter.resolve(null);
    };
  }, []);

  function committedBoard(boardId: BoardId, version: number): Promise<Board | null> {
    const shown = boardRef.current;
    if (shown.id !== boardId) return Promise.resolve(null);
    if (shown.version >= version) return Promise.resolve(shown);
    return new Promise((resolve) => {
      waitersRef.current = [...waitersRef.current, { boardId, version, resolve }];
    });
  }

  return { boardRef, mountedRef, committedBoard };
}

function isAddToListRequest(request: object): request is { readonly assignmentId: AssignmentId } {
  return 'assignmentId' in request && typeof (request as { assignmentId?: unknown }).assignmentId === 'string';
}

function isApprovePlacementRequest(request: object): request is { readonly memberId: MemberId } {
  return 'memberId' in request && typeof (request as { memberId?: unknown }).memberId === 'string';
}

/**
 * Sends a placement sequence one operation at a time, resolving the server-assigned
 * list position id before any follow-up `approvePlacement` (B-031).
 */
export async function sendOpsWithApproval({
  ops,
  before,
  send,
  committedBoard,
}: {
  readonly ops: readonly EditableOp[];
  readonly before: Board;
  readonly send: (kind: OpKind, request: object) => Promise<OpOutcome>;
  readonly committedBoard: (boardId: BoardId, version: number) => Promise<Board | null>;
}): Promise<SendOpsResult> {
  const placement = ops[0];
  let placed: Extract<OpOutcome, { ok: true }> | null = null;
  for (const op of ops) {
    let next: EditableOp = op;
    if (
      op.kind === 'approvePlacement' &&
      placement?.kind === 'addToList' &&
      placed !== null &&
      isAddToListRequest(placement.request) &&
      isApprovePlacementRequest(op.request)
    ) {
      // B-031: a full list gets a position the server names. Approve that one.
      const committed = await committedBoard(before.id, placed.version);
      const positionId =
        committed === null
          ? null
          : committedListPosition(before, committed, placement.request.assignmentId, op.request.memberId);
      if (positionId === null) {
        return {
          ok: false,
          code: 'approval_position_missing',
          message: "the new position for this approval wasn't found on the saved board",
          approvalPositionMissing: true,
        };
      }
      next = { kind: 'approvePlacement', request: { memberId: op.request.memberId, positionId } };
    }
    const outcome = await send(next.kind, next.request);
    if (!outcome.ok) {
      return { ok: false, code: outcome.code, message: outcome.message };
    }
    if (op === placement) placed = outcome;
  }
  return { ok: true };
}
