import {
  memberId,
  type AssignmentOrigin,
  type AssignmentType,
  type Board,
  type BoardGroup,
  type BoardGroupKey,
  type CallingAssignment,
  type CallingGroup,
  type Ward,
} from '@wardboard/core';
import {
  canonicalName,
  reconcile,
  reportFingerprint,
  type ImportBundle,
  type PersonDecision,
} from '@wardboard/importer';
import { bishopricReference } from './references.ts';
import type {
  ImportFingerprints,
  ImportPlan,
  PlannedCreation,
  PlannedRow,
  StructureRef,
} from './types.ts';

const GROUP_KEYS: Readonly<Record<string, BoardGroupKey>> = {
  bishopric: 'bishopric',
  'elders quorum': 'elders_quorum',
  'relief society': 'relief_society',
  'aaronic priesthood quorums': 'aaronic_priesthood',
  'young women': 'young_women',
  'sunday school': 'sunday_school',
  primary: 'primary',
  'ward missionaries': 'ward_wide',
  'temple and family history': 'ward_wide',
  'young single adult': 'ward_wide',
  'other callings': 'ward_wide',
};

type ReportRow = {
  readonly organization: string;
  readonly group: string;
  readonly title: string;
  readonly custom: boolean;
  readonly occupant: string | null;
};

type Slot = {
  readonly positionId: string;
  readonly assignmentId: string;
  readonly assignmentType: AssignmentType;
  readonly order: number;
};

const ORG_TITLE_PREFIXES = [
  'bishopric',
  'elders quorum',
  'relief society',
  'young women',
  'primary',
  'sunday school',
  'priests quorum',
  'teachers quorum',
  'deacons quorum',
] as const;

const PRESIDENCY_OFFICES = [
  'president',
  'first counselor',
  'second counselor',
  'secretary',
  'first assistant',
  'second assistant',
] as const;

const BISHOPRIC_SUPPORT_GROUP = 'clerks and secretaries (support roles)';
const BISHOPRIC_SUPPORT_TITLES = new Set([
  'ward clerk',
  'executive secretary',
  'ward executive secretary',
]);

function groupAliases(boardKey: BoardGroupKey | undefined, canonicalGroup: string): readonly string[] {
  switch (boardKey) {
    case 'elders_quorum':
      return canonicalGroup === 'teachers' ? ['elders quorum instructors'] : [];
    case 'relief_society':
      return canonicalGroup === 'teachers' ? ['relief society teachers'] : [];
    case 'aaronic_priesthood':
      if (canonicalGroup === 'priests quorum presidency' || canonicalGroup === 'priests quorum adult leaders') {
        return ['priests quorum'];
      }
      if (canonicalGroup === 'teachers quorum presidency' || canonicalGroup === 'teachers quorum adult leaders') {
        return ['teachers quorum'];
      }
      if (canonicalGroup === 'deacons quorum presidency' || canonicalGroup === 'deacons quorum adult leaders') {
        return ['deacons quorum'];
      }
      return [];
    default:
      return [];
  }
}

function titleAliases(canonicalGroup: string, canonicalTitle: string): readonly string[] {
  const aliases: string[] = [];
  for (const prefix of ORG_TITLE_PREFIXES) {
    const lead = `${prefix} `;
    if (!canonicalTitle.startsWith(lead)) continue;
    const rest = canonicalTitle.slice(lead.length);
    if ((PRESIDENCY_OFFICES as readonly string[]).includes(rest)) {
      aliases.push(rest);
    }
  }
  if (canonicalTitle === 'ward executive secretary') aliases.push('executive secretary');
  if (canonicalTitle === 'elders quorum teacher') aliases.push('elders quorum instructor');
  if (canonicalTitle === 'ward temple and family history consultant') {
    aliases.push('temple and family history consultant');
  }
  if (canonicalTitle === 'sunday school teacher' && canonicalGroup === 'gospel doctrine') {
    aliases.push('gospel doctrine teacher');
  }
  if (canonicalTitle === 'accompanist' && canonicalGroup === 'music') {
    aliases.push('organist');
  }
  if (canonicalTitle === 'music leader' && canonicalGroup === 'music') {
    aliases.push('chorister');
  }
  return aliases;
}

function mappedKey(canonical: string): BoardGroupKey | undefined {
  if (!Object.hasOwn(GROUP_KEYS, canonical)) return undefined;
  return GROUP_KEYS[canonical];
}

function nextOrder(orders: readonly number[]): number {
  let max = -1;
  for (const order of orders) {
    if (order > max) max = order;
  }
  return max + 1;
}

function refKey(ref: StructureRef): string {
  return ref.kind === 'existing' ? `existing:${ref.id}` : `new:${ref.tempId}`;
}

function rootBoard(current: Board, calling: CallingGroup): BoardGroup | undefined {
  let group: CallingGroup | undefined = calling;
  const seen = new Set<string>();
  while (group !== undefined) {
    if (seen.has(group.id)) return undefined;
    seen.add(group.id);
    if (group.parent.kind === 'boardGroup') return current.boardGroups[group.parent.id];
    group = current.callingGroups[group.parent.id];
  }
  return undefined;
}

function slotsByBoardKey(current: Board): Map<string, Slot[]> {
  const grouped = new Map<string, Slot[]>();
  for (const position of Object.values(current.positions)) {
    const assignment = current.assignments[position.assignmentId];
    if (assignment === undefined) continue;
    const calling = current.callingGroups[assignment.groupId];
    if (calling === undefined) continue;
    const boardGroup = rootBoard(current, calling);
    if (boardGroup === undefined) continue;
    const key = [
      boardGroup.id,
      canonicalName(calling.name),
      canonicalName(assignment.title),
    ].join('\u0000');
    const slots = grouped.get(key) ?? [];
    slots.push({
      positionId: position.id,
      assignmentId: assignment.id,
      assignmentType: assignment.type,
      order: position.order,
    });
    grouped.set(key, slots);
  }
  for (const slots of grouped.values()) {
    slots.sort((left, right) => left.order - right.order || left.positionId.localeCompare(right.positionId));
  }
  return grouped;
}

function reportRows(bundle: ImportBundle): ReportRow[] {
  const rows: ReportRow[] = [];
  for (const organization of bundle.organizations.organizations) {
    for (const group of organization.groups) {
      for (const position of group.positions) {
        rows.push({
          organization: organization.name,
          group: group.name,
          title: position.title,
          custom: position.custom,
          occupant: position.occupant,
        });
      }
    }
  }
  return rows;
}

function candidateSlotKeys(boardGroupId: string, boardKey: BoardGroupKey | undefined, row: ReportRow): string[] {
  const canonicalGroup = canonicalName(row.group);
  const canonicalTitle = canonicalName(row.title);
  const groups = [canonicalGroup, ...groupAliases(boardKey, canonicalGroup)];
  if (
    boardKey === 'bishopric' &&
    canonicalGroup === 'bishopric' &&
    BISHOPRIC_SUPPORT_TITLES.has(canonicalTitle)
  ) {
    groups.push(BISHOPRIC_SUPPORT_GROUP);
  }
  const titles = [canonicalTitle, ...titleAliases(canonicalGroup, canonicalTitle)];
  const keys: string[] = [];
  for (const group of groups) {
    for (const title of titles) {
      keys.push([boardGroupId, group, title].join('\u0000'));
    }
  }
  return keys;
}

const BISHOPRIC_ROLE_TITLE = {
  bishop: 'bishop',
  first_counselor: 'bishopric first counselor',
  second_counselor: 'bishopric second counselor',
} as const;

function bishopricOfficeOccupant(rows: readonly ReportRow[], role: keyof typeof BISHOPRIC_ROLE_TITLE): string | null {
  const title = BISHOPRIC_ROLE_TITLE[role];
  for (const row of rows) {
    if (canonicalName(row.organization) !== 'bishopric' || canonicalName(row.title) !== title) continue;
    return row.occupant;
  }
  return null;
}

/** A reference that names someone the Bishopric row does not is a disagreement. A vacant reference agrees. */
function referencesDisagree(rows: readonly ReportRow[]): boolean {
  for (const row of rows) {
    const role = bishopricReference(row.organization, row.group, row.title);
    if (role === null || row.occupant === null) continue;
    const office = bishopricOfficeOccupant(rows, role);
    if (office === null || canonicalName(office) !== canonicalName(row.occupant)) return true;
  }
  return false;
}

export function planImport(input: {
  readonly bundle: ImportBundle;
  readonly ward: Ward;
  readonly current: Board;
  readonly previousFingerprints?: Readonly<Partial<Record<keyof ImportFingerprints, string>>>;
}): ImportPlan {
  const reconciled = reconcile({
    bundle: input.bundle,
    members: Object.values(input.ward.members).map((member) => ({ id: member.id, name: member.name })),
    ...(input.previousFingerprints === undefined
      ? {}
      : { previousFingerprints: input.previousFingerprints }),
  });
  const decisionByKey = new Map<string, PersonDecision>();
  for (const decision of reconciled.decisions) decisionByKey.set(decision.key, decision);

  const returning: { key: string; memberId: string }[] = [];
  const needsCategory: string[] = [];
  const needsGender: string[] = [];
  for (const decision of reconciled.decisions) {
    if (decision.kind === 'matched') {
      const member = input.ward.members[memberId(decision.memberId)];
      if (member !== undefined && member.removedDate !== null) {
        returning.push({ key: decision.key, memberId: decision.memberId });
      }
    } else if (decision.kind === 'new') {
      if (decision.category === null) needsCategory.push(decision.key);
      if (decision.gender === null) needsGender.push(decision.key);
    } else {
      needsCategory.push(decision.key);
      if (decision.gender === null) needsGender.push(decision.key);
      if (decision.reason !== 'report_conflict') {
        for (const candidate of decision.candidates) {
          const member = input.ward.members[memberId(candidate.memberId)];
          if (member !== undefined && member.removedDate !== null) {
            returning.push({ key: decision.key, memberId: candidate.memberId });
          }
        }
      }
    }
  }

  const initialByKey = new Map<BoardGroupKey, string>();
  const initialByName = new Map<string, string>();
  for (const group of Object.values(input.current.boardGroups)) {
    if (group.key !== null && !initialByKey.has(group.key)) initialByKey.set(group.key, group.id);
    const name = canonicalName(group.name);
    if (!initialByName.has(name)) initialByName.set(name, group.id);
  }

  const existingBoardId = (organization: string): string | undefined => {
    const canonical = canonicalName(organization);
    const mapped = mappedKey(canonical);
    if (mapped !== undefined) {
      const byKey = initialByKey.get(mapped);
      if (byKey !== undefined) return byKey;
    }
    return initialByName.get(canonical);
  };

  const rows = reportRows(input.bundle);
  // Aaronic bishopric rows are references. They are not matched or created as seats.
  const seatRows = rows.filter((row) => bishopricReference(row.organization, row.group, row.title) === null);
  const slots = slotsByBoardKey(input.current);
  const used = new Map<string, number>();
  const taken = new Set<string>();
  const matchedRows: { row: ReportRow; slot: Slot }[] = [];
  const unmatched: ReportRow[] = [];
  for (const row of seatRows) {
    const boardGroupId = existingBoardId(row.organization);
    let matchedSlot: { key: string; slot: Slot; nextIndex: number } | undefined;
    if (boardGroupId !== undefined) {
      const boardKey = mappedKey(canonicalName(row.organization));
      for (const key of candidateSlotKeys(boardGroupId, boardKey, row)) {
        const available = slots.get(key) ?? [];
        const index = used.get(key) ?? 0;
        const slot = available[index];
        if (slot !== undefined) {
          matchedSlot = { key, slot, nextIndex: index + 1 };
          break;
        }
      }
    }
    if (matchedSlot !== undefined) {
      used.set(matchedSlot.key, matchedSlot.nextIndex);
      taken.add(matchedSlot.slot.positionId);
      matchedRows.push({ row, slot: matchedSlot.slot });
    } else {
      unmatched.push(row);
    }
  }

  const boardIdentity = (organization: string): string => {
    const canonical = canonicalName(organization);
    const mapped = mappedKey(canonical);
    if (mapped !== undefined) {
      const existing = initialByKey.get(mapped);
      if (existing !== undefined) return `existing:${existing}`;
    }
    const named = initialByName.get(canonical);
    if (named !== undefined) return `existing:${named}`;
    if (mapped !== undefined && !initialByKey.has(mapped)) return `create-key:${mapped}`;
    return `create-name:${canonical}`;
  };

  const slotKey = (row: ReportRow): string =>
    `${boardIdentity(row.organization)}\u0000${canonicalName(row.group)}\u0000${canonicalName(row.title)}`;

  const unmatchedCounts = new Map<string, number>();
  const unmatchedCustom = new Map<string, boolean>();
  for (const row of unmatched) {
    const key = slotKey(row);
    unmatchedCounts.set(key, (unmatchedCounts.get(key) ?? 0) + 1);
    if (row.custom) unmatchedCustom.set(key, true);
  }

  const callingByBoard = new Map<string, string>();
  for (const group of Object.values(input.current.callingGroups)) {
    const boardGroup = rootBoard(input.current, group);
    if (boardGroup === undefined) continue;
    const key = `${boardGroup.id}\u0000${canonicalName(group.name)}`;
    if (!callingByBoard.has(key)) callingByBoard.set(key, group.id);
  }

  const creations: PlannedCreation[] = [];
  const createdByKey = new Map<BoardGroupKey, StructureRef>();
  const createdByName = new Map<string, StructureRef>();
  const createdCalling = new Map<string, StructureRef>();
  const createdLists = new Map<string, StructureRef>();
  const usedKeys = new Set<BoardGroupKey>(initialByKey.keys());
  const boardOrders = Object.values(input.current.boardGroups).map((group) => group.order);
  const callingOrders = new Map<string, number[]>();
  for (const group of Object.values(input.current.callingGroups)) {
    const boardGroup = rootBoard(input.current, group);
    if (boardGroup === undefined) continue;
    const key = `existing:${boardGroup.id}`;
    const orders = callingOrders.get(key) ?? [];
    orders.push(group.order);
    callingOrders.set(key, orders);
  }
  const assignmentOrders = new Map<string, number[]>();
  for (const assignment of Object.values(input.current.assignments)) {
    const key = `existing:${assignment.groupId}`;
    const orders = assignmentOrders.get(key) ?? [];
    orders.push(assignment.order);
    assignmentOrders.set(key, orders);
  }
  const positionOrders = new Map<string, number[]>();
  for (const position of Object.values(input.current.positions)) {
    const key = `existing:${position.assignmentId}`;
    const orders = positionOrders.get(key) ?? [];
    orders.push(position.order);
    positionOrders.set(key, orders);
  }
  let sequence = 0;
  const tempId = (prefix: string): string => {
    sequence += 1;
    return `${prefix}-${String(sequence)}`;
  };
  const takeOrder = (orders: number[]): number => {
    const order = nextOrder(orders);
    orders.push(order);
    return order;
  };

  const resolveBoardGroup = (organization: string): StructureRef => {
    const canonical = canonicalName(organization);
    const mapped = mappedKey(canonical);
    if (mapped !== undefined) {
      const existing = initialByKey.get(mapped);
      if (existing !== undefined) return { kind: 'existing', id: existing };
      const created = createdByKey.get(mapped);
      if (created !== undefined) return created;
    }
    const named = initialByName.get(canonical);
    if (named !== undefined) return { kind: 'existing', id: named };
    const createdNamed = createdByName.get(canonical);
    if (createdNamed !== undefined) return createdNamed;
    const key = mapped !== undefined && !usedKeys.has(mapped) ? mapped : null;
    const id = tempId('bg');
    const ref: StructureRef = { kind: 'new', tempId: id };
    creations.push({
      kind: 'boardGroup',
      tempId: id,
      name: organization,
      key,
      order: takeOrder(boardOrders),
    });
    if (key !== null) {
      usedKeys.add(key);
      createdByKey.set(key, ref);
    }
    createdByName.set(canonical, ref);
    return ref;
  };

  const resolveCallingGroup = (
    boardRef: StructureRef,
    organization: string,
    groupName: string,
    title: string,
  ): StructureRef => {
    const canonical = canonicalName(groupName);
    const boardKey = mappedKey(canonicalName(organization));
    const canonicalTitle = canonicalName(title);
    if (boardRef.kind === 'existing') {
      if (
        boardKey === 'bishopric' &&
        canonical === 'bishopric' &&
        BISHOPRIC_SUPPORT_TITLES.has(canonicalTitle)
      ) {
        const supportId = callingByBoard.get(`${boardRef.id}\u0000${BISHOPRIC_SUPPORT_GROUP}`);
        if (supportId !== undefined) return { kind: 'existing', id: supportId };
      }
      const existing = callingByBoard.get(`${boardRef.id}\u0000${canonical}`);
      if (existing !== undefined) return { kind: 'existing', id: existing };
      for (const alias of groupAliases(boardKey, canonical)) {
        const aliased = callingByBoard.get(`${boardRef.id}\u0000${alias}`);
        if (aliased !== undefined) return { kind: 'existing', id: aliased };
      }
    }
    const key = `${refKey(boardRef)}\u0000${canonical}`;
    const created = createdCalling.get(key);
    if (created !== undefined) return created;
    const id = tempId('cg');
    const ref: StructureRef = { kind: 'new', tempId: id };
    const orders = callingOrders.get(refKey(boardRef)) ?? [];
    callingOrders.set(refKey(boardRef), orders);
    creations.push({
      kind: 'callingGroup',
      tempId: id,
      name: groupName,
      parent: boardRef,
      order: takeOrder(orders),
    });
    createdCalling.set(key, ref);
    return ref;
  };

  const existingOfTitle = (callingRef: StructureRef, groupName: string, title: string): CallingAssignment[] => {
    if (callingRef.kind !== 'existing') return [];
    const canonicalGroup = canonicalName(groupName);
    const canonicalTitle = canonicalName(title);
    const inGroup = Object.values(input.current.assignments).filter(
      (assignment) => assignment.groupId === callingRef.id,
    );
    const exact = inGroup.filter((assignment) => canonicalName(assignment.title) === canonicalTitle);
    if (exact.length > 0) return exact;
    const aliases = titleAliases(canonicalGroup, canonicalTitle);
    if (aliases.length === 0) return [];
    const aliasSet = new Set(aliases);
    return inGroup.filter((assignment) => aliasSet.has(canonicalName(assignment.title)));
  };

  const pushPosition = (assignment: StructureRef, orderKey: string): StructureRef => {
    const orders = positionOrders.get(orderKey) ?? [];
    positionOrders.set(orderKey, orders);
    const id = tempId('ps');
    creations.push({ kind: 'position', tempId: id, assignment, order: takeOrder(orders) });
    return { kind: 'new', tempId: id };
  };

  const pushAssignment = (
    callingRef: StructureRef,
    organization: string,
    title: string,
    type: AssignmentType,
    origin: AssignmentOrigin,
  ): StructureRef => {
    const orders = assignmentOrders.get(refKey(callingRef)) ?? [];
    assignmentOrders.set(refKey(callingRef), orders);
    const id = tempId('as');
    creations.push({
      kind: 'assignment',
      tempId: id,
      title,
      organization,
      type,
      origin,
      group: callingRef,
      order: takeOrder(orders),
    });
    return { kind: 'new', tempId: id };
  };

  const planned = new Map<ReportRow, PlannedRow>();
  for (const item of matchedRows) {
    const decisionKey = item.row.occupant === null ? null : canonicalName(item.row.occupant);
    const decision = decisionKey === null ? undefined : decisionByKey.get(decisionKey);
    planned.set(item.row, {
      ...item.row,
      decisionKey,
      conflict: decision?.kind === 'ambiguous' && decision.reason === 'report_conflict',
      position: { kind: 'existing', id: item.slot.positionId },
      assignment: { kind: 'existing', id: item.slot.assignmentId },
      assignmentType: item.slot.assignmentType,
    });
  }

  const openPosition = (assignmentId: string): string | undefined => {
    const open = Object.values(input.current.positions)
      .filter((position) => position.assignmentId === assignmentId && !taken.has(position.id))
      .sort((left, right) => left.order - right.order || left.id.localeCompare(right.id));
    return open[0]?.id;
  };

  let filledExisting = 0;
  const unfamiliar: ImportPlan['unfamiliar'][number][] = [];
  for (const row of unmatched) {
    const boardRef = resolveBoardGroup(row.organization);
    const callingRef = resolveCallingGroup(boardRef, row.organization, row.group, row.title);
    const key = slotKey(row);
    let assignment = createdLists.get(key);
    let assignmentType: AssignmentType = 'list';
    let position: StructureRef | undefined;
    if (assignment === undefined) {
      const existing = existingOfTitle(callingRef, row.group, row.title);
      const existingList = existing.find((item) => item.type === 'list');
      if (existingList !== undefined) {
        const open = openPosition(existingList.id);
        if (open !== undefined) {
          assignment = { kind: 'existing', id: existingList.id };
          position = { kind: 'existing', id: open };
          taken.add(open);
          filledExisting += 1;
        } else {
          assignment = { kind: 'existing', id: existingList.id };
        }
      } else {
        const singles = existing
          .filter((item) => item.type === 'single')
          .sort((left, right) => left.order - right.order || left.id.localeCompare(right.id));
        for (const single of singles) {
          const open = openPosition(single.id);
          if (open === undefined) continue;
          assignment = { kind: 'existing', id: single.id };
          assignmentType = 'single';
          position = { kind: 'existing', id: open };
          taken.add(open);
          filledExisting += 1;
          break;
        }
        if (assignment === undefined) {
          const origin: AssignmentOrigin = row.custom || unmatchedCustom.get(key) === true ? 'custom' : 'standard';
          if (singles.length > 0 || (unmatchedCounts.get(key) ?? 0) > 1) {
            assignment = pushAssignment(callingRef, row.organization, row.title, 'list', origin);
            createdLists.set(key, assignment);
          } else {
            assignment = pushAssignment(callingRef, row.organization, row.title, 'single', origin);
            assignmentType = 'single';
          }
        }
      }
    }
    const placed = position ?? pushPosition(assignment, refKey(assignment));
    const decisionKey = row.occupant === null ? null : canonicalName(row.occupant);
    const decision = decisionKey === null ? undefined : decisionByKey.get(decisionKey);
    planned.set(row, {
      ...row,
      decisionKey,
      conflict: decision?.kind === 'ambiguous' && decision.reason === 'report_conflict',
      position: placed,
      assignment,
      assignmentType,
    });
    if (position === undefined) {
      unfamiliar.push({
        organization: row.organization,
        group: row.group,
        title: row.title,
        vacant: row.occupant === null,
      });
    }
  }

  const plannedRows = seatRows.map((row) => {
    const plannedRow = planned.get(row);
    if (plannedRow === undefined) throw new Error('import row was not planned');
    return plannedRow;
  });
  let usedExisting = filledExisting;
  for (const count of used.values()) usedExisting += count;

  return {
    decisions: reconciled.decisions,
    absent: reconciled.absent,
    duplicates: reconciled.duplicates,
    inconsistentReports: reconciled.inconsistentReports || referencesDisagree(rows),
    returning,
    needsCategory,
    needsGender,
    unfamiliar,
    keptPositions: Object.keys(input.current.positions).length - usedExisting,
    matchedPositions: usedExisting,
    reportDate: input.bundle.organizations.reportDate,
    fingerprints: {
      organizations: reportFingerprint(input.bundle.organizations),
      'without-callings': reportFingerprint(input.bundle.withoutCallings),
      'out-of-unit': reportFingerprint(input.bundle.outOfUnit),
      'member-list': reportFingerprint(input.bundle.memberList),
    },
    currentVersion: input.current.version,
    rows: plannedRows,
    creations,
    ward: input.ward,
    current: input.current,
  };
}
