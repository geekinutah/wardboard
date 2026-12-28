import { deepFreeze } from '../model/freeze.ts';
import { positionId, type AssignmentId, type MemberId, type PositionId } from '../model/ids.ts';
import type { Board, ExternalCalling, Ward } from '../model/types.ts';
import { compareIdsEn, compareSlotLocations, locatePosition } from '../util/structural-order.ts';

/** A calling the member already held and still holds after the operation. */
export interface ExistingCalling {
  readonly positionId: PositionId;
  readonly assignmentId: AssignmentId;
  readonly title: string;
}

/**
 * A member whose calling count would increase and end above one.
 * `existing` names the callings they keep, not the ones just added.
 */
export interface SecondCallingNotice {
  readonly memberId: MemberId;
  readonly countBefore: number;
  readonly countAfter: number;
  readonly existing: readonly ExistingCalling[];
}

export interface OutsideAwareNotice extends SecondCallingNotice {
  /** The member's outside callings, which count toward countBefore/countAfter. */
  readonly outside: readonly ExternalCalling[];
}

/** General Handbook guidance shown with a second-calling confirmation. SPEC §3. */
export const ONE_CALLING_GUIDANCE = {
  source: 'General Handbook 30.1.1',
  text: 'A member generally serves in only one calling at a time.',
} as const;

function existingCalling(board: Board, id: PositionId): ExistingCalling {
  const position = board.positions[id];
  if (position === undefined) {
    throw new Error(`position ${id} does not exist`);
  }
  const assignment = board.assignments[position.assignmentId];
  if (assignment === undefined) {
    throw new Error(`assignment ${position.assignmentId} does not exist`);
  }
  return { positionId: id, assignmentId: assignment.id, title: assignment.title };
}

/** Positions each member occupies. Disabled assignments count; oversight and dugout do not. */
function positionsHeld(board: Board): Map<MemberId, PositionId[]> {
  const held = new Map<MemberId, PositionId[]>();
  for (const [key, member] of Object.entries(board.placements)) {
    const id = positionId(key);
    const positions = held.get(member);
    if (positions === undefined) {
      held.set(member, [id]);
    } else {
      positions.push(id);
    }
  }
  return held;
}

function outsideCallings(ward: Ward | null, id: MemberId): readonly ExternalCalling[] {
  if (ward === null || !Object.hasOwn(ward.members, id)) {
    return [];
  }
  return ward.members[id]?.externalCallings ?? [];
}

function collectNotices(before: Board, after: Board, ward: Ward | null): OutsideAwareNotice[] {
  if (before.id !== after.id) {
    throw new TypeError(`before and after are different boards (${before.id} and ${after.id})`);
  }
  const beforeHeld = positionsHeld(before);
  const afterHeld = positionsHeld(after);
  const memberIds = [...new Set<MemberId>([...beforeHeld.keys(), ...afterHeld.keys()])].sort(compareIdsEn);
  const notices: OutsideAwareNotice[] = [];
  for (const memberId of memberIds) {
    const beforePositions = beforeHeld.get(memberId) ?? [];
    const afterPositions = afterHeld.get(memberId) ?? [];
    const outside = outsideCallings(ward, memberId);
    const countBefore = beforePositions.length + outside.length;
    const countAfter = afterPositions.length + outside.length;
    if (countAfter <= countBefore || countAfter <= 1) {
      continue;
    }
    const kept = new Set<PositionId>(beforePositions);
    const existing = afterPositions
      .filter((id) => kept.has(id))
      .map((id) => ({ location: locatePosition(after, id), calling: existingCalling(after, id) }))
      .sort((left, right) => compareSlotLocations(left.location, right.location))
      .map((slot) => slot.calling);
    notices.push({ memberId, countBefore, countAfter, existing, outside: outside.slice() });
  }
  return notices;
}

/**
 * Reports every member who would end up with more callings than before and more
 * than one in total. Never blocks. `before` and `after` must be the same board id.
 */
export function secondCallingNotices(before: Board, after: Board): readonly SecondCallingNotice[] {
  return deepFreeze(
    collectNotices(before, after, null).map(({ memberId, countBefore, countAfter, existing }) => ({
      memberId,
      countBefore,
      countAfter,
      existing,
    })),
  );
}

/**
 * Like `secondCallingNotices`, but each member's outside callings count toward
 * both totals and are listed on the notice. An unknown member id counts as
 * zero outside callings. `before` and `after` must be the same board id.
 */
export function secondCallingNoticesWithOutside(before: Board, after: Board, ward: Ward): readonly OutsideAwareNotice[] {
  return deepFreeze(collectNotices(before, after, ward));
}
