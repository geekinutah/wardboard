import { deepFreeze } from '../model/freeze.ts';
import type { BoardGroupId, CallingGroupId, MemberId, PositionId } from '../model/ids.ts';
import type { Board, Member, Ward } from '../model/types.ts';
import { locateGroup, orderedSlots } from '../util/structural-order.ts';
import type { DugoutEntry, HeldCalling, Vacancy } from './types.ts';

/*
 * Read model for a board (SPEC §4, §5, §7, §8): vacancies, held callings,
 * dugout membership, and vacancy counts. Derived, never stored. Inputs are
 * assumed valid and are not mutated.
 */

function occupantOf(board: Board, id: PositionId): MemberId | undefined {
  if (!Object.hasOwn(board.placements, id)) {
    return undefined;
  }
  return board.placements[id];
}

/** Every unfilled position of an enabled assignment, in board-structure order. */
export function vacancies(board: Board): readonly Vacancy[] {
  return deepFreeze(
    orderedSlots(board, (position, assignment) => assignment.enabled && occupantOf(board, position.id) === undefined).map(
      (slot): Vacancy => ({
        positionId: slot.position.id,
        assignmentId: slot.assignment.id,
        callingGroupId: slot.assignment.groupId,
        boardGroupId: slot.location.boardGroupId,
      }),
    ),
  );
}

/** Every position `member` occupies, including disabled assignments, in board-structure order. */
export function callingsOf(board: Board, member: MemberId): readonly HeldCalling[] {
  return deepFreeze(
    orderedSlots(board, (position) => occupantOf(board, position.id) === member).map(
      (slot): HeldCalling => ({
        positionId: slot.position.id,
        assignmentId: slot.assignment.id,
        title: slot.assignment.title,
        callingGroupId: slot.assignment.groupId,
        boardGroupId: slot.location.boardGroupId,
      }),
    ),
  );
}

/** Positions held per member. Members with zero callings are absent. */
export function callingCounts(board: Board): ReadonlyMap<MemberId, number> {
  const counts = new Map<MemberId, number>();
  for (const member of Object.values(board.placements)) {
    counts.set(member, (counts.get(member) ?? 0) + 1);
  }
  return counts;
}

const EN_BASE_COLLATOR = new Intl.Collator('en', { sensitivity: 'base' });
const EN_COLLATOR = new Intl.Collator('en');

export function compareMembers(left: Member, right: Member): number {
  const byName = EN_BASE_COLLATOR.compare(left.name, right.name);
  if (byName !== 0) {
    return byName;
  }
  return EN_COLLATOR.compare(left.id, right.id);
}

/**
 * Automatic dugout membership is current ward members with no position on this
 * board and no outside callings. An outside calling counts as a calling, so
 * those members stay out of the automatic dugout (SPEC §5). Removed members
 * join only through `dugoutInclusions`. A member in both sets appears once,
 * with `explicit: true`, and keeps any remaining callings.
 */
export function dugout(board: Board, ward: Ward): readonly DugoutEntry[] {
  const holders = new Set<MemberId>(Object.values(board.placements));
  const explicit = new Set<MemberId>(board.dugoutInclusions);
  const selected: Member[] = [];
  const explicitHolders = new Set<MemberId>();
  for (const person of Object.values(ward.members)) {
    const included = explicit.has(person.id);
    const automatic =
      person.removedDate === null && !holders.has(person.id) && person.externalCallings.length === 0;
    if (included || automatic) {
      selected.push(person);
      if (included && holders.has(person.id)) {
        explicitHolders.add(person.id);
      }
    }
  }
  const heldByMember = new Map<MemberId, HeldCalling[]>();
  if (explicitHolders.size > 0) {
    for (const slot of orderedSlots(board, (position) => {
      const occ = occupantOf(board, position.id);
      return occ !== undefined && explicitHolders.has(occ);
    })) {
      const occ = occupantOf(board, slot.position.id);
      if (occ === undefined) {
        continue;
      }
      const calling: HeldCalling = {
        positionId: slot.position.id,
        assignmentId: slot.assignment.id,
        title: slot.assignment.title,
        callingGroupId: slot.assignment.groupId,
        boardGroupId: slot.location.boardGroupId,
      };
      const existing = heldByMember.get(occ);
      if (existing === undefined) {
        heldByMember.set(occ, [calling]);
      } else {
        existing.push(calling);
      }
    }
  }
  selected.sort(compareMembers);
  return deepFreeze(
    selected.map((person) => ({
      memberId: person.id,
      explicit: explicit.has(person.id),
      callings: heldByMember.get(person.id) ?? [],
    })),
  );
}

/** Vacancy count for every board group on `board`, including zeros and hidden groups. */
export function vacancyCountsByBoardGroup(board: Board): ReadonlyMap<BoardGroupId, number> {
  const counts = new Map<BoardGroupId, number>();
  for (const group of Object.values(board.boardGroups)) {
    counts.set(group.id, 0);
  }
  for (const vacancy of vacancies(board)) {
    counts.set(vacancy.boardGroupId, (counts.get(vacancy.boardGroupId) ?? 0) + 1);
  }
  return counts;
}

/** Board group at the root of `callingGroupId`'s parent chain. */
export function rootBoardGroupOf(board: Board, callingGroupId: CallingGroupId): BoardGroupId {
  return locateGroup(board, callingGroupId).boardGroupId;
}
