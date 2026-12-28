import type { AssignmentId, BoardGroupId, CallingGroupId, PositionId } from '../model/ids.ts';
import type { Board, BoardGroup, CallingAssignment, CallingGroup, Position } from '../model/types.ts';

/*
 * Single source of truth for board structural order:
 *   boardGroup (order, id) -> callingGroup chain root-to-leaf (order, id at each level;
 *   ancestors precede descendants) -> assignment (order, id) -> position (order, id).
 *
 * All ID tie-breaks use `localeCompare(..., 'en')` so ordering is independent of
 * host OS locale and consistent across derived views, diff, rules, ops, and search.
 */

export interface ChainLink {
  readonly order: number;
  readonly id: CallingGroupId;
}

export interface GroupLocation {
  readonly boardGroupId: BoardGroupId;
  readonly boardGroupOrder: number;
  readonly chain: readonly ChainLink[];
}

export interface AssignmentLocation extends GroupLocation {
  readonly assignmentOrder: number;
  readonly assignmentId: AssignmentId;
}

export interface SlotLocation extends AssignmentLocation {
  readonly positionOrder: number;
  readonly positionId: PositionId;
}

export interface OrderedSlot {
  readonly position: Position;
  readonly assignment: CallingAssignment;
  readonly location: GroupLocation;
}

const EN_COLLATOR = new Intl.Collator('en');

export function compareIdsEn(left: string, right: string): number {
  return EN_COLLATOR.compare(left, right);
}

export function compareOrderThenId(
  left: { readonly order: number; readonly id: string },
  right: { readonly order: number; readonly id: string },
): number {
  if (left.order !== right.order) {
    return left.order - right.order;
  }
  return EN_COLLATOR.compare(left.id, right.id);
}

/**
 * Walks parent links from `startId` up to the root `BoardGroup`.
 * Returns the root `BoardGroup` and the root-to-leaf `CallingGroup` chain.
 */
export function locateGroupChain(
  board: Board,
  startId: CallingGroupId,
): { readonly boardGroup: BoardGroup; readonly groups: readonly CallingGroup[] } {
  const ascending: CallingGroup[] = [];
  const seen = new Set<CallingGroupId>();
  let cursor: CallingGroupId = startId;
  while (!seen.has(cursor)) {
    seen.add(cursor);
    const group = Object.hasOwn(board.callingGroups, cursor) ? board.callingGroups[cursor] : undefined;
    if (group === undefined) {
      throw new Error(`calling group ${cursor} does not exist`);
    }
    ascending.push(group);
    if (group.parent.kind === 'boardGroup') {
      const boardGroup = Object.hasOwn(board.boardGroups, group.parent.id)
        ? board.boardGroups[group.parent.id]
        : undefined;
      if (boardGroup === undefined) {
        throw new Error(`board group ${group.parent.id} does not exist`);
      }
      ascending.reverse();
      return { boardGroup, groups: ascending };
    }
    cursor = group.parent.id;
  }
  throw new Error(`calling group ${cursor} is its own ancestor`);
}

export function locateGroup(board: Board, startId: CallingGroupId): GroupLocation {
  const { boardGroup, groups } = locateGroupChain(board, startId);
  return {
    boardGroupId: boardGroup.id,
    boardGroupOrder: boardGroup.order,
    chain: groups.map((group): ChainLink => ({ order: group.order, id: group.id })),
  };
}

export function locatePosition(board: Board, id: PositionId): SlotLocation {
  const position = Object.hasOwn(board.positions, id) ? board.positions[id] : undefined;
  if (position === undefined) {
    throw new Error(`position ${id} does not exist`);
  }
  const assignment = Object.hasOwn(board.assignments, position.assignmentId)
    ? board.assignments[position.assignmentId]
    : undefined;
  if (assignment === undefined) {
    throw new Error(`assignment ${position.assignmentId} does not exist`);
  }
  const location = locateGroup(board, assignment.groupId);
  return {
    ...location,
    assignmentOrder: assignment.order,
    assignmentId: assignment.id,
    positionOrder: position.order,
    positionId: position.id,
  };
}

/**
 * An ancestor chain is a prefix of its descendant and sorts first. Equal orders
 * at the first difference break on that level's calling-group id (`en` locale).
 */
export function compareChains(left: readonly ChainLink[], right: readonly ChainLink[]): number {
  const shared = Math.min(left.length, right.length);
  for (let index = 0; index < shared; index += 1) {
    const leftLink = left[index];
    const rightLink = right[index];
    if (leftLink === undefined || rightLink === undefined) {
      throw new Error(`missing calling-group chain link ${String(index)}`);
    }
    if (leftLink.order !== rightLink.order) {
      return leftLink.order - rightLink.order;
    }
    const byId = EN_COLLATOR.compare(leftLink.id, rightLink.id);
    if (byId !== 0) {
      return byId;
    }
  }
  return left.length - right.length;
}

export function compareGroupLocations(left: GroupLocation, right: GroupLocation): number {
  if (left.boardGroupOrder !== right.boardGroupOrder) {
    return left.boardGroupOrder - right.boardGroupOrder;
  }
  const byBoardGroup = EN_COLLATOR.compare(left.boardGroupId, right.boardGroupId);
  if (byBoardGroup !== 0) {
    return byBoardGroup;
  }
  return compareChains(left.chain, right.chain);
}

export function compareAssignmentLocations(left: AssignmentLocation, right: AssignmentLocation): number {
  const byGroup = compareGroupLocations(left, right);
  if (byGroup !== 0) {
    return byGroup;
  }
  if (left.assignmentOrder !== right.assignmentOrder) {
    return left.assignmentOrder - right.assignmentOrder;
  }
  return EN_COLLATOR.compare(left.assignmentId, right.assignmentId);
}

export function compareSlotLocations(left: SlotLocation, right: SlotLocation): number {
  const byAssignment = compareAssignmentLocations(left, right);
  if (byAssignment !== 0) {
    return byAssignment;
  }
  if (left.positionOrder !== right.positionOrder) {
    return left.positionOrder - right.positionOrder;
  }
  return EN_COLLATOR.compare(left.positionId, right.positionId);
}

export function compareOrderedSlots(left: OrderedSlot, right: OrderedSlot): number {
  const byGroup = compareGroupLocations(left.location, right.location);
  if (byGroup !== 0) {
    return byGroup;
  }
  if (left.assignment.order !== right.assignment.order) {
    return left.assignment.order - right.assignment.order;
  }
  const byAssignment = EN_COLLATOR.compare(left.assignment.id, right.assignment.id);
  if (byAssignment !== 0) {
    return byAssignment;
  }
  if (left.position.order !== right.position.order) {
    return left.position.order - right.position.order;
  }
  return EN_COLLATOR.compare(left.position.id, right.position.id);
}

export function orderedSlots(
  board: Board,
  include?: (position: Position, assignment: CallingAssignment) => boolean,
): readonly OrderedSlot[] {
  const locationCache = new Map<CallingGroupId, GroupLocation>();
  const slots: OrderedSlot[] = [];
  for (const position of Object.values(board.positions)) {
    const assignment = Object.hasOwn(board.assignments, position.assignmentId)
      ? board.assignments[position.assignmentId]
      : undefined;
    if (assignment === undefined) {
      throw new Error(`assignment ${position.assignmentId} does not exist`);
    }
    if (include !== undefined && !include(position, assignment)) {
      continue;
    }
    let location = locationCache.get(assignment.groupId);
    if (location === undefined) {
      location = locateGroup(board, assignment.groupId);
      locationCache.set(assignment.groupId, location);
    }
    slots.push({ position, assignment, location });
  }
  slots.sort(compareOrderedSlots);
  return slots;
}
