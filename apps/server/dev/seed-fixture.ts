import {
  addToList,
  createProposal,
  releaseCalling,
  sequentialIds,
  type Board,
  type MemberId,
  type OperationResult,
  type PositionId,
  type Ward,
} from '@wardboard/core';
import { buildFixtureProposal, buildFixtureWard } from '@wardboard/core/fixtures';
import type { Store } from '../src/store/index.ts';

function requireMemberId(ward: Ward, name: string): MemberId {
  const found = Object.values(ward.members).find((member) => member.name === name);
  if (found === undefined) {
    throw new Error(`seedFixture: missing fixture member ${name}`);
  }
  return found.id;
}

function applyStep(stepName: string, result: OperationResult): Board {
  if (!result.ok) {
    throw new Error(`seedFixture ${stepName} failed: ${result.error.code}: ${result.error.message}`);
  }
  return result.board;
}

export function seedFixture(store: Store): void {
  const { ward, current } = buildFixtureWard();
  const initialized = store.initialize({ ward, current, importVersion: 'fixture' });
  if (!initialized.ok) {
    throw new Error(
      `seedFixture failed to initialize: ${initialized.error.code}: ${initialized.error.message}`,
    );
  }
  const baseProposal = buildFixtureProposal(current, ward);
  const ctx = { ward, ids: sequentialIds('seed') };

  // 1. Place dugout member Jay Storybook (F) into a vacant Primary Teacher list seat (genderRule: any).
  const primaryTeacher = Object.values(baseProposal.board.assignments).find(
    (assignment) => assignment.title === 'Primary Teacher' && assignment.type === 'list',
  );
  if (primaryTeacher === undefined) {
    throw new Error('seedFixture: missing Primary Teacher assignment');
  }
  const jayId = requireMemberId(ward, 'Jay Storybook');
  let workingBoard = applyStep(
    'place Jay Storybook in Primary Teacher',
    addToList(baseProposal.board, ctx, { memberId: jayId, from: null, assignmentId: primaryTeacher.id }),
  );

  // 2. Release Ezra Imaginary (M) from Gospel Doctrine Teacher (genderRule: any) in Sunday School.
  const ezraId = requireMemberId(ward, 'Ezra Imaginary');
  const ezraPlacement = Object.entries(workingBoard.placements).find(([, holder]) => holder === ezraId);
  if (ezraPlacement === undefined) {
    throw new Error('seedFixture: Ezra Imaginary is not placed');
  }
  workingBoard = applyStep(
    'release Ezra Imaginary from Gospel Doctrine Teacher',
    releaseCalling(workingBoard, ctx, { memberId: ezraId, positionId: ezraPlacement[0] as PositionId }),
  );

  const proposalResult = createProposal({ ...baseProposal, board: workingBoard }, ward);
  if (!proposalResult.ok) {
    throw new Error(`seedFixture failed to build proposal: ${JSON.stringify(proposalResult.errors)}`);
  }

  const inserted = store.insertProposal(proposalResult.value);
  if (!inserted.ok) {
    throw new Error(
      `seedFixture failed to insert the proposal: ${inserted.error.code}: ${inserted.error.message}`,
    );
  }
}
