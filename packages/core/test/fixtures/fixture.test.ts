import { describe, expect, it } from 'vitest';
import {
  BOARD_GROUP_KEYS,
  canPlaceMemberInAssignment,
  classifyCallingGender,
  createBoard,
  createWard,
  proposalDiff,
  proposalId,
  userId,
  type Board,
  type BoardGroupId,
  type CallingGroupId,
  type MemberId,
  type PositionId,
} from '../../src/index.ts';
import {
  buildFixtureProposal,
  buildFixtureWard,
  FIXTURE_MEMBER_NAMES,
  renameBoardIds,
} from '../../src/fixtures/index.ts';

function callingCounts(board: Board): Map<MemberId, number> {
  const counts = new Map<MemberId, number>();
  for (const memberId of Object.values(board.placements)) {
    counts.set(memberId, (counts.get(memberId) ?? 0) + 1);
  }
  return counts;
}

function positionsOf(board: Board, assignment: string): PositionId[] {
  return Object.values(board.positions)
    .filter((p) => p.assignmentId === assignment)
    .map((p) => p.id);
}

describe('fixture ward', () => {
  it('fixture ward is deterministic', () => {
    expect(buildFixtureWard()).toEqual(buildFixtureWard());
  });

  it('fixture ward validates', () => {
    const { ward, current } = buildFixtureWard();

    const wardResult = createWard(ward);
    const boardResult = createBoard(current, ward);

    expect(wardResult).toEqual({ ok: true, value: ward });
    expect(boardResult).toEqual({ ok: true, value: current });
    expect(current.kind).toBe('current');
    expect(Object.isFrozen(current.placements)).toBe(true);
  });

  it('fixture covers the required scenarios', () => {
    const { ward, current } = buildFixtureWard();
    const members = Object.values(ward.members);
    const counts = callingCounts(current);
    const assignments = Object.values(current.assignments);
    const groups = Object.values(current.callingGroups);

    expect(members.length).toBeGreaterThanOrEqual(35);
    expect(members.length).toBeLessThanOrEqual(50);
    expect(members.some((m) => m.needsApproval)).toBe(true);
    expect([...counts.values()].some((n) => n === 2)).toBe(true);
    expect(members.filter((m) => !counts.has(m.id)).length).toBeGreaterThanOrEqual(3);
    expect(members.some((m) => m.category === 'adult')).toBe(true);
    expect(members.some((m) => m.category === 'youth')).toBe(true);
    expect(members.every((m) => m.removedDate === null)).toBe(true);
    expect(members.some((m) => m.tagIds.length > 0)).toBe(true);

    const listWithVacancy = assignments.some((a) => {
      const positions = positionsOf(current, a.id);
      const filled = positions.filter((p) => current.placements[p] !== undefined).length;
      return a.type === 'list' && filled > 0 && filled < positions.length;
    });
    expect(listWithVacancy).toBe(true);
    const vacantSingle = assignments.some(
      (a) => a.type === 'single' && positionsOf(current, a.id).every((p) => current.placements[p] === undefined),
    );
    expect(vacantSingle).toBe(true);
    expect(assignments.some((a) => a.origin === 'custom')).toBe(true);

    expect(Object.values(current.boardGroups).map((g) => g.key).sort()).toEqual([...BOARD_GROUP_KEYS].sort());
    const groupKeys = groups.map((g) => g.key);
    expect(groupKeys).toContain('priests_quorum');
    expect(groupKeys).toContain('elders_quorum_presidency');

    const priests = groups.find((g) => g.key === 'priests_quorum');
    expect(current.oversight.filter((o) => o.fixed)).toEqual([
      { overseer: 'bishop', target: { kind: 'callingGroup', id: priests?.id }, fixed: true },
    ]);

    const memberTags = new Set(members.flatMap((m) => m.tagIds));
    expect(assignments.some((a) => a.preferredMemberTagIds.some((t) => memberTags.has(t)))).toBe(true);
    expect(assignments.some((a) => a.callingTagIds.length > 0)).toBe(true);
  });

  it('fixture seeds the bishopric and the proposed default oversight', () => {
    const { current } = buildFixtureWard();
    const groupByKey = (key: string) => Object.values(current.callingGroups).find((g) => g.key === key)?.id;
    const boardGroupByKey = (key: string) => Object.values(current.boardGroups).find((g) => g.key === key)?.id;
    const bishopric = groupByKey('bishopric');
    const leaders = Object.values(current.assignments)
      .filter((a) => a.groupId === bishopric)
      .map((a) => [a.title, a.type, a.leadershipRole]);

    expect(leaders).toEqual([
      ['Bishop', 'single', 'president'],
      ['First Counselor', 'single', 'counselor'],
      ['Second Counselor', 'single', 'counselor'],
    ]);
    expect(Object.values(current.assignments).map((a) => a.title)).toEqual(
      expect.arrayContaining(['Ward Clerk', 'Executive Secretary']),
    );
    expect(current.oversight).toEqual(
      expect.arrayContaining([
        { overseer: 'first_counselor', target: { kind: 'callingGroup', id: groupByKey('teachers_quorum') }, fixed: false },
        { overseer: 'first_counselor', target: { kind: 'boardGroup', id: boardGroupByKey('sunday_school') }, fixed: false },
        { overseer: 'second_counselor', target: { kind: 'callingGroup', id: groupByKey('deacons_quorum') }, fixed: false },
        { overseer: 'second_counselor', target: { kind: 'boardGroup', id: boardGroupByKey('primary') }, fixed: false },
      ]),
    );
    expect(current.oversight).toHaveLength(5);
  });

  it('fixture has a Relief Society teachers list of four with three filled', () => {
    const { current } = buildFixtureWard();
    const teachers = Object.values(current.assignments).find((a) => a.title === 'Relief Society Teacher');
    const positions = positionsOf(current, teachers?.id ?? '');

    expect(teachers?.type).toBe('list');
    expect(positions).toHaveLength(4);
    expect(positions.filter((p) => current.placements[p] !== undefined)).toHaveLength(3);
  });

  it('fixture names are fictional', () => {
    const { ward } = buildFixtureWard();
    const names = Object.values(ward.members).map((m) => m.name);

    expect(FIXTURE_MEMBER_NAMES.length).toBeGreaterThan(0);
    for (const name of names) {
      expect(FIXTURE_MEMBER_NAMES).toContain(name);
    }
    expect(new Set(names).size).toBe(names.length);
  });
});

describe('fixture proposal', () => {
  it('fixture proposal is an independent copy', () => {
    const { ward, current } = buildFixtureWard();
    const proposal = buildFixtureProposal(current, ward);

    expect(proposal.status).toBe('draft');
    expect(proposal.accepted).toBeNull();
    expect(proposal.baseline.kind).toBe('baseline');
    expect(proposal.board.kind).toBe('proposal');
    expect(new Set([proposal.baseline.id, proposal.board.id, current.id]).size).toBe(3);
    expect({ ...proposal.baseline, id: current.id, kind: current.kind }).toEqual(current);
    expect({ ...proposal.board, id: current.id, kind: current.kind }).toEqual(current);
    expect(proposal.board.placements).not.toBe(current.placements);
    expect(proposal.baseline.placements).not.toBe(proposal.board.placements);

    const positionId = Object.keys(proposal.board.placements)[0] as PositionId;
    const original = current.placements[positionId];
    expect(() => {
      (proposal.board.placements as Record<string, string>)[positionId] = 'm-other';
    }).toThrow(TypeError);
    expect(current.placements[positionId]).toBe(original);
  });

  it('fixture proposal is deterministic and accepts overrides', () => {
    const { ward, current } = buildFixtureWard();

    expect(buildFixtureProposal(current, ward)).toEqual(buildFixtureProposal(current, ward));

    const second = buildFixtureProposal(current, ward, { id: proposalId('pr-0002'), name: 'Option B', tabOrder: 1 });
    const first = buildFixtureProposal(current, ward);
    expect(second.name).toBe('Option B');
    expect(second.tabOrder).toBe(1);
    expect(second.board.id).not.toBe(first.board.id);
    expect(second.baseline.id).not.toBe(first.baseline.id);
  });

  it('fixture members have explicit gender and assignments carry valid Handbook gender rules', () => {
    const { ward, current } = buildFixtureWard();
    const members = Object.values(ward.members);

    for (const member of members) {
      expect(['M', 'F']).toContain(member.gender);
    }
    expect(members.some((m) => m.gender === 'M')).toBe(true);
    expect(members.some((m) => m.gender === 'F')).toBe(true);

    const rootBoardGroupName = (groupId: CallingGroupId): string => {
      let group = current.callingGroups[groupId];
      while (group !== undefined && group.parent.kind === 'callingGroup') {
        group = current.callingGroups[group.parent.id];
      }
      const bgId: BoardGroupId | undefined = group?.parent.kind === 'boardGroup' ? group.parent.id : undefined;
      return bgId === undefined ? '' : (current.boardGroups[bgId]?.name ?? '');
    };

    const rules = new Set<string>();
    for (const assignment of Object.values(current.assignments)) {
      const expectedRule = classifyCallingGender(rootBoardGroupName(assignment.groupId), assignment.title);
      expect(assignment.genderRule).toBe(expectedRule);
      if (assignment.genderRule !== undefined) rules.add(assignment.genderRule);
    }
    expect([...rules].sort()).toEqual(['F', 'M', 'any', 'presidency_aligned']);

    for (const [posId, holderId] of Object.entries(current.placements)) {
      const position = current.positions[posId as PositionId];
      expect(position).toBeDefined();
      if (position === undefined) continue;
      expect(
        canPlaceMemberInAssignment(current, ward, holderId, position.assignmentId, {
          ignorePositions: new Set([position.id]),
        }),
      ).toEqual({ ok: true });
    }
  });

  it('renameBoardIds rewrites positions, assignments, oversight, and approvals consistently while keeping lineages', () => {
    const { ward, current } = buildFixtureWard();
    const firstPlacement = Object.entries(current.placements)[0];
    expect(firstPlacement).toBeDefined();
    if (firstPlacement === undefined) return;
    const [samplePosId, sampleMemberId] = firstPlacement;
    const withApproval = createBoard(
      {
        ...current,
        approvals: [
          {
            memberId: sampleMemberId,
            positionId: samplePosId as PositionId,
            approvedBy: userId('u-admin'),
            approvedAt: '2026-01-05T12:00:00Z',
          },
        ],
      },
      ward,
    );
    expect(withApproval.ok).toBe(true);
    if (!withApproval.ok) return;

    const renamed = renameBoardIds(withApproval.value, 'copy');
    const validated = createBoard(renamed, ward);
    expect(validated.ok).toBe(true);

    const sharedPositions = Object.keys(renamed.positions).filter((id) => id in current.positions);
    const sharedAssignments = Object.keys(renamed.assignments).filter((id) => id in current.assignments);
    expect(sharedPositions).toEqual([]);
    expect(sharedAssignments).toEqual([]);

    const originalLineages = Object.values(current.positions)
      .map((p) => p.lineageId)
      .sort();
    const renamedLineages = Object.values(renamed.positions)
      .map((p) => p.lineageId)
      .sort();
    expect(renamedLineages).toEqual(originalLineages);

    expect(renamed.approvals).toHaveLength(1);
    expect(renamed.approvals[0]?.positionId).not.toBe(samplePosId);
    expect(renamed.positions[renamed.approvals[0]?.positionId as PositionId]).toBeDefined();
    expect(renamed.oversight).toHaveLength(current.oversight.length);
  });

  it('buildFixtureProposal with distinctIds produces disjoint baseline and proposal IDs with identical lineages', () => {
    const { ward, current } = buildFixtureWard();
    const proposal = buildFixtureProposal(current, ward, { distinctIds: true });

    const baselinePos = new Set(Object.keys(proposal.baseline.positions));
    const boardPos = new Set(Object.keys(proposal.board.positions));
    const currentPos = new Set(Object.keys(current.positions));
    expect([...baselinePos].filter((id) => boardPos.has(id))).toEqual([]);
    expect([...baselinePos].filter((id) => currentPos.has(id))).toEqual([]);
    expect([...boardPos].filter((id) => currentPos.has(id))).toEqual([]);

    const baselineAsg = new Set(Object.keys(proposal.baseline.assignments));
    const boardAsg = new Set(Object.keys(proposal.board.assignments));
    expect([...baselineAsg].filter((id) => boardAsg.has(id))).toEqual([]);

    const lineagesOf = (b: Board) => Object.values(b.positions).map((p) => p.lineageId).sort();
    expect(lineagesOf(proposal.baseline)).toEqual(lineagesOf(current));
    expect(lineagesOf(proposal.board)).toEqual(lineagesOf(current));
    expect(proposalDiff(proposal)).toEqual({
      callings: [],
      releases: [],
      addedPositions: [],
      removedPositions: [],
    });
  });
});
