import { deepFreeze } from '../model/freeze.ts';
import type { CallingGroupId, MemberId, PositionId } from '../model/ids.ts';
import type { Board, BoardInput, CallingAssignment } from '../model/types.ts';
import { compareSlotLocations, locatePosition } from '../util/structural-order.ts';

/*
 * Presidency release (SPEC §5). A president is released when member M occupied
 * a president position beforehand and does not occupy it afterwards, including
 * when that position was deleted. Counselors, the secretary, and any custom
 * `presidency_aligned` seats of that same calling group are vacated with them.
 * A seat this operation filled with someone else is kept. Other callings and
 * explicit dugout inclusions stay. Nested groups are a different presidency.
 * The rule does not fail an operation.
 */

export interface PresidencyRelease {
  readonly memberId: MemberId;
  readonly positionId: PositionId;
}

function occupantOf(placements: Board['placements'], id: PositionId): MemberId | undefined {
  if (!Object.hasOwn(placements, id)) {
    return undefined;
  }
  return placements[id];
}

function isPresident(assignment: CallingAssignment): boolean {
  return assignment.type === 'single' && assignment.leadershipRole === 'president';
}

function isReleasedWithPresident(assignment: CallingAssignment): boolean {
  return (
    (assignment.type === 'single' &&
      (assignment.leadershipRole === 'counselor' || assignment.leadershipRole === 'secretary')) ||
    (assignment.leadershipRole !== 'president' && assignment.genderRule === 'presidency_aligned')
  );
}

/**
 * Calling groups whose president no longer holds that position, mapped to the
 * set of incoming members now occupying those released president positions in `after`.
 */
function releasedGroups(before: Board, after: BoardInput): ReadonlyMap<CallingGroupId, ReadonlySet<MemberId>> {
  const groups = new Map<CallingGroupId, Set<MemberId>>();
  for (const position of Object.values(before.positions)) {
    const assignment = before.assignments[position.assignmentId];
    if (assignment === undefined || !isPresident(assignment)) {
      continue;
    }
    const member = occupantOf(before.placements, position.id);
    if (member === undefined) {
      continue;
    }
    const afterOccupant = occupantOf(after.placements, position.id);
    if (afterOccupant !== member) {
      let incoming = groups.get(assignment.groupId);
      if (incoming === undefined) {
        incoming = new Set<MemberId>();
        groups.set(assignment.groupId, incoming);
      }
      if (afterOccupant !== undefined) {
        incoming.add(afterOccupant);
      }
    }
  }
  return groups;
}

/**
 * Counselor, secretary, and custom `presidency_aligned` seats of a released
 * presidency that the rule clears. A seat still held is cleared now. A seat
 * already empty, and still on the board, was cleared by an earlier pass — unless
 * its former occupant moved into the president position (promoted via `releaseOccupant`).
 * A seat filled with a different member was placed by this operation.
 */
function cascadeReleases(before: Board, after: BoardInput): PresidencyRelease[] {
  const groups = releasedGroups(before, after);
  const releases: PresidencyRelease[] = [];
  if (groups.size === 0) {
    return releases;
  }
  for (const position of Object.values(before.positions)) {
    const assignment = before.assignments[position.assignmentId];
    if (assignment === undefined || !isReleasedWithPresident(assignment)) {
      continue;
    }
    const incomingPresidents = groups.get(assignment.groupId);
    if (incomingPresidents === undefined) {
      continue;
    }
    const member = occupantOf(before.placements, position.id);
    if (member === undefined) {
      continue;
    }
    const current = occupantOf(after.placements, position.id);
    const stillHeld = current === member;
    const alreadyCleared =
      current === undefined && Object.hasOwn(after.positions, position.id) && !incomingPresidents.has(member);
    if (stillHeld || alreadyCleared) {
      releases.push({ memberId: member, positionId: position.id });
    }
  }
  releases.sort((left, right) =>
    compareSlotLocations(locatePosition(before, left.positionId), locatePosition(before, right.positionId)),
  );
  return releases;
}

/**
 * Vacates counselor, secretary, and custom `presidency_aligned` seats released
 * with a president. Returns `after` unchanged when there is nothing left to clear,
 * so a second pass is the same value.
 */
export function applyPresidencyRelease(before: Board, after: BoardInput): BoardInput {
  const removing = cascadeReleases(before, after).filter(
    (release) => occupantOf(after.placements, release.positionId) !== undefined,
  );
  if (removing.length === 0) {
    return after;
  }
  const removed = new Set<string>(removing.map((release) => release.positionId));
  const placements: Record<PositionId, MemberId> = Object.fromEntries(
    Object.entries(after.placements).filter(([id]) => !removed.has(id)),
  );
  return { ...after, placements };
}

/** Counselor, secretary, and custom `presidency_aligned` placements the rule removed, in board structural order. */
export function presidencyReleases(before: Board, after: Board): readonly PresidencyRelease[] {
  return deepFreeze(cascadeReleases(before, after));
}
