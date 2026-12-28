import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  boardGroupId,
  callingGroupId,
  removedState,
  type AddAssignmentRequest,
  type AddCallingGroupRequest,
  outOfUnitMembers,
  type Board,
  type BoardGroupId,
  type MemberId,
  type Proposal,
  type RemovedState,
  type SetOversightRequest,
  type Ward,
} from '@wardboard/core';
import type { Camera, CameraAction, ZoomTarget } from '../features/canvas/camera.ts';
import { AaronicView } from '../features/aaronic/AaronicView.tsx';
import { GroupDetail } from '../features/group-view/GroupDetail.tsx';
import { OutOfUnitTile } from '../features/out-of-unit/OutOfUnitTile.tsx';
import { OutOfUnitView } from '../features/out-of-unit/OutOfUnitView.tsx';
import { OrganizationView } from '../features/org-view/OrganizationView.tsx';
import { removedRows, type RemovedRows } from '../features/removed/rows.ts';
import { WardOverview } from '../features/ward-overview/WardOverview.tsx';
import type { ProposalView } from '../sync/protocol.ts';
import { useSync } from '../sync/react.tsx';
import { CallingTagsPanel } from './TagsWiring.tsx';

/** The zoom-target id of the Out-of-Unit area; it is not a board group. */
export const OUT_OF_UNIT_ID = 'out-of-unit';

export interface BoardLevelContext {
  readonly board: Board;
  readonly ward: Ward;
  readonly baseline: Board | null;
  readonly selection: ZoomTarget | null;
  readonly readOnly: boolean;
  readonly removed?: RemovedState | undefined;
  readonly onAddPosition: (request: AddAssignmentRequest) => void;
  readonly onAddGroup: (request: AddCallingGroupRequest) => void;
  readonly onSetOversight: (request: SetOversightRequest) => void;
  readonly onCameraChange: (action: CameraAction) => void;
  readonly onAddToDugout?: ((memberId: MemberId) => void) | undefined;
  readonly onOpenBishopric?: (() => void) | undefined;
}

function overviewSelection(selection: ZoomTarget | null): BoardGroupId | undefined {
  if (selection === null || selection.kind !== 'org') return undefined;
  return boardGroupId(selection.id);
}

export function renderBoardLevel(levelCamera: Camera, ctx: BoardLevelContext): ReactNode {
  if (levelCamera.level === 1) {
    return (
      <>
        <WardOverview
          board={ctx.board}
          ward={ctx.ward}
          baseline={ctx.baseline}
          selectedId={overviewSelection(ctx.selection)}
        />
        {outOfUnitMembers(ctx.ward).length === 0 ? null : (
          <div
            className="shell-out-of-unit"
            style={{ padding: '24px 0' }}
            data-zoom-target={`org:${OUT_OF_UNIT_ID}`}
          >
            <OutOfUnitTile
              ward={ctx.ward}
              onOpen={() => {
                ctx.onCameraChange({ type: 'enter', target: { kind: 'org', id: OUT_OF_UNIT_ID } });
              }}
            />
          </div>
        )}
      </>
    );
  }
  if (levelCamera.level === 2 && levelCamera.orgId === OUT_OF_UNIT_ID) {
    return (
      <OutOfUnitView
        board={ctx.board}
        ward={ctx.ward}
        readOnly={ctx.readOnly}
        onAddToDugout={ctx.onAddToDugout ?? (() => undefined)}
      />
    );
  }
  if (levelCamera.level === 2 && levelCamera.orgId !== null) {
    const orgId = boardGroupId(levelCamera.orgId);
    const group = ctx.board.boardGroups[orgId];
    if (group?.key === 'aaronic_priesthood') {
      const bishopric = Object.values(ctx.board.boardGroups).find((g) => g.key === 'bishopric');
      const onOpenBishopric =
        ctx.onOpenBishopric ??
        (bishopric === undefined
          ? undefined
          : () => {
              ctx.onCameraChange({ type: 'up' });
              ctx.onCameraChange({ type: 'enter', target: { kind: 'org', id: bishopric.id } });
            });
      return (
        <AaronicView
          board={ctx.board}
          ward={ctx.ward}
          baseline={ctx.baseline}
          boardGroupId={orgId}
          readOnly={ctx.readOnly}
          removed={ctx.removed}
          onSetOversight={ctx.onSetOversight}
          onOpenBishopric={onOpenBishopric}
        />
      );
    }
    return (
      <OrganizationView
        board={ctx.board}
        ward={ctx.ward}
        baseline={ctx.baseline}
        boardGroupId={orgId}
        removed={ctx.removed}
      />
    );
  }
  if (levelCamera.level === 3 && levelCamera.groupId !== null) {
    return (
      <>
        <GroupDetail
          board={ctx.board}
          ward={ctx.ward}
          baseline={ctx.baseline}
          callingGroupId={callingGroupId(levelCamera.groupId)}
          readOnly={ctx.readOnly}
          onAddPosition={ctx.onAddPosition}
          onAddGroup={ctx.onAddGroup}
          removed={ctx.removed}
        />
        <CallingTagsPanel board={ctx.board} ward={ctx.ward} callingGroupId={callingGroupId(levelCamera.groupId)} />
      </>
    );
  }
  return null;
}

export function useCurrentBoard(): Board | null {
  const { boards, proposal, fetchBoard, status } = useSync();
  const currentInfo = proposal !== null && boards?.current ? boards.current : null;
  const currentBoardId = currentInfo?.boardId ?? null;
  const currentVersion = currentInfo?.version ?? null;
  const cacheKey =
    currentBoardId !== null && currentVersion !== null ? `${currentBoardId}:${String(currentVersion)}` : null;
  const [currentBoards, setCurrentBoards] = useState<Record<string, Board>>({});
  const requestedKeys = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (currentBoardId === null || cacheKey === null || status !== 'live') return;
    if (currentBoards[cacheKey] !== undefined) return;
    if (requestedKeys.current.has(cacheKey)) return;
    requestedKeys.current.add(cacheKey);

    let cancelled = false;
    void fetchBoard(currentBoardId).then(
      (fetched) => {
        if (cancelled) return;
        requestedKeys.current.delete(cacheKey);
        if (fetched === null) return;
        setCurrentBoards((prev) => (prev[cacheKey] === fetched ? prev : { ...prev, [cacheKey]: fetched }));
      },
      () => {
        if (!cancelled) requestedKeys.current.delete(cacheKey);
      },
    );
    return () => {
      cancelled = true;
      requestedKeys.current.delete(cacheKey);
    };
  }, [currentBoardId, cacheKey, fetchBoard, currentBoards, status]);

  if (cacheKey === null) return null;
  return currentBoards[cacheKey] ?? null;
}

export function useRemovedState(
  proposal: ProposalView | null,
  baseline: Board | null,
  board: Board | null,
  ward: Ward | null,
  currentBoard: Board | null,
): { removed: RemovedState | undefined; summaryRows: RemovedRows | null } {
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
}
