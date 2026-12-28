import { deepFreeze } from '../model/freeze.ts';
import type { AssignmentId, BoardGroupId, CallingGroupId, MemberId, PositionId, TagId } from '../model/ids.ts';
import type { Board, Member, MemberCategory, Position, Ward } from '../model/types.ts';
import {
  compareAssignmentLocations,
  compareGroupLocations,
  compareOrderThenId,
  locateGroup,
  orderedSlots,
  type AssignmentLocation,
  type GroupLocation,
} from '../util/structural-order.ts';
import { normalizeSearchText } from './normalize.ts';
import type {
  CallingResult,
  GroupResult,
  PersonResult,
  SearchFilters,
  SearchInput,
  SearchResults,
  TagSearchResult,
} from './types.ts';

/*
 * Global search and one-board highlights (SPEC §10, §8, §12).
 * An empty normalized query is not a substring match.
 * Per-board holder, dugout, placement, position, and vacancy indexes are
 * precomputed once per board so broad queries scale linearly in members and positions.
 */

type MatchField = PersonResult['matchedOn'][number];

interface PeopleFilter {
  readonly noCalling: boolean;
  readonly category: MemberCategory | null;
  readonly tagIds: readonly TagId[];
}

interface BoardPlacement {
  readonly boardId: Board['id'];
  readonly positionId: PositionId;
  readonly assignmentId: AssignmentId;
  readonly title: string;
}

interface BoardSearchIndex {
  readonly board: Board;
  readonly holders: ReadonlySet<MemberId>;
  readonly explicitDugout: ReadonlySet<MemberId>;
  readonly heldByMember: ReadonlyMap<MemberId, readonly BoardPlacement[]>;
  readonly positionsByAssignment: ReadonlyMap<AssignmentId, readonly Position[]>;
  readonly occupiedAssignments: ReadonlySet<AssignmentId>;
  readonly vacantByAssignment: ReadonlyMap<AssignmentId, number>;
  readonly groupLocations: ReadonlyMap<CallingGroupId, GroupLocation>;
  readonly boardGroupPositions: ReadonlyMap<BoardGroupId, number>;
  readonly boardGroupVacancies: ReadonlyMap<BoardGroupId, number>;
  readonly callingGroupPositions: ReadonlyMap<CallingGroupId, number>;
  readonly callingGroupVacancies: ReadonlyMap<CallingGroupId, number>;
}

function peopleFilterFrom(filters: SearchFilters | undefined): PeopleFilter {
  return {
    noCalling: filters?.noCalling === true,
    category: filters?.category ?? null,
    tagIds: filters?.tagIds ?? [],
  };
}

function peopleFilterActive(filter: PeopleFilter): boolean {
  return filter.noCalling || filter.category !== null || filter.tagIds.length > 0;
}

function contains(query: string, value: string): boolean {
  return normalizeSearchText(value).includes(query);
}

const EN_BASE_COLLATOR = new Intl.Collator('en', { sensitivity: 'base' });
const EN_COLLATOR = new Intl.Collator('en');

function compareTextThenId(leftName: string, leftId: string, rightName: string, rightId: string): number {
  const byName = EN_BASE_COLLATOR.compare(leftName, rightName);
  if (byName !== 0) {
    return byName;
  }
  return EN_COLLATOR.compare(leftId, rightId);
}

function compareMembers(left: Member, right: Member): number {
  return compareTextThenId(left.name, left.id, right.name, right.id);
}

function occupantOf(board: Board, id: PositionId): MemberId | null {
  if (!Object.hasOwn(board.placements, id)) {
    return null;
  }
  const occupant = board.placements[id];
  return occupant ?? null;
}

function buildBoardIndex(board: Board, needCallingsOrGroups: boolean): BoardSearchIndex {
  const holders = new Set<MemberId>();
  const explicitDugout = new Set<MemberId>(board.dugoutInclusions);
  const heldByMember = new Map<MemberId, BoardPlacement[]>();
  const positionsByAssignment = new Map<AssignmentId, Position[]>();
  const occupiedAssignments = new Set<AssignmentId>();
  const vacantByAssignment = new Map<AssignmentId, number>();
  const groupLocations = new Map<CallingGroupId, GroupLocation>();
  const boardGroupPositions = new Map<BoardGroupId, number>();
  const boardGroupVacancies = new Map<BoardGroupId, number>();
  const callingGroupPositions = new Map<CallingGroupId, number>();
  const callingGroupVacancies = new Map<CallingGroupId, number>();

  if (needCallingsOrGroups) {
    for (const group of Object.values(board.callingGroups)) {
      groupLocations.set(group.id, locateGroup(board, group.id));
    }
  }

  const slots = needCallingsOrGroups
    ? orderedSlots(board)
    : orderedSlots(board, (position) => occupantOf(board, position.id) !== null);

  for (const slot of slots) {
    const { position, assignment, location } = slot;
    if (needCallingsOrGroups) {
      const list = positionsByAssignment.get(assignment.id);
      if (list === undefined) {
        positionsByAssignment.set(assignment.id, [position]);
      } else {
        list.push(position);
      }
    }

    const occupant = occupantOf(board, position.id);
    if (occupant !== null) {
      holders.add(occupant);
      if (needCallingsOrGroups) {
        occupiedAssignments.add(assignment.id);
      }
      const placement: BoardPlacement = {
        boardId: board.id,
        positionId: position.id,
        assignmentId: assignment.id,
        title: assignment.title,
      };
      const existing = heldByMember.get(occupant);
      if (existing === undefined) {
        heldByMember.set(occupant, [placement]);
      } else {
        existing.push(placement);
      }
    }

    if (needCallingsOrGroups && assignment.enabled) {
      const isVacant = occupant === null;
      if (isVacant) {
        vacantByAssignment.set(assignment.id, (vacantByAssignment.get(assignment.id) ?? 0) + 1);
        boardGroupVacancies.set(location.boardGroupId, (boardGroupVacancies.get(location.boardGroupId) ?? 0) + 1);
      }
      boardGroupPositions.set(location.boardGroupId, (boardGroupPositions.get(location.boardGroupId) ?? 0) + 1);
      for (const link of location.chain) {
        callingGroupPositions.set(link.id, (callingGroupPositions.get(link.id) ?? 0) + 1);
        if (isVacant) {
          callingGroupVacancies.set(link.id, (callingGroupVacancies.get(link.id) ?? 0) + 1);
        }
      }
    }
  }

  if (needCallingsOrGroups) {
    for (const positions of positionsByAssignment.values()) {
      positions.sort(compareOrderThenId);
    }
  }

  return {
    board,
    holders,
    explicitDugout,
    heldByMember,
    positionsByAssignment,
    occupiedAssignments,
    vacantByAssignment,
    groupLocations,
    boardGroupPositions,
    boardGroupVacancies,
    callingGroupPositions,
    callingGroupVacancies,
  };
}

function passesPeopleFilters(
  member: Member,
  filter: PeopleFilter,
  holderSets: readonly ReadonlySet<MemberId>[],
): boolean {
  if (filter.category !== null && member.category !== filter.category) {
    return false;
  }
  for (const tagId of filter.tagIds) {
    if (!member.tagIds.includes(tagId)) {
      return false;
    }
  }
  if (filter.noCalling) {
    if (member.externalCallings.length > 0) {
      return false;
    }
    for (const holders of holderSets) {
      if (holders.has(member.id)) {
        return false;
      }
    }
  }
  return true;
}

function matchedFields(member: Member, ward: Ward, query: string): readonly MatchField[] | null {
  const matched: MatchField[] = [];
  if (contains(query, member.name)) {
    matched.push('name');
  }
  const tagHit = member.tagIds.some((id) => {
    const tag = Object.hasOwn(ward.tags, id) ? ward.tags[id] : undefined;
    return tag !== undefined && contains(query, tag.name);
  });
  if (tagHit) {
    matched.push('tag');
  }
  const externalHit = member.externalCallings.some(
    (calling) => contains(query, calling.title) || contains(query, calling.unit),
  );
  if (externalHit) {
    matched.push('external_calling');
  }
  return matched.length === 0 ? null : matched;
}

function placementsFor(memberId: MemberId, indexes: readonly BoardSearchIndex[]): PersonResult['placements'] {
  const placements: BoardPlacement[] = [];
  for (const index of indexes) {
    const held = index.heldByMember.get(memberId);
    if (held !== undefined) {
      for (const entry of held) {
        placements.push(entry);
      }
    }
  }
  return placements;
}

function dugoutFor(member: Member, indexes: readonly BoardSearchIndex[]): PersonResult['dugout'] {
  const dugoutState: { readonly boardId: Board['id']; readonly explicit: boolean }[] = [];
  const hasOutside = member.externalCallings.length > 0;
  for (const index of indexes) {
    if (index.explicitDugout.has(member.id)) {
      dugoutState.push({ boardId: index.board.id, explicit: true });
    } else if (member.removedDate === null && !hasOutside && !index.holders.has(member.id)) {
      dugoutState.push({ boardId: index.board.id, explicit: false });
    }
  }
  return dugoutState;
}

function collectPeople(
  ward: Ward,
  indexes: readonly BoardSearchIndex[],
  query: string,
  text: boolean,
  filter: PeopleFilter,
  filterActive: boolean,
): PersonResult[] {
  if (!text && !filterActive) {
    return [];
  }
  const holderSets = indexes.map((index) => index.holders);
  const matched: { member: Member; matchedOn: readonly MatchField[] }[] = [];
  for (const member of Object.values(ward.members)) {
    if (member.removedDate !== null) {
      continue;
    }
    const matchedOn = text ? matchedFields(member, ward, query) : [];
    if (matchedOn === null) {
      continue;
    }
    if (filterActive && !passesPeopleFilters(member, filter, holderSets)) {
      continue;
    }
    matched.push({ member, matchedOn });
  }
  matched.sort((left, right) => compareMembers(left.member, right.member));
  return matched.map(({ member, matchedOn }) => ({
    memberId: member.id,
    matchedOn,
    placements: placementsFor(member.id, indexes),
    dugout: dugoutFor(member, indexes),
  }));
}

function positionsOf(index: BoardSearchIndex, ward: Ward, assignmentId: AssignmentId): CallingResult['positions'] {
  const positions = index.positionsByAssignment.get(assignmentId) ?? [];
  return positions.map((position) => {
    const occupantId = occupantOf(index.board, position.id);
    const occupant = occupantId !== null && Object.hasOwn(ward.members, occupantId) ? ward.members[occupantId] : undefined;
    return {
      positionId: position.id,
      occupantId,
      occupantRemoved: occupant !== undefined && occupant.removedDate !== null,
    };
  });
}

function collectCallings(
  index: BoardSearchIndex,
  ward: Ward,
  query: string,
  text: boolean,
  vacantOnly: boolean,
): CallingResult[] {
  const { board } = index;
  const ranked: { key: AssignmentLocation; result: CallingResult }[] = [];
  for (const assignment of Object.values(board.assignments)) {
    if (!assignment.enabled && !index.occupiedAssignments.has(assignment.id)) {
      continue;
    }
    if (text && !contains(query, assignment.title)) {
      continue;
    }
    const vacantCount = index.vacantByAssignment.get(assignment.id) ?? 0;
    if (vacantOnly && vacantCount < 1) {
      continue;
    }
    const location = index.groupLocations.get(assignment.groupId) ?? locateGroup(board, assignment.groupId);
    ranked.push({
      key: {
        ...location,
        assignmentOrder: assignment.order,
        assignmentId: assignment.id,
      },
      result: {
        boardId: board.id,
        assignmentId: assignment.id,
        title: assignment.title,
        origin: assignment.origin,
        callingGroupId: assignment.groupId,
        boardGroupId: location.boardGroupId,
        positions: positionsOf(index, ward, assignment.id),
        vacantCount,
      },
    });
  }
  ranked.sort((left, right) => compareAssignmentLocations(left.key, right.key));
  return ranked.map((item) => item.result);
}

function collectTags(ward: Ward, query: string): TagSearchResult[] {
  const matchedTags = Object.values(ward.tags).filter((tag) => contains(query, tag.name));
  if (matchedTags.length === 0) {
    return [];
  }
  const matchedTagIds = new Set<TagId>(matchedTags.map((tag) => tag.id));
  const membersByTag = new Map<TagId, Member[]>();
  for (const member of Object.values(ward.members)) {
    if (member.removedDate !== null) {
      continue;
    }
    for (const id of member.tagIds) {
      if (!matchedTagIds.has(id)) {
        continue;
      }
      const list = membersByTag.get(id);
      if (list === undefined) {
        membersByTag.set(id, [member]);
      } else {
        list.push(member);
      }
    }
  }

  const tags: TagSearchResult[] = matchedTags.map((tag) => {
    const members = membersByTag.get(tag.id) ?? [];
    members.sort(compareMembers);
    return { tagId: tag.id, name: tag.name, memberIds: members.map((member) => member.id) };
  });
  tags.sort((left, right) => compareTextThenId(left.name, left.tagId, right.name, right.tagId));
  return tags;
}

function collectGroups(index: BoardSearchIndex, query: string): GroupResult[] {
  const { board } = index;
  const ranked: { key: GroupLocation; result: GroupResult }[] = [];
  for (const group of Object.values(board.boardGroups)) {
    if (!contains(query, group.name)) {
      continue;
    }
    ranked.push({
      key: { boardGroupOrder: group.order, boardGroupId: group.id, chain: [] },
      result: {
        boardId: board.id,
        kind: 'boardGroup',
        id: group.id,
        name: group.name,
        positionCount: index.boardGroupPositions.get(group.id) ?? 0,
        vacantCount: index.boardGroupVacancies.get(group.id) ?? 0,
      },
    });
  }
  for (const group of Object.values(board.callingGroups)) {
    if (!contains(query, group.name)) {
      continue;
    }
    const location = index.groupLocations.get(group.id) ?? locateGroup(board, group.id);
    ranked.push({
      key: location,
      result: {
        boardId: board.id,
        kind: 'callingGroup',
        id: group.id,
        name: group.name,
        positionCount: index.callingGroupPositions.get(group.id) ?? 0,
        vacantCount: index.callingGroupVacancies.get(group.id) ?? 0,
      },
    });
  }
  ranked.sort((left, right) => compareGroupLocations(left.key, right.key));
  return ranked.map((item) => item.result);
}

function highlightMembers(board: Board, ward: Ward, filter: PeopleFilter): Member[] {
  if (!peopleFilterActive(filter)) {
    return [];
  }
  const holders = filter.noCalling ? new Set<MemberId>(Object.values(board.placements)) : new Set<MemberId>();
  const holderSets = [holders];
  const members = Object.values(ward.members).filter(
    (member) => member.removedDate === null && passesPeopleFilters(member, filter, holderSets),
  );
  members.sort(compareMembers);
  return members;
}

export function search(input: SearchInput, ward: Ward): SearchResults {
  const query = normalizeSearchText(input.query);
  const text = query !== '';
  const filter = peopleFilterFrom(input.filters);
  const peopleActive = peopleFilterActive(filter);
  const vacantOnly = input.filters?.vacant === true;
  const filtersActive = peopleActive || vacantOnly;

  if (!text && !filtersActive) {
    return deepFreeze({ people: [], callings: [], tags: [], groups: [] });
  }

  const needCallingsOrGroups = text || vacantOnly;
  const indexes = input.boards.map((board) => buildBoardIndex(board, needCallingsOrGroups));

  const callings: CallingResult[] = [];
  const groups: GroupResult[] = [];
  if (text || vacantOnly) {
    for (const index of indexes) {
      callings.push(...collectCallings(index, ward, query, text, vacantOnly));
    }
  }
  if (text && !filtersActive) {
    for (const index of indexes) {
      groups.push(...collectGroups(index, query));
    }
  }

  return deepFreeze({
    people: collectPeople(ward, indexes, query, text, filter, peopleActive),
    callings,
    tags: text && !filtersActive ? collectTags(ward, query) : [],
    groups,
  });
}

export function filterMatches(
  board: Board,
  ward: Ward,
  filters: SearchFilters,
): { readonly memberIds: readonly MemberId[]; readonly positionIds: readonly PositionId[] } {
  const filter = peopleFilterFrom(filters);
  const members = highlightMembers(board, ward, filter);
  const memberIds = members.map((member) => member.id);
  const selected = new Set<MemberId>(memberIds);
  const includeVacant = filters.vacant === true;

  const positionIds = orderedSlots(board, (position, assignment) => {
    const occupantId = occupantOf(board, position.id);
    if (occupantId !== null && selected.has(occupantId)) {
      return true;
    }
    return includeVacant && assignment.enabled && occupantId === null;
  }).map((slot) => slot.position.id);

  return deepFreeze({ memberIds, positionIds });
}
