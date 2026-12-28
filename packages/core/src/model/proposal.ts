import { validateBoard } from './board.ts';
import { deepFreeze } from './freeze.ts';
import type { Result } from './result.ts';
import {
  BOARD_KINDS,
  PROPOSAL_STATUSES,
  type Board,
  type BoardKind,
  type Proposal,
  type ProposalAcceptance,
  type ProposalInput,
  type ProposalReopen,
  type Ward,
} from './types.ts';
import {
  ErrorCollector,
  isIsoTimestamp,
  isNonEmptyString,
  isNonNegativeInteger,
  isObject,
  isOneOf,
  trimmed,
} from './validate.ts';

function validateNestedBoard(
  input: Board,
  expectedKind: BoardKind,
  field: 'baseline' | 'board',
  ward: Ward,
  errors: ErrorCollector,
): Board {
  const value: unknown = input;
  if (!isObject(value)) {
    errors.add('invalid_field', field, `${field} must be a board`);
    return input;
  }
  const nested = new ErrorCollector(`${field}.`);
  const board = validateBoard(input, ward, nested);
  // A kind that is not a valid BoardKind at all is already reported as invalid_field.
  if (isOneOf(BOARD_KINDS, board.kind) && board.kind !== expectedKind) {
    nested.add('board_kind', 'kind', `${field} must have kind ${expectedKind}`);
  }
  for (const error of nested.errors) {
    errors.errors.push(error);
  }
  return board;
}

function copyAcceptance(input: ProposalInput['accepted']): ProposalAcceptance | null {
  const value: unknown = input;
  if (!isObject(value) || input === null) {
    return input;
  }
  return {
    by: input.by,
    at: input.at,
    summary: input.summary,
  };
}

function copyReopen(input: ProposalInput['reopened']): ProposalReopen | null | undefined {
  if (input === undefined || input === null) {
    return input;
  }
  const value: unknown = input;
  if (!isObject(value)) {
    return input;
  }
  return {
    by: input.by,
    at: input.at,
  };
}

function validateAcceptance(proposal: Proposal, errors: ErrorCollector): void {
  const accepted: unknown = proposal.accepted;
  if (proposal.status === 'accepted') {
    if (!isObject(accepted) || proposal.accepted === null) {
      errors.add('invalid_field', 'accepted', 'an accepted proposal must record who accepted it, when, and its summary');
      return;
    }
    if (!isNonEmptyString(proposal.accepted.by)) {
      errors.add('invalid_field', 'accepted.by', 'accepted.by must be a non-empty user id');
    }
    if (!isIsoTimestamp(proposal.accepted.at)) {
      errors.add('invalid_field', 'accepted.at', 'accepted.at must be an ISO timestamp');
    }
    const summary: unknown = proposal.accepted.summary;
    if (typeof summary !== 'string') {
      errors.add('invalid_field', 'accepted.summary', 'accepted.summary must be a string');
    }
  } else if (accepted !== null) {
    errors.add('invalid_field', 'accepted', 'a draft proposal must not have acceptance details');
  }
}

function validateReopen(proposal: Proposal, errors: ErrorCollector): void {
  if (proposal.reopened === undefined || proposal.reopened === null) {
    return;
  }
  const reopened: unknown = proposal.reopened;
  if (!isObject(reopened)) {
    errors.add('invalid_field', 'reopened', 'reopened must be null or an object with by and at');
    return;
  }
  if (!isNonEmptyString(proposal.reopened.by)) {
    errors.add('invalid_field', 'reopened.by', 'reopened.by must be a non-empty user id');
  }
  if (!isIsoTimestamp(proposal.reopened.at)) {
    errors.add('invalid_field', 'reopened.at', 'reopened.at must be an ISO timestamp');
  }
}

/**
 * Validates a proposal (its own fields, acceptance invariant, and both boards)
 * and returns a deeply frozen, normalized copy. Board errors are prefixed
 * `baseline.` / `board.`. Collects every error rather than stopping at the first.
 */
export function createProposal(input: ProposalInput, ward: Ward): Result<Proposal> {
  const errors = new ErrorCollector();

  if (!isNonEmptyString(input.id)) {
    errors.add('invalid_field', 'id', 'proposal id must be a non-empty string');
  }
  const name = trimmed(input.name);
  if (!isNonEmptyString(name)) {
    errors.add('invalid_field', 'name', 'proposal name must not be empty');
  }
  const rationale: unknown = input.rationale;
  if (rationale !== null && typeof rationale !== 'string') {
    errors.add('invalid_field', 'rationale', 'rationale must be null or a string');
  }
  if (!isOneOf(PROPOSAL_STATUSES, input.status)) {
    errors.add('invalid_field', 'status', `status must be one of ${PROPOSAL_STATUSES.join(', ')}`);
  }
  if (!isNonNegativeInteger(input.tabOrder)) {
    errors.add('invalid_field', 'tabOrder', 'tabOrder must be a non-negative integer');
  }
  if (!isIsoTimestamp(input.createdAt)) {
    errors.add('invalid_field', 'createdAt', 'createdAt must be an ISO timestamp');
  }
  if (!isIsoTimestamp(input.updatedAt)) {
    errors.add('invalid_field', 'updatedAt', 'updatedAt must be an ISO timestamp');
  }

  const baseline = validateNestedBoard(input.baseline, 'baseline', 'baseline', ward, errors);
  const board = validateNestedBoard(input.board, 'proposal', 'board', ward, errors);
  if (
    isObject(input.baseline) &&
    isObject(input.board) &&
    isNonEmptyString(baseline.id) &&
    baseline.id === board.id
  ) {
    errors.add('invalid_field', 'board.id', 'proposal board id must differ from baseline board id');
  }

  const reopened = copyReopen(input.reopened);
  const proposal: Proposal = {
    id: input.id,
    name,
    rationale: input.rationale,
    status: input.status,
    accepted: copyAcceptance(input.accepted),
    ...(reopened !== undefined ? { reopened } : {}),
    baseline,
    board,
    tabOrder: input.tabOrder,
    createdAt: input.createdAt,
    updatedAt: input.updatedAt,
  };
  validateAcceptance(proposal, errors);
  validateReopen(proposal, errors);

  if (errors.errors.length > 0) {
    return { ok: false, errors: errors.errors };
  }
  return { ok: true, value: deepFreeze(proposal) };
}
