import { describe, expect, it } from 'vitest';
import {
  addToList,
  APPROVAL_ERROR_CODES,
  approvalRequirements,
  approvePlacement,
  assignmentId,
  boardGroupId,
  boardId,
  createBoard,
  createProposal,
  createWard,
  diffBoards,
  dropAllApprovals,
  dropMemberApprovals,
  lineageId,
  memberId,
  placeInPosition,
  positionId,
  proposalId,
  unapprovedPlacements,
  userId,
  type Approval,
  type Board,
  type BoardGroupKey,
  type CallingGroup,
  type MemberId,
  type PositionId,
  type Proposal,
  type Ward,
} from '../../src/index.ts';
import { buildFixtureProposal, buildFixtureWard } from '../../src/fixtures/index.ts';
import { assignment, callingGroup, member, position, valueOf, wardOf } from '../model/helpers.ts';
import {
  assignmentNamed,
  contextFor,
  expectError,
  expectOk,
  isDeeplyFrozen,
  memberNamed,
  positionNamed,
  positionsOf,
  rebuild,
} from '../ops/helpers.ts';

const PRIMARY = ['Primary Teachers', 'Primary Teacher'] as const;
const CHORISTER = ['Music', 'Chorister'] as const;
const PRIMARY_SECRETARY = ['Primary Presidency', 'Secretary'] as const;
const RS_TEACHERS = ['Relief Society Teachers', 'Relief Society Teacher'] as const;
const SS_SECRETARY = ['Sunday School Presidency', 'Secretary'] as const;

const APPROVER = userId('u-editor');
const APPROVED_AT = '2026-03-01T15:04:05Z';
const APPROVED_AT_OFFSET = '2026-03-01T15:04:05-06:00';

interface FixtureProposal {
  readonly ward: Ward;
  readonly current: Board;
  readonly proposal: Proposal;
  readonly cy: MemberId;
  readonly primary: PositionId;
  readonly chorister: PositionId;
}

function fixtureProposal(): FixtureProposal {
  const { ward, current } = buildFixtureWard();
  const proposal = buildFixtureProposal(current, ward);
  const cy = memberNamed(ward, 'Cy Mockup');
  return {
    ward,
    current,
    proposal,
    cy,
    primary: positionNamed(proposal.board, ...PRIMARY, 1),
    chorister: positionNamed(proposal.board, ...CHORISTER),
  };
}

function replaceBoard(proposal: Proposal, ward: Ward, board: Board): Proposal {
  return valueOf(createProposal({ ...proposal, board }, ward));
}

function replaceBaseline(proposal: Proposal, ward: Ward, baseline: Board): Proposal {
  return valueOf(createProposal({ ...proposal, baseline }, ward));
}

function withStatus(proposal: Proposal, ward: Ward, status: 'draft' | 'accepted'): Proposal {
  if (status === 'accepted') {
    return valueOf(
      createProposal(
        {
          ...proposal,
          status,
          accepted: { by: userId('u-admin'), at: '2026-04-02T18:00:00Z', summary: 'Accepted for the test.' },
        },
        ward,
      ),
    );
  }
  return valueOf(createProposal({ ...proposal, status, accepted: null }, ward));
}

function withNeedsApproval(ward: Ward, id: MemberId, needsApproval: boolean): Ward {
  const current = ward.members[id];
  if (current === undefined) {
    throw new Error(`missing member ${id}`);
  }
  return valueOf(
    createWard({
      tags: ward.tags,
      members: { ...ward.members, [id]: { ...current, needsApproval } },
    }),
  );
}

function place(proposal: Proposal, ward: Ward, member: MemberId, from: PositionId | null, to: PositionId): Proposal {
  const board = expectOk(placeInPosition(proposal.board, contextFor(ward), { memberId: member, from, to }));
  return replaceBoard(proposal, ward, board);
}

function approvalOf(member: MemberId, position: PositionId, approvedBy = APPROVER, approvedAt = APPROVED_AT): Approval {
  return { memberId: member, positionId: position, approvedBy, approvedAt };
}

function withoutPosition<V>(record: Readonly<Record<PositionId, V>>, key: PositionId): Record<PositionId, V> {
  const copy: Record<PositionId, V> = {};
  for (const [entryKey, value] of Object.entries(record)) {
    if (entryKey !== key && value !== undefined) {
      copy[positionId(entryKey)] = value;
    }
  }
  return copy;
}

function approve(
  board: Board,
  ward: Ward,
  baseline: Board,
  member: MemberId,
  placedAt: PositionId,
  approvedBy = APPROVER,
  approvedAt = APPROVED_AT,
): Board {
  return expectOk(
    approvePlacement(board, contextFor(ward), {
      baseline,
      memberId: member,
      positionId: placedAt,
      approvedBy,
      approvedAt,
    }),
  );
}

/** Swaps lineage ids and moves `member` from `from` to `to`, so position id and lineage no longer agree. */
function crossLineages(board: Board, ward: Ward, from: PositionId, to: PositionId, occupant: MemberId): Board {
  const fromPosition = board.positions[from];
  const toPosition = board.positions[to];
  if (fromPosition === undefined || toPosition === undefined) {
    throw new Error('missing position');
  }
  const placements: Record<PositionId, MemberId> = { ...withoutPosition(board.placements, from), [to]: occupant };
  return rebuild(board, ward, {
    positions: {
      ...board.positions,
      [from]: { ...fromPosition, lineageId: toPosition.lineageId },
      [to]: { ...toPosition, lineageId: fromPosition.lineageId },
    },
    placements,
  });
}

function rekeyPosition(board: Board, ward: Ward, from: PositionId, to: PositionId): Board {
  const current = board.positions[from];
  if (current === undefined) {
    throw new Error(`missing position ${from}`);
  }
  const positions: Record<PositionId, (typeof current)> = {
    ...withoutPosition(board.positions, from),
    [to]: { ...current, id: to },
  };
  const occupant = board.placements[from];
  const placements: Record<PositionId, MemberId> =
    occupant === undefined
      ? withoutPosition(board.placements, from)
      : { ...withoutPosition(board.placements, from), [to]: occupant };
  return rebuild(board, ward, {
    positions,
    placements,
    approvals: board.approvals.map((entry) => (entry.positionId === from ? { ...entry, positionId: to } : entry)),
  });
}

function swapBoardGroupOrder(board: Board, ward: Ward, keyA: BoardGroupKey, keyB: BoardGroupKey): Board {
  const groupA = Object.values(board.boardGroups).find((group) => group.key === keyA);
  const groupB = Object.values(board.boardGroups).find((group) => group.key === keyB);
  if (groupA === undefined || groupB === undefined) {
    throw new Error('missing board group');
  }
  return rebuild(board, ward, {
    boardGroups: {
      ...board.boardGroups,
      [groupA.id]: { ...groupA, order: groupB.order },
      [groupB.id]: { ...groupB, order: groupA.order },
    },
  });
}

describe('needs-approval placements', () => {
  it('an unchanged placement needs no approval', () => {
    const { ward, proposal, cy, primary } = fixtureProposal();

    expect(proposal.board.placements[primary]).toBe(cy);
    expect(ward.members[cy]?.needsApproval).toBe(true);
    expect(approvalRequirements(proposal, ward)).toEqual([]);
    expect(unapprovedPlacements(proposal, ward)).toEqual([]);
  });

  it('a suggested calling for a flagged member needs approval', () => {
    const setup = fixtureProposal();
    const moved = place(setup.proposal, setup.ward, setup.cy, setup.primary, setup.chorister);

    expect(approvalRequirements(moved, setup.ward)).toEqual([
      { memberId: setup.cy, positionId: setup.chorister, approval: null },
    ]);

    // The destination position id is occupied by Cy on the baseline, but under a different lineage.
    // Comparing position ids would hide the suggested calling.
    const crossedBaseline = crossLineages(setup.proposal.baseline, setup.ward, setup.primary, setup.chorister, setup.cy);
    const crossed = replaceBaseline(moved, setup.ward, crossedBaseline);
    const proposalLineage = crossed.board.positions[setup.chorister]?.lineageId;
    const baselineLineage = crossed.baseline.positions[setup.chorister]?.lineageId;

    expect(crossed.baseline.placements[setup.chorister]).toBe(setup.cy);
    expect(proposalLineage).toBeDefined();
    expect(proposalLineage).not.toBe(baselineLineage);
    expect(approvalRequirements(crossed, setup.ward)).toEqual([
      { memberId: setup.cy, positionId: setup.chorister, approval: null },
    ]);
    expect(approve(crossed.board, setup.ward, crossed.baseline, setup.cy, setup.chorister).approvals).toEqual([
      approvalOf(setup.cy, setup.chorister),
    ]);
  });

  it('an unflagged member never needs approval', () => {
    const { ward, proposal } = fixtureProposal();
    const ivy = memberNamed(ward, 'Ivy Notreal');
    const chorister = positionNamed(proposal.board, ...CHORISTER);

    expect(ward.members[ivy]?.needsApproval).toBe(false);
    expect(ward.members[ivy]?.tagIds.length).toBeGreaterThan(0);

    const moved = place(proposal, ward, ivy, null, chorister);

    expect(moved.board.placements[chorister]).toBe(ivy);
    expect(approvalRequirements(moved, ward)).toEqual([]);
  });

  it('a position added in the proposal needs approval', () => {
    const setup = fixtureProposal();
    const ivy = memberNamed(setup.ward, 'Ivy Notreal');
    const teachers = assignmentNamed(setup.proposal.board, ...RS_TEACHERS);
    const filled = expectOk(
      addToList(setup.proposal.board, contextFor(setup.ward, 'fill'), {
        memberId: ivy,
        from: null,
        assignmentId: teachers.id,
      }),
    );
    expect(positionsOf(filled, teachers.id).every((slot) => filled.placements[slot.id] !== undefined)).toBe(true);

    const added = expectOk(
      addToList(filled, contextFor(setup.ward, 'add'), {
        memberId: setup.cy,
        from: setup.primary,
        assignmentId: teachers.id,
      }),
    );
    const created = positionsOf(added, teachers.id).filter((slot) => !(slot.id in filled.positions));
    expect(created).toHaveLength(1);
    const createdId = created[0]?.id;
    if (createdId === undefined) {
      throw new Error('expected a new list position');
    }
    const createdLineage = added.positions[createdId]?.lineageId;
    expect(
      Object.values(setup.proposal.baseline.positions).some((slot) => slot.lineageId === createdLineage),
    ).toBe(false);

    const next = replaceBoard(setup.proposal, setup.ward, added);
    expect(approvalRequirements(next, setup.ward)).toEqual([
      { memberId: setup.cy, positionId: createdId, approval: null },
    ]);
  });

  it('approvePlacement records approver and time', () => {
    const setup = fixtureProposal();
    const moved = place(setup.proposal, setup.ward, setup.cy, setup.primary, setup.chorister);
    const before = moved.board;

    const next = approve(before, setup.ward, moved.baseline, setup.cy, setup.chorister, APPROVER, APPROVED_AT_OFFSET);
    const approval = approvalOf(setup.cy, setup.chorister, APPROVER, APPROVED_AT_OFFSET);

    expect(next.approvals).toEqual([approval]);
    expect(next.id).toBe(before.id);
    expect(next.kind).toBe(before.kind);
    expect(next.version).toBe(before.version);
    expect({ ...next, approvals: before.approvals }).toEqual(before);

    const recorded = replaceBoard(moved, setup.ward, next);
    expect(approvalRequirements(recorded, setup.ward)).toEqual([
      { memberId: setup.cy, positionId: setup.chorister, approval },
    ]);
  });

  it('approval is tied to member and position', () => {
    const setup = fixtureProposal();
    const primarySec = positionNamed(setup.proposal.board, ...PRIMARY_SECRETARY);
    const secretary = positionNamed(setup.proposal.board, ...SS_SECRETARY);
    const holdingBoth = place(
      place(setup.proposal, setup.ward, setup.cy, null, setup.chorister),
      setup.ward,
      setup.cy,
      null,
      primarySec,
    );
    const approved = approve(holdingBoth.board, setup.ward, holdingBoth.baseline, setup.cy, setup.chorister);
    const moved = expectOk(
      placeInPosition(approved, contextFor(setup.ward), { memberId: setup.cy, from: primarySec, to: secretary }),
    );
    const proposal = replaceBoard(holdingBoth, setup.ward, moved);
    const kept = approvalOf(setup.cy, setup.chorister);

    expect(moved.approvals).toEqual([kept]);
    expect(approvalRequirements(proposal, setup.ward)).toEqual([
      { memberId: setup.cy, positionId: secretary, approval: null },
      { memberId: setup.cy, positionId: setup.chorister, approval: kept },
    ]);
  });

  it('approving what needs no approval is refused', () => {
    const setup = fixtureProposal();
    const ctx = contextFor(setup.ward);
    const unchanged = expectError(
      approvePlacement(setup.proposal.board, ctx, {
        baseline: setup.proposal.baseline,
        memberId: setup.cy,
        positionId: setup.primary,
        approvedBy: APPROVER,
        approvedAt: APPROVED_AT,
      }),
    );
    const ivy = memberNamed(setup.ward, 'Ivy Notreal');
    const placed = expectOk(
      placeInPosition(setup.proposal.board, ctx, { memberId: ivy, from: null, to: setup.chorister }),
    );
    const unflagged = expectError(
      approvePlacement(placed, ctx, {
        baseline: setup.proposal.baseline,
        memberId: ivy,
        positionId: setup.chorister,
        approvedBy: APPROVER,
        approvedAt: APPROVED_AT,
      }),
    );

    expect([unchanged.code, unflagged.code]).toEqual(['approval_not_required', 'approval_not_required']);
    expect(setup.proposal.board.approvals).toEqual([]);
    expect(placed.approvals).toEqual([]);
  });

  it('approving twice is refused', () => {
    const setup = fixtureProposal();
    const moved = place(setup.proposal, setup.ward, setup.cy, setup.primary, setup.chorister);
    const first = approve(moved.board, setup.ward, moved.baseline, setup.cy, setup.chorister);
    const snapshot = structuredClone(first);

    const second = expectError(
      approvePlacement(first, contextFor(setup.ward), {
        baseline: moved.baseline,
        memberId: setup.cy,
        positionId: setup.chorister,
        approvedBy: userId('u-other'),
        approvedAt: '2026-04-01T00:00:00Z',
      }),
    );

    expect(second.code).toBe('already_approved');
    expect(first).toEqual(snapshot);
    expect(first.approvals).toEqual([approvalOf(setup.cy, setup.chorister)]);
  });

  it('approvePlacement validates its inputs', () => {
    expect(APPROVAL_ERROR_CODES).toEqual(['not_placed', 'approval_not_required', 'already_approved']);

    const setup = fixtureProposal();
    const moved = place(setup.proposal, setup.ward, setup.cy, setup.primary, setup.chorister);
    const snapshot = structuredClone(moved.board);
    const ctx = contextFor(setup.ward);
    const valid = {
      baseline: moved.baseline,
      memberId: setup.cy,
      positionId: setup.chorister,
      approvedBy: APPROVER,
      approvedAt: APPROVED_AT,
    };

    const emptyApprover = expectError(approvePlacement(moved.board, ctx, { ...valid, approvedBy: userId('') }));
    const blankApprover = expectError(approvePlacement(moved.board, ctx, { ...valid, approvedBy: userId('   ') }));
    const noZone = expectError(approvePlacement(moved.board, ctx, { ...valid, approvedAt: '2026-03-01T15:04:05' }));
    const impossibleDay = expectError(
      approvePlacement(moved.board, ctx, { ...valid, approvedAt: '2026-02-31T00:00:00Z' }),
    );
    const proposalBaseline = expectError(approvePlacement(moved.board, ctx, { ...valid, baseline: moved.board }));
    const currentBaseline = expectError(approvePlacement(moved.board, ctx, { ...valid, baseline: setup.current }));
    const unknownMember = expectError(
      approvePlacement(moved.board, ctx, { ...valid, memberId: memberId('m-missing') }),
    );
    const unknownPosition = expectError(
      approvePlacement(moved.board, ctx, { ...valid, positionId: positionId('p-missing') }),
    );
    const notInPrimary = expectError(approvePlacement(moved.board, ctx, { ...valid, positionId: setup.primary }));
    const secretary = positionNamed(moved.board, ...SS_SECRETARY);
    const notInVacancy = expectError(approvePlacement(moved.board, ctx, { ...valid, positionId: secretary }));

    expect(emptyApprover.code).toBe('invalid_operation');
    expect(blankApprover.code).toBe('invalid_operation');
    expect(noZone.code).toBe('invalid_operation');
    expect(impossibleDay.code).toBe('invalid_operation');
    expect(proposalBaseline.code).toBe('invalid_operation');
    expect(currentBaseline.code).toBe('invalid_operation');
    expect(unknownMember.code).toBe('not_found');
    expect(unknownPosition.code).toBe('not_found');
    expect(notInPrimary.code).toBe('not_placed');
    expect(notInVacancy.code).toBe('not_placed');
    expect(moved.board).toEqual(snapshot);
  });

  it('approvePlacement refuses non-proposal boards', () => {
    const { ward, current, proposal, cy, primary } = fixtureProposal();
    const ctx = contextFor(ward);
    const request = {
      baseline: proposal.baseline,
      memberId: cy,
      positionId: primary,
      approvedBy: APPROVER,
      approvedAt: APPROVED_AT,
    };

    expect(expectError(approvePlacement(current, ctx, request)).code).toBe('board_not_editable');
    expect(expectError(approvePlacement(proposal.baseline, ctx, request)).code).toBe('board_not_editable');
  });

  it('accepted proposals report no requirements', () => {
    const setup = fixtureProposal();
    const moved = place(setup.proposal, setup.ward, setup.cy, setup.primary, setup.chorister);
    const accepted = withStatus(moved, setup.ward, 'accepted');

    expect(accepted.status).toBe('accepted');
    expect(approvalRequirements(accepted, setup.ward)).toEqual([]);
    expect(unapprovedPlacements(accepted, setup.ward)).toEqual([]);

    const draft = withStatus(accepted, setup.ward, 'draft');
    expect(approvalRequirements(draft, setup.ward)).toEqual([
      { memberId: setup.cy, positionId: setup.chorister, approval: null },
    ]);
  });

  it('clearing the flag removes the requirement', () => {
    const setup = fixtureProposal();
    const moved = place(setup.proposal, setup.ward, setup.cy, setup.primary, setup.chorister);
    const cleared = withNeedsApproval(setup.ward, setup.cy, false);

    expect(cleared.members[setup.cy]?.needsApproval).toBe(false);
    expect(approvalRequirements(moved, cleared)).toEqual([]);
    expect(approvalRequirements(moved, setup.ward)).toEqual([
      { memberId: setup.cy, positionId: setup.chorister, approval: null },
    ]);
  });

  it('dropMemberApprovals removes only that member\'s approvals', () => {
    const setup = fixtureProposal();
    const bea = memberNamed(setup.ward, 'Bea Placeholder');
    const ward = withNeedsApproval(setup.ward, bea, true);
    const primarySec = positionNamed(setup.proposal.board, ...PRIMARY_SECRETARY);
    const secretary = positionNamed(setup.proposal.board, ...SS_SECRETARY);
    const placed = place(
      place(place(setup.proposal, ward, setup.cy, null, setup.chorister), ward, setup.cy, null, primarySec),
      ward,
      bea,
      positionNamed(setup.proposal.board, ...PRIMARY, 0),
      secretary,
    );
    const cyChorister = approve(placed.board, ward, placed.baseline, setup.cy, setup.chorister);
    const cyBoth = approve(cyChorister, ward, placed.baseline, setup.cy, primarySec);
    const all = approve(cyBoth, ward, placed.baseline, bea, secretary, userId('u-bea'), '2026-03-02T10:00:00+00:00');
    const dropped = dropMemberApprovals(all, ward, setup.cy);

    expect(dropped.approvals).toEqual([approvalOf(bea, secretary, userId('u-bea'), '2026-03-02T10:00:00+00:00')]);
    expect(dropped.placements).toEqual(all.placements);
    expect(dropMemberApprovals(dropped, ward, setup.cy)).toEqual(dropped);

    const currentApproved = rebuild(setup.current, ward, { approvals: [approvalOf(setup.cy, setup.primary)] });
    const currentDropped = dropMemberApprovals(currentApproved, ward, setup.cy);
    expect(currentDropped.kind).toBe('current');
    expect(currentDropped.approvals).toEqual([]);
    expect(currentDropped.placements).toEqual(setup.current.placements);
  });

  it('dropAllApprovals empties approvals and keeps placements', () => {
    const setup = fixtureProposal();
    const bea = memberNamed(setup.ward, 'Bea Placeholder');
    const beaPosition = positionNamed(setup.proposal.board, ...PRIMARY, 0);
    const board = rebuild(setup.proposal.board, setup.ward, {
      approvals: [approvalOf(bea, beaPosition), approvalOf(setup.cy, setup.primary)],
    });

    const dropped = dropAllApprovals(board, setup.ward);

    expect(dropped.approvals).toEqual([]);
    expect(dropped.placements).toEqual(board.placements);
    expect(dropped.positions).toEqual(board.positions);
    expect(dropped.id).toBe(board.id);
    expect(dropped.kind).toBe(board.kind);
    expect(dropped.version).toBe(board.version);
    expect({ ...dropped, approvals: board.approvals }).toEqual(board);
    expect(dropAllApprovals(dropped, setup.ward)).toEqual(dropped);

    const baseline = rebuild(setup.proposal.baseline, setup.ward, {
      approvals: [approvalOf(setup.cy, setup.primary)],
    });
    const baselineDropped = dropAllApprovals(baseline, setup.ward);
    expect(baselineDropped.kind).toBe('baseline');
    expect(baselineDropped.approvals).toEqual([]);
    expect(baselineDropped.placements).toEqual(baseline.placements);
  });

  it('unapprovedPlacements lists only unapproved requirements', () => {
    const setup = fixtureProposal();
    const primarySec = positionNamed(setup.proposal.board, ...PRIMARY_SECRETARY);
    const holdingBoth = place(
      place(setup.proposal, setup.ward, setup.cy, null, primarySec),
      setup.ward,
      setup.cy,
      null,
      setup.chorister,
    );
    const approved = approve(holdingBoth.board, setup.ward, holdingBoth.baseline, setup.cy, primarySec);
    const oneLeft = replaceBoard(holdingBoth, setup.ward, approved);

    expect(unapprovedPlacements(oneLeft, setup.ward)).toEqual([
      { memberId: setup.cy, positionId: setup.chorister, approval: null },
    ]);

    const both = approve(approved, setup.ward, holdingBoth.baseline, setup.cy, setup.chorister, APPROVER, APPROVED_AT_OFFSET);
    expect(unapprovedPlacements(replaceBoard(oneLeft, setup.ward, both), setup.ward)).toEqual([]);
  });

  it('results are frozen and inputs untouched', () => {
    const setup = fixtureProposal();
    const moved = place(setup.proposal, setup.ward, setup.cy, setup.primary, setup.chorister);
    const proposalSnapshot = structuredClone(moved);
    const wardSnapshot = structuredClone(setup.ward);
    const baselineSnapshot = structuredClone(moved.baseline);

    const none = approvalRequirements(setup.proposal, setup.ward);
    const requirements = approvalRequirements(moved, setup.ward);
    const pending = unapprovedPlacements(moved, setup.ward);
    const approved = approve(moved.board, setup.ward, moved.baseline, setup.cy, setup.chorister);
    const approvedSnapshot = structuredClone(approved);
    const memberDropped = dropMemberApprovals(approved, setup.ward, setup.cy);
    const allDropped = dropAllApprovals(approved, setup.ward);

    expect(none).toEqual([]);
    expect(isDeeplyFrozen(none)).toBe(true);
    expect(isDeeplyFrozen(requirements)).toBe(true);
    expect(isDeeplyFrozen(pending)).toBe(true);
    expect(isDeeplyFrozen(approved)).toBe(true);
    expect(isDeeplyFrozen(memberDropped)).toBe(true);
    expect(isDeeplyFrozen(allDropped)).toBe(true);
    expect(memberDropped.approvals).toEqual([]);
    expect(allDropped.approvals).toEqual([]);
    expect(moved).toEqual(proposalSnapshot);
    expect(setup.ward).toEqual(wardSnapshot);
    expect(moved.baseline).toEqual(baselineSnapshot);
    expect(approved).toEqual(approvedSnapshot);
  });

  it('a flagged member with two suggested callings needs an approval for each', () => {
    const setup = fixtureProposal();
    const primarySec = positionNamed(setup.proposal.board, ...PRIMARY_SECRETARY);
    const swappedBoard = swapBoardGroupOrder(setup.proposal.board, setup.ward, 'primary', 'ward_wide');
    const swapped = replaceBoard(setup.proposal, setup.ward, swappedBoard);
    const holdingBoth = place(place(swapped, setup.ward, setup.cy, null, primarySec), setup.ward, setup.cy, null, setup.chorister);
    // Ward-wide now sorts before Primary, so chorister precedes primarySec even though its id is greater.
    expect(primarySec < setup.chorister).toBe(true);

    const approvedChorister = approve(holdingBoth.board, setup.ward, holdingBoth.baseline, setup.cy, setup.chorister);
    const partial = replaceBoard(holdingBoth, setup.ward, approvedChorister);
    const choristerApproval = approvalOf(setup.cy, setup.chorister);

    expect(approvalRequirements(partial, setup.ward)).toEqual([
      { memberId: setup.cy, positionId: setup.chorister, approval: choristerApproval },
      { memberId: setup.cy, positionId: primarySec, approval: null },
    ]);
    expect(unapprovedPlacements(partial, setup.ward)).toEqual([
      { memberId: setup.cy, positionId: primarySec, approval: null },
    ]);

    const primarySecApproval = approvalOf(setup.cy, primarySec, userId('u-other'), APPROVED_AT_OFFSET);
    const both = approve(
      approvedChorister,
      setup.ward,
      holdingBoth.baseline,
      setup.cy,
      primarySec,
      primarySecApproval.approvedBy,
      primarySecApproval.approvedAt,
    );
    expect(approvalRequirements(replaceBoard(partial, setup.ward, both), setup.ward)).toEqual([
      { memberId: setup.cy, positionId: setup.chorister, approval: choristerApproval },
      { memberId: setup.cy, positionId: primarySec, approval: primarySecApproval },
    ]);

    const nested = nestedCallings();
    const middle = approve(nested.proposal.board, nested.ward, nested.proposal.baseline, nested.member, nested.second);
    const recorded = replaceBoard(nested.proposal, nested.ward, middle);
    const middleApproval = approvalOf(nested.member, nested.second);

    expect(approvalRequirements(recorded, nested.ward).map((requirement) => requirement.positionId)).toEqual([
      nested.first,
      nested.second,
      nested.third,
      nested.fourth,
    ]);
    expect(approvalRequirements(recorded, nested.ward)).toEqual([
      { memberId: nested.member, positionId: nested.first, approval: null },
      { memberId: nested.member, positionId: nested.second, approval: middleApproval },
      { memberId: nested.member, positionId: nested.third, approval: null },
      { memberId: nested.member, positionId: nested.fourth, approval: null },
    ]);
  });

  it('a flagged member placed back into their baseline position needs no approval', () => {
    const setup = fixtureProposal();
    const away = place(setup.proposal, setup.ward, setup.cy, setup.primary, setup.chorister);
    expect(approvalRequirements(away, setup.ward)).toEqual([
      { memberId: setup.cy, positionId: setup.chorister, approval: null },
    ]);

    const teachers = assignmentNamed(away.board, ...PRIMARY);
    const returnedBoard = expectOk(
      addToList(away.board, contextFor(setup.ward), {
        memberId: setup.cy,
        from: setup.chorister,
        assignmentId: teachers.id,
      }),
    );
    const returned = replaceBoard(away, setup.ward, returnedBoard);
    expect(returned.board.placements[setup.primary]).toBe(setup.cy);
    expect(approvalRequirements(returned, setup.ward)).toEqual([]);

    // Same lineage as the baseline calling, but a position id the baseline does not use.
    const rekeyedId = positionId('p-rekeyed-cy');
    const rekeyed = replaceBoard(returned, setup.ward, rekeyPosition(returned.board, setup.ward, setup.primary, rekeyedId));
    expect(rekeyed.baseline.placements[setup.primary]).toBe(setup.cy);
    expect(rekeyed.board.placements[rekeyedId]).toBe(setup.cy);
    expect(rekeyed.board.positions[rekeyedId]?.lineageId).toBe(rekeyed.baseline.positions[setup.primary]?.lineageId);
    expect(rekeyed.baseline.positions[rekeyedId]).toBeUndefined();
    expect(approvalRequirements(rekeyed, setup.ward)).toEqual([]);
    expect(
      expectError(
        approvePlacement(rekeyed.board, contextFor(setup.ward), {
          baseline: rekeyed.baseline,
          memberId: setup.cy,
          positionId: rekeyedId,
          approvedBy: APPROVER,
          approvedAt: APPROVED_AT,
        }),
      ).code,
    ).toBe('approval_not_required');
  });

  it('clearing the flag leaves stored approvals in place', () => {
    const setup = fixtureProposal();
    const moved = place(setup.proposal, setup.ward, setup.cy, setup.primary, setup.chorister);
    const approved = approve(moved.board, setup.ward, moved.baseline, setup.cy, setup.chorister);
    const proposal = replaceBoard(moved, setup.ward, approved);
    const cleared = withNeedsApproval(setup.ward, setup.cy, false);
    const snapshot = structuredClone(proposal);

    expect(approvalRequirements(proposal, cleared)).toEqual([]);
    expect(unapprovedPlacements(proposal, cleared)).toEqual([]);
    expect(proposal.board.approvals).toEqual([approvalOf(setup.cy, setup.chorister)]);
    expect(proposal).toEqual(snapshot);
  });

  it('flagged member returning to a different slot of their baseline list requires no approval and does not block acceptance', () => {
    const setup = fixtureProposal();
    const teachers = assignmentNamed(setup.proposal.board, ...PRIMARY);
    const primary0 = positionNamed(setup.proposal.board, ...PRIMARY, 0);
    const bea = memberNamed(setup.ward, 'Bea Placeholder');
    expect(setup.proposal.baseline.placements[setup.primary]).toBe(setup.cy);
    expect(setup.proposal.baseline.placements[primary0]).toBe(bea);

    // Move Bea out of slot 0 and Cy out of slot 1, then return Cy to the list (lands in slot 0).
    const vacatedBea = place(setup.proposal, setup.ward, bea, primary0, setup.chorister);
    const vacatedBoth = place(vacatedBea, setup.ward, setup.cy, setup.primary, positionNamed(vacatedBea.board, ...SS_SECRETARY));
    const returnedBoard = expectOk(
      addToList(vacatedBoth.board, contextFor(setup.ward, 'fill'), {
        memberId: setup.cy,
        from: positionNamed(vacatedBoth.board, ...SS_SECRETARY),
        assignmentId: teachers.id,
      }),
    );
    const returned = replaceBoard(vacatedBoth, setup.ward, returnedBoard);

    expect(returned.board.placements[primary0]).toBe(setup.cy);
    expect(returned.board.placements[setup.primary]).toBeUndefined();
    expect(returned.board.positions[primary0]?.lineageId).not.toBe(
      returned.baseline.positions[setup.primary]?.lineageId,
    );
    expect(diffBoards(returned.baseline, returned.board).callings.filter((c) => c.memberId === setup.cy)).toEqual([]);
    expect(approvalRequirements(returned, setup.ward)).toEqual([]);
    expect(unapprovedPlacements(returned, setup.ward)).toEqual([]);
    expect(
      expectError(
        approvePlacement(returned.board, contextFor(setup.ward), {
          baseline: returned.baseline,
          memberId: setup.cy,
          positionId: primary0,
          approvedBy: APPROVER,
          approvedAt: APPROVED_AT,
        }),
      ).code,
    ).toBe('approval_not_required');
  });

  it('flagged member moved to a newly added slot of their baseline list requires no approval', () => {
    const flagged = member('m-flag', { name: 'Ada Flagged', needsApproval: true });
    const other = member('m-other', { name: 'Ben Other', needsApproval: false });
    const third = member('m-third', { name: 'Cal Third', needsApproval: false });
    const ward = wardOf(flagged, other, third);
    const bg = boardGroupId('bg-list-add');
    const cg = callingGroup('cg-list-add', { name: 'Teachers', order: 0, parent: { kind: 'boardGroup', id: bg } });
    const listId = assignmentId('a-teachers');
    const slot0 = position('p-0', listId, { lineageId: lineageId('ln-t-0'), order: 0 });
    const slot1 = position('p-1', listId, { lineageId: lineageId('ln-t-1'), order: 1 });
    const common = {
      version: 1,
      boardGroups: { [bg]: { id: bg, name: 'Primary', order: 0, visible: true, key: null } },
      callingGroups: { [cg.id]: cg },
      assignments: { [listId]: assignment(listId, { groupId: cg.id, title: 'Teachers', type: 'list' }) },
      positions: { [slot0.id]: slot0, [slot1.id]: slot1 },
      oversight: [],
      dugoutInclusions: [],
      approvals: [],
    };
    const baseline = valueOf(
      createBoard(
        { ...common, id: boardId('b-add-base'), kind: 'baseline', placements: { [slot0.id]: other.id, [slot1.id]: flagged.id } },
        ward,
      ),
    );
    // Both baseline slots are occupied by other members; flagged member is moved into a newly added 3rd slot.
    const fullBoard = valueOf(
      createBoard(
        { ...common, id: boardId('b-add-prop'), kind: 'proposal', placements: { [slot0.id]: other.id, [slot1.id]: third.id } },
        ward,
      ),
    );
    const proposal = valueOf(
      createProposal(
        {
          id: proposalId('pr-list-add'),
          name: 'List add',
          rationale: null,
          status: 'draft',
          accepted: null,
          baseline,
          board: fullBoard,
          tabOrder: 0,
          createdAt: '2026-01-04T12:00:00Z',
          updatedAt: '2026-01-04T12:00:00Z',
        },
        ward,
      ),
    );

    const added = expectOk(
      addToList(proposal.board, contextFor(ward, 'add'), {
        memberId: flagged.id,
        from: null,
        assignmentId: listId,
      }),
    );
    const created = positionsOf(added, listId).filter((slot) => !(slot.id in proposal.board.positions));
    expect(created).toHaveLength(1);
    const createdId = created[0]?.id;
    if (createdId === undefined) {
      throw new Error('expected a new list position');
    }
    const createdLineage = added.positions[createdId]?.lineageId;
    expect(Object.values(baseline.positions).some((slot) => slot.lineageId === createdLineage)).toBe(false);

    const moved = replaceBoard(proposal, ward, added);
    expect(moved.board.placements[createdId]).toBe(flagged.id);
    expect(moved.board.placements[slot1.id]).toBe(third.id);
    expect(diffBoards(moved.baseline, moved.board).callings.filter((c) => c.memberId === flagged.id)).toEqual([]);
    expect(approvalRequirements(moved, ward)).toEqual([]);
    expect(unapprovedPlacements(moved, ward)).toEqual([]);
    expect(
      expectError(
        approvePlacement(moved.board, contextFor(ward), {
          baseline: moved.baseline,
          memberId: flagged.id,
          positionId: createdId,
          approvedBy: APPROVER,
          approvedAt: APPROVED_AT,
        }),
      ).code,
    ).toBe('approval_not_required');
  });

  it('flagged member placed into a different list calling still requires approval', () => {
    const setup = fixtureProposal();
    const rsTeachers = assignmentNamed(setup.proposal.board, ...RS_TEACHERS);
    const added = expectOk(
      addToList(setup.proposal.board, contextFor(setup.ward, 'fill'), {
        memberId: setup.cy,
        from: setup.primary,
        assignmentId: rsTeachers.id,
      }),
    );
    const placedAt = positionsOf(added, rsTeachers.id).find((slot) => added.placements[slot.id] === setup.cy)?.id;
    if (placedAt === undefined) {
      throw new Error('expected Cy to be placed in RS Teachers');
    }
    const moved = replaceBoard(setup.proposal, setup.ward, added);

    expect(
      diffBoards(moved.baseline, moved.board).callings.map((c) => ({ memberId: c.memberId, positionId: c.positionId })),
    ).toContainEqual({ memberId: setup.cy, positionId: placedAt });
    expect(approvalRequirements(moved, setup.ward)).toEqual([
      { memberId: setup.cy, positionId: placedAt, approval: null },
    ]);
    expect(unapprovedPlacements(moved, setup.ward)).toEqual([
      { memberId: setup.cy, positionId: placedAt, approval: null },
    ]);
  });

  it('flagged member moved to a different single-person calling still requires approval', () => {
    const flagged = member('m-flag', { name: 'Ada Flagged', needsApproval: true });
    const ward = wardOf(flagged);
    const bg = boardGroupId('bg-singles');
    const cg = callingGroup('cg-singles', { name: 'Singles', order: 0, parent: { kind: 'boardGroup', id: bg } });
    const first = positioned('p-single-a', 'a-single-a', cg.id, 'ln-single-a', 0);
    const second = positioned('p-single-b', 'a-single-b', cg.id, 'ln-single-b', 1);
    const shared = {
      version: 1,
      boardGroups: { [bg]: { id: bg, name: 'Singles Area', order: 0, visible: true, key: null } },
      callingGroups: { [cg.id]: cg },
      assignments: {
        [first.assignment.id]: first.assignment,
        [second.assignment.id]: second.assignment,
      },
      positions: {
        [first.position.id]: first.position,
        [second.position.id]: second.position,
      },
      oversight: [],
      dugoutInclusions: [],
      approvals: [],
    };
    const baseline = valueOf(
      createBoard({ ...shared, id: boardId('b-single-base'), kind: 'baseline', placements: { [first.position.id]: flagged.id } }, ward),
    );
    const board = valueOf(
      createBoard({ ...shared, id: boardId('b-single-prop'), kind: 'proposal', placements: { [second.position.id]: flagged.id } }, ward),
    );
    const proposal = valueOf(
      createProposal(
        {
          id: proposalId('pr-singles'),
          name: 'Single move',
          rationale: null,
          status: 'draft',
          accepted: null,
          baseline,
          board,
          tabOrder: 0,
          createdAt: '2026-01-04T12:00:00Z',
          updatedAt: '2026-01-04T12:00:00Z',
        },
        ward,
      ),
    );

    expect(
      diffBoards(baseline, board).callings.map((c) => ({ memberId: c.memberId, positionId: c.positionId })),
    ).toEqual([{ memberId: flagged.id, positionId: second.position.id }]);
    expect(approvalRequirements(proposal, ward)).toEqual([
      { memberId: flagged.id, positionId: second.position.id, approval: null },
    ]);
    expect(unapprovedPlacements(proposal, ward)).toEqual([
      { memberId: flagged.id, positionId: second.position.id, approval: null },
    ]);
  });

  it('distinct PositionIds and AssignmentIds connected only by lineageId require no approval on the same list', () => {
    const flagged = member('m-flag', { name: 'Ada Flagged', needsApproval: true });
    const ward = wardOf(flagged);
    const bg = boardGroupId('bg-lists');
    const cg = callingGroup('cg-lists', { name: 'Lists', order: 0, parent: { kind: 'boardGroup', id: bg } });
    const baseListId = assignmentId('a-base-teachers');
    const propListId = assignmentId('a-prop-teachers');
    const baseSlot0 = position('p-base-0', baseListId, { lineageId: lineageId('ln-teacher-0'), order: 0 });
    const baseSlot1 = position('p-base-1', baseListId, { lineageId: lineageId('ln-teacher-1'), order: 1 });
    const propSlot0 = position('p-prop-0', propListId, { lineageId: lineageId('ln-teacher-0'), order: 0 });
    const propSlot1 = position('p-prop-1', propListId, { lineageId: lineageId('ln-teacher-1'), order: 1 });
    const common = {
      version: 1,
      boardGroups: { [bg]: { id: bg, name: 'Lists Area', order: 0, visible: true, key: null } },
      callingGroups: { [cg.id]: cg },
      oversight: [],
      dugoutInclusions: [],
      approvals: [],
    };
    const baseline = valueOf(
      createBoard(
        {
          ...common,
          id: boardId('b-list-base'),
          kind: 'baseline',
          assignments: { [baseListId]: assignment(baseListId, { groupId: cg.id, title: 'Teachers', type: 'list' }) },
          positions: { [baseSlot0.id]: baseSlot0, [baseSlot1.id]: baseSlot1 },
          placements: { [baseSlot0.id]: flagged.id },
        },
        ward,
      ),
    );
    const board = valueOf(
      createBoard(
        {
          ...common,
          id: boardId('b-list-prop'),
          kind: 'proposal',
          assignments: { [propListId]: assignment(propListId, { groupId: cg.id, title: 'Teachers', type: 'list' }) },
          positions: { [propSlot0.id]: propSlot0, [propSlot1.id]: propSlot1 },
          placements: { [propSlot1.id]: flagged.id },
        },
        ward,
      ),
    );
    const proposal = valueOf(
      createProposal(
        {
          id: proposalId('pr-distinct-ids'),
          name: 'Distinct ids',
          rationale: null,
          status: 'draft',
          accepted: null,
          baseline,
          board,
          tabOrder: 0,
          createdAt: '2026-01-04T12:00:00Z',
          updatedAt: '2026-01-04T12:00:00Z',
        },
        ward,
      ),
    );

    expect(baseListId).not.toBe(propListId);
    expect(propSlot1.id).not.toBe(baseSlot0.id);
    expect(propSlot1.lineageId).not.toBe(baseSlot0.lineageId);
    expect(diffBoards(baseline, board).callings).toEqual([]);
    expect(approvalRequirements(proposal, ward)).toEqual([]);
    expect(unapprovedPlacements(proposal, ward)).toEqual([]);
    expect(
      expectError(
        approvePlacement(board, contextFor(ward), {
          baseline,
          memberId: flagged.id,
          positionId: propSlot1.id,
          approvedBy: APPROVER,
          approvedAt: APPROVED_AT,
        }),
      ).code,
    ).toBe('approval_not_required');
  });

  it('newly added list assignment with no matching baseline lineage still requires approval', () => {
    const flagged = member('m-flag', { name: 'Ada Flagged', needsApproval: true });
    const ward = wardOf(flagged);
    const bg = boardGroupId('bg-added-list');
    const cg = callingGroup('cg-added-list', { name: 'Lists', order: 0, parent: { kind: 'boardGroup', id: bg } });
    const baseListId = assignmentId('a-base-list');
    const newListId = assignmentId('a-new-list');
    const baseSlot = position('p-base-0', baseListId, { lineageId: lineageId('ln-base-0'), order: 0 });
    const newSlot = position('p-new-0', newListId, { lineageId: lineageId('ln-new-0'), order: 0 });
    const common = {
      version: 1,
      boardGroups: { [bg]: { id: bg, name: 'Lists Area', order: 0, visible: true, key: null } },
      callingGroups: { [cg.id]: cg },
      oversight: [],
      dugoutInclusions: [],
      approvals: [],
    };
    const baseline = valueOf(
      createBoard(
        {
          ...common,
          id: boardId('b-added-base'),
          kind: 'baseline',
          assignments: { [baseListId]: assignment(baseListId, { groupId: cg.id, title: 'Existing List', type: 'list' }) },
          positions: { [baseSlot.id]: baseSlot },
          placements: { [baseSlot.id]: flagged.id },
        },
        ward,
      ),
    );
    const board = valueOf(
      createBoard(
        {
          ...common,
          id: boardId('b-added-prop'),
          kind: 'proposal',
          assignments: {
            [baseListId]: assignment(baseListId, { groupId: cg.id, title: 'Existing List', type: 'list', order: 0 }),
            [newListId]: assignment(newListId, { groupId: cg.id, title: 'New List', type: 'list', order: 1 }),
          },
          positions: { [baseSlot.id]: baseSlot, [newSlot.id]: newSlot },
          placements: { [newSlot.id]: flagged.id },
        },
        ward,
      ),
    );
    const proposal = valueOf(
      createProposal(
        {
          id: proposalId('pr-added-list'),
          name: 'Added list',
          rationale: null,
          status: 'draft',
          accepted: null,
          baseline,
          board,
          tabOrder: 0,
          createdAt: '2026-01-04T12:00:00Z',
          updatedAt: '2026-01-04T12:00:00Z',
        },
        ward,
      ),
    );

    expect(
      diffBoards(baseline, board).callings.map((c) => ({ memberId: c.memberId, positionId: c.positionId })),
    ).toEqual([{ memberId: flagged.id, positionId: newSlot.id }]);
    expect(approvalRequirements(proposal, ward)).toEqual([
      { memberId: flagged.id, positionId: newSlot.id, approval: null },
    ]);
    expect(unapprovedPlacements(proposal, ward)).toEqual([
      { memberId: flagged.id, positionId: newSlot.id, approval: null },
    ]);
  });

  it('breaks sibling calling-group ties by intermediate group id with en localeCompare', () => {
    const flagged = member('m-flag', { name: 'Ada Flagged', needsApproval: true });
    const ward = wardOf(flagged);
    const bg = boardGroupId('bg-1');
    const cgA = callingGroup('cg-a', { name: 'A', order: 0, parent: { kind: 'boardGroup', id: bg } });
    const cgB = callingGroup('cg-B', { name: 'B', order: 0, parent: { kind: 'boardGroup', id: bg } });
    const aA = assignment('a-a', { groupId: cgA.id, order: 5, title: 'Late in cg-a' });
    const aB = assignment('a-b', { groupId: cgB.id, order: 0, title: 'Early in cg-B' });
    const pA = position('p-z', 'a-a', { lineageId: lineageId('ln-a') });
    const pB = position('p-a', 'a-b', { lineageId: lineageId('ln-b') });
    const structure = {
      version: 1,
      boardGroups: { [bg]: { id: bg, name: 'Org', order: 0, visible: true, key: null } },
      callingGroups: { [cgA.id]: cgA, [cgB.id]: cgB },
      assignments: { [aA.id]: aA, [aB.id]: aB },
      positions: { [pA.id]: pA, [pB.id]: pB },
      oversight: [],
      dugoutInclusions: [],
      approvals: [],
    };
    const baseline = valueOf(createBoard({ ...structure, id: boardId('b-base'), kind: 'baseline', placements: {} }, ward));
    const board = valueOf(
      createBoard({ ...structure, id: boardId('b-prop'), kind: 'proposal', placements: { [pA.id]: flagged.id, [pB.id]: flagged.id } }, ward),
    );
    const proposal = valueOf(
      createProposal(
        {
          id: proposalId('pr-tie'),
          name: 'Tie break',
          rationale: null,
          status: 'draft',
          accepted: null,
          baseline,
          board,
          tabOrder: 0,
          createdAt: '2026-01-04T12:00:00Z',
          updatedAt: '2026-01-04T12:00:00Z',
        },
        ward,
      ),
    );

    expect(approvalRequirements(proposal, ward).map((req) => req.positionId)).toEqual([pA.id, pB.id]);
  });
});

interface NestedCallings {
  readonly ward: Ward;
  readonly proposal: Proposal;
  readonly member: MemberId;
  /** Board group 0, calling-group chain [0, 0], high position order, late id. */
  readonly first: PositionId;
  /** Same parents as `first` through the first chain entry; leaf order pushes it after `first`. */
  readonly second: PositionId;
  /** Earlier leaf order than `second`, but a later parent, so it sorts after both. */
  readonly third: PositionId;
  /** Earliest chain under a later board group. */
  readonly fourth: PositionId;
}

function nestedCallings(): NestedCallings {
  const flagged = member('m-flag', { name: 'Ada Flagged', needsApproval: true });
  const ward = wardOf(flagged);
  const early = boardGroupId('bg-early');
  const late = boardGroupId('bg-late');
  const parentEarly = callingGroup('cg-parent-early', { name: 'Early parent', order: 0, parent: { kind: 'boardGroup', id: early } });
  const parentNext = callingGroup('cg-parent-next', { name: 'Next parent', order: 1, parent: { kind: 'boardGroup', id: early } });
  const parentLate = callingGroup('cg-parent-late', { name: 'Late parent', order: 0, parent: { kind: 'boardGroup', id: late } });
  const leafFirst = callingGroup('cg-leaf-first', {
    name: 'Leaf first',
    order: 0,
    parent: { kind: 'callingGroup', id: parentEarly.id },
  });
  const leafSecond = callingGroup('cg-leaf-second', {
    name: 'Leaf second',
    order: 1,
    parent: { kind: 'callingGroup', id: parentEarly.id },
  });
  const leafThird = callingGroup('cg-leaf-third', {
    name: 'Leaf third',
    order: 0,
    parent: { kind: 'callingGroup', id: parentNext.id },
  });
  const leafFourth = callingGroup('cg-leaf-fourth', {
    name: 'Leaf fourth',
    order: 0,
    parent: { kind: 'callingGroup', id: parentLate.id },
  });
  const groups: readonly CallingGroup[] = [parentEarly, parentNext, parentLate, leafFirst, leafSecond, leafThird, leafFourth];
  const slots = [
    positioned('p-m', 'a-m', leafFirst.id, 'ln-m', 5),
    positioned('p-b', 'a-b', leafSecond.id, 'ln-b', 0),
    positioned('p-a', 'a-a', leafThird.id, 'ln-a', 0),
    positioned('p-0', 'a-0', leafFourth.id, 'ln-0', 0),
  ] as const;
  const structure = {
    version: 3,
    boardGroups: {
      [early]: { id: early, name: 'Early', order: 0, visible: true, key: null },
      [late]: { id: late, name: 'Late', order: 1, visible: true, key: null },
    },
    callingGroups: Object.fromEntries(groups.map((group) => [group.id, group])),
    assignments: Object.fromEntries(slots.map((slot) => [slot.assignment.id, slot.assignment])),
    positions: Object.fromEntries(slots.map((slot) => [slot.position.id, slot.position])),
    oversight: [],
    dugoutInclusions: [],
    approvals: [],
  };
  const baseline = valueOf(
    createBoard({ ...structure, id: boardId('b-nested-baseline'), kind: 'baseline', placements: {} }, ward),
  );
  const board = valueOf(
    createBoard(
      {
        ...structure,
        id: boardId('b-nested-board'),
        kind: 'proposal',
        placements: {
          [slots[0].position.id]: flagged.id,
          [slots[1].position.id]: flagged.id,
          [slots[2].position.id]: flagged.id,
          [slots[3].position.id]: flagged.id,
        },
      },
      ward,
    ),
  );
  const proposal = valueOf(
    createProposal(
      {
        id: proposalId('pr-nested'),
        name: 'Nested callings',
        rationale: null,
        status: 'draft',
        accepted: null,
        baseline,
        board,
        tabOrder: 0,
        createdAt: '2026-01-04T12:00:00Z',
        updatedAt: '2026-01-04T12:00:00Z',
      },
      ward,
    ),
  );
  return {
    ward,
    proposal,
    member: flagged.id,
    first: slots[0].position.id,
    second: slots[1].position.id,
    third: slots[2].position.id,
    fourth: slots[3].position.id,
  };
}

function positioned(id: string, assignmentKey: string, groupId: CallingGroup['id'], lineage: string, order: number) {
  return {
    assignment: assignment(assignmentKey, { groupId, title: assignmentKey, order: 0 }),
    position: position(id, assignmentKey, { lineageId: lineageId(lineage), order }),
  };
}
