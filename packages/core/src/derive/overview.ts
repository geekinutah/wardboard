import { diffBoards } from '../diff/index.ts';
import { deepFreeze } from '../model/freeze.ts';
import type { BoardGroupId, LineageId, MemberId, PositionId } from '../model/ids.ts';
import type { Board, BoardGroup, BoardGroupKey, CallingAssignment, CallingGroup, Position } from '../model/types.ts';
import { compareOrderThenId } from '../util/structural-order.ts';
import { rootBoardGroupOf } from './views.ts';

export interface OverviewLeader {
  readonly positionId: PositionId;
  readonly title: string;
  readonly memberId: MemberId | null;
  readonly proposed: boolean;
}

export interface OverviewTile {
  readonly boardGroupId: BoardGroupId;
  readonly name: string;
  readonly leaders: readonly OverviewLeader[];
  readonly positionCount: number;
  readonly filledCount: number;
  readonly vacantCount: number;
  readonly changeCount: number; // 0 when baseline is null
}

/** Board groups whose overview tile shows the presidency's three leaders. */
const LEADER_TILE_KEYS: ReadonlySet<BoardGroupKey> = new Set([
  'bishopric',
  'elders_quorum',
  'relief_society',
  'young_women',
  'primary',
  'sunday_school',
]);

function showsLeaders(key: BoardGroupKey | null): boolean {
  return key !== null && LEADER_TILE_KEYS.has(key);
}

function childCallingGroups(board: Board, boardGroupId: BoardGroupId): CallingGroup[] {
  return Object.values(board.callingGroups).filter(
    (group) => group.parent.kind === 'boardGroup' && group.parent.id === boardGroupId,
  );
}

function isNamedPresidency(group: CallingGroup, boardGroup: BoardGroup): boolean {
  return group.name.trim().toLowerCase() === `${boardGroup.name} Presidency`.trim().toLowerCase();
}

/** The bishopric group, or the organization's own presidency (matched by key first). Null when neither qualifies. */
function leadershipGroup(board: Board, boardGroup: BoardGroup): CallingGroup | null {
  const children = childCallingGroups(board, boardGroup.id);
  if (boardGroup.key === 'bishopric') {
    const bishopric = children.filter((group) => group.kind === 'bishopric').sort(compareOrderThenId);
    const keyed = bishopric.find((group) => group.key === 'bishopric');
    return keyed ?? bishopric[0] ?? null;
  }
  const presidencies = children.filter((group) => group.kind === 'presidency').sort(compareOrderThenId);
  const expectedKey = boardGroup.key === null ? null : `${boardGroup.key}_presidency`;
  const keyed = expectedKey === null ? undefined : presidencies.find((group) => group.key === expectedKey);
  if (keyed !== undefined) {
    return keyed;
  }
  const named = presidencies.find((group) => isNamedPresidency(group, boardGroup));
  return named ?? presidencies[0] ?? null;
}

function singlePosition(board: Board, assignment: CallingAssignment): Position {
  const matches = Object.values(board.positions).filter((position) => position.assignmentId === assignment.id);
  const position = matches[0];
  if (matches.length !== 1 || position === undefined) {
    throw new Error(`single assignment ${assignment.id} does not have one position`);
  }
  return position;
}

function leaderFromAssignment(
  board: Board,
  assignment: CallingAssignment,
  proposedPositions: ReadonlySet<PositionId>,
): OverviewLeader {
  const position = singlePosition(board, assignment);
  return {
    positionId: position.id,
    title: assignment.title,
    memberId: Object.hasOwn(board.placements, position.id) ? (board.placements[position.id] ?? null) : null,
    proposed: proposedPositions.has(position.id),
  };
}

/**
 * President, then counselors in assignment order, at most three.
 * Vacancies stay. `prominent` is not read.
 */
function leadersInGroup(
  board: Board,
  leadership: CallingGroup,
  proposedPositions: ReadonlySet<PositionId>,
): OverviewLeader[] {
  const singles = Object.values(board.assignments).filter(
    (assignment) =>
      assignment.groupId === leadership.id &&
      assignment.enabled &&
      assignment.type === 'single' &&
      (assignment.leadershipRole === 'president' || assignment.leadershipRole === 'counselor'),
  );
  const presidents = singles
    .filter((assignment) => assignment.leadershipRole === 'president')
    .sort(compareOrderThenId);
  const counselors = singles
    .filter((assignment) => assignment.leadershipRole === 'counselor')
    .sort(compareOrderThenId);
  const chosen: CallingAssignment[] = [];
  const president = presidents[0];
  if (president !== undefined) {
    chosen.push(president);
  }
  for (const counselor of counselors) {
    if (chosen.length >= 3) {
      break;
    }
    chosen.push(counselor);
  }
  return chosen.map((assignment) => leaderFromAssignment(board, assignment, proposedPositions));
}

function tileLeaders(
  board: Board,
  boardGroup: BoardGroup,
  proposedPositions: ReadonlySet<PositionId>,
): OverviewLeader[] {
  if (!showsLeaders(boardGroup.key)) {
    return [];
  }
  const leadership = leadershipGroup(board, boardGroup);
  if (leadership === null) {
    return [];
  }
  return leadersInGroup(board, leadership, proposedPositions);
}

/**
 * Maps each baseline `BoardGroupId` onto the corresponding `board` `BoardGroupId`
 * via well-known `key`, direct id match, shared position lineages, or unique name.
 */
function mapBaselineBoardGroups(baseline: Board, board: Board): {
  readonly boardGroupByLineage: ReadonlyMap<LineageId, BoardGroupId>;
  readonly baselineToBoardGroup: ReadonlyMap<BoardGroupId, BoardGroupId>;
} {
  const boardGroupByLineage = new Map<LineageId, BoardGroupId>();
  for (const position of Object.values(board.positions)) {
    const assignment = board.assignments[position.assignmentId];
    if (assignment !== undefined) {
      boardGroupByLineage.set(position.lineageId, rootBoardGroupOf(board, assignment.groupId));
    }
  }

  const boardGroupByKey = new Map<BoardGroupKey, BoardGroupId>();
  const boardGroupsByName = new Map<string, BoardGroupId[]>();
  for (const group of Object.values(board.boardGroups)) {
    if (group.key !== null) {
      boardGroupByKey.set(group.key, group.id);
    }
    const folded = group.name.trim().toLowerCase();
    const list = boardGroupsByName.get(folded);
    if (list === undefined) {
      boardGroupsByName.set(folded, [group.id]);
    } else {
      list.push(group.id);
    }
  }

  const lineageFallback = new Map<BoardGroupId, BoardGroupId>();
  for (const position of Object.values(baseline.positions)) {
    const targetBgId = boardGroupByLineage.get(position.lineageId);
    if (targetBgId === undefined) {
      continue;
    }
    const assignment = baseline.assignments[position.assignmentId];
    if (assignment !== undefined) {
      const baseBgId = rootBoardGroupOf(baseline, assignment.groupId);
      if (!lineageFallback.has(baseBgId)) {
        lineageFallback.set(baseBgId, targetBgId);
      }
    }
  }

  const baselineToBoardGroup = new Map<BoardGroupId, BoardGroupId>();
  for (const baseGroup of Object.values(baseline.boardGroups)) {
    if (baseGroup.key !== null) {
      const byKey = boardGroupByKey.get(baseGroup.key);
      if (byKey !== undefined) {
        baselineToBoardGroup.set(baseGroup.id, byKey);
        continue;
      }
    }
    if (Object.hasOwn(board.boardGroups, baseGroup.id)) {
      const sameId = board.boardGroups[baseGroup.id];
      if (sameId !== undefined && sameId.key === baseGroup.key) {
        baselineToBoardGroup.set(baseGroup.id, sameId.id);
        continue;
      }
    }
    const byLineage = lineageFallback.get(baseGroup.id);
    if (byLineage !== undefined) {
      baselineToBoardGroup.set(baseGroup.id, byLineage);
      continue;
    }
    const byName = boardGroupsByName.get(baseGroup.name.trim().toLowerCase());
    if (byName !== undefined && byName.length === 1 && byName[0] !== undefined) {
      baselineToBoardGroup.set(baseGroup.id, byName[0]);
    }
  }

  return { boardGroupByLineage, baselineToBoardGroup };
}

export function wardOverview(board: Board, baseline: Board | null): readonly OverviewTile[] {
  const visibleBoardGroups = Object.values(board.boardGroups)
    .filter((g) => g.visible)
    .sort(compareOrderThenId);

  if (visibleBoardGroups.length === 0) {
    return deepFreeze([]);
  }

  const changeCounts = new Map<BoardGroupId, number>();
  const proposedPositions = new Set<PositionId>();

  if (baseline !== null) {
    const diff = diffBoards(baseline, board);
    const { boardGroupByLineage, baselineToBoardGroup } = mapBaselineBoardGroups(baseline, board);

    for (const calling of diff.callings) {
      proposedPositions.add(calling.positionId);
      const assignment = board.assignments[calling.assignmentId];
      if (assignment !== undefined) {
        const bgId = rootBoardGroupOf(board, assignment.groupId);
        changeCounts.set(bgId, (changeCounts.get(bgId) ?? 0) + 1);
      }
    }

    for (const added of diff.addedPositions) {
      const assignment = board.assignments[added.assignmentId];
      if (assignment !== undefined) {
        const bgId = rootBoardGroupOf(board, assignment.groupId);
        changeCounts.set(bgId, (changeCounts.get(bgId) ?? 0) + 1);
      }
    }

    for (const release of diff.releases) {
      const byLineage = boardGroupByLineage.get(release.lineageId);
      if (byLineage !== undefined) {
        changeCounts.set(byLineage, (changeCounts.get(byLineage) ?? 0) + 1);
        continue;
      }
      const assignment = baseline.assignments[release.assignmentId];
      if (assignment !== undefined) {
        const mapped = baselineToBoardGroup.get(rootBoardGroupOf(baseline, assignment.groupId));
        if (mapped !== undefined) {
          changeCounts.set(mapped, (changeCounts.get(mapped) ?? 0) + 1);
        }
      }
    }

    for (const removed of diff.removedPositions) {
      const assignment = baseline.assignments[removed.assignmentId];
      if (assignment !== undefined) {
        const mapped = baselineToBoardGroup.get(rootBoardGroupOf(baseline, assignment.groupId));
        if (mapped !== undefined) {
          changeCounts.set(mapped, (changeCounts.get(mapped) ?? 0) + 1);
        }
      }
    }
  }

  const positionCounts = new Map<BoardGroupId, number>();
  const filledCounts = new Map<BoardGroupId, number>();
  for (const group of visibleBoardGroups) {
    positionCounts.set(group.id, 0);
    filledCounts.set(group.id, 0);
  }

  for (const position of Object.values(board.positions)) {
    const assignment = board.assignments[position.assignmentId];
    if (assignment === undefined || !assignment.enabled) {
      continue;
    }
    const bgId = rootBoardGroupOf(board, assignment.groupId);
    const currentPositions = positionCounts.get(bgId);
    if (currentPositions !== undefined) {
      positionCounts.set(bgId, currentPositions + 1);
      if (Object.hasOwn(board.placements, position.id)) {
        filledCounts.set(bgId, (filledCounts.get(bgId) ?? 0) + 1);
      }
    }
  }

  return deepFreeze(
    visibleBoardGroups.map((group): OverviewTile => {
      const positionCount = positionCounts.get(group.id) ?? 0;
      const filledCount = filledCounts.get(group.id) ?? 0;
      const leaders = tileLeaders(board, group, proposedPositions);
      const vacantCount = positionCount - filledCount;
      const changeCount = changeCounts.get(group.id) ?? 0;

      return {
        boardGroupId: group.id,
        name: group.name,
        leaders,
        positionCount,
        filledCount,
        vacantCount,
        changeCount,
      };
    }),
  );
}
