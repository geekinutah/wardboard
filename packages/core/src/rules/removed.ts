import { deepFreeze } from '../model/freeze.ts';
import type { MemberId, PositionId } from '../model/ids.ts';
import type { Board, Proposal, Ward } from '../model/types.ts';
import { compareIdsEn, orderedSlots } from '../util/structural-order.ts';

export interface RemovedState {
  readonly members: readonly { readonly memberId: MemberId; readonly positionIds: readonly PositionId[] }[];
  readonly positions: readonly PositionId[];
}

export type EligibilityReason =
  | { readonly kind: 'removed_member'; readonly memberId: MemberId; readonly positionIds: readonly PositionId[] }
  | { readonly kind: 'removed_position'; readonly positionId: PositionId };

/**
 * Derive flags only: proposal-only lineages remain valid, and vacancies still count.
 * Accepted proposals are frozen and report no removed state until returned to Draft (SPEC §3).
 */
export function removedState(proposal: Proposal, current: Board, ward: Ward): RemovedState {
  if (current.kind !== 'current') throw new TypeError('current must be a current board');
  if (proposal.status === 'accepted') return deepFreeze({ members: [], positions: [] });
  const baselineLineages = new Set(Object.values(proposal.baseline.positions).map((slot) => slot.lineageId));
  const currentLineages = new Set(Object.values(current.positions).map((slot) => slot.lineageId));
  const slots = orderedSlots(proposal.board);
  const members = new Map<MemberId, PositionId[]>();
  const positions: PositionId[] = [];
  for (const { position: slot } of slots) {
    if (baselineLineages.has(slot.lineageId) && !currentLineages.has(slot.lineageId)) positions.push(slot.id);
    const memberId = Object.hasOwn(proposal.board.placements, slot.id) ? proposal.board.placements[slot.id] : undefined;
    const member = memberId === undefined ? undefined : ward.members[memberId];
    if (member !== undefined && member.removedDate !== null) {
      const held = members.get(member.id) ?? [];
      held.push(slot.id);
      members.set(member.id, held);
    }
  }
  const entries = [...members].map(([memberId, positionIds]) => ({ memberId, positionIds }));
  entries.sort((a, b) => {
    const left = ward.members[a.memberId];
    const right = ward.members[b.memberId];
    if (left === undefined || right === undefined) throw new Error('removed member is missing');
    return left.name.localeCompare(right.name, 'en', { sensitivity: 'base' }) || compareIdsEn(a.memberId, b.memberId);
  });
  return deepFreeze({ members: entries, positions });
}

/** Removal-only eligibility; other acceptance rules are handled separately. */
export function acceptanceEligibility(proposal: Proposal, current: Board, ward: Ward): {
  readonly eligible: boolean;
  readonly reasons: readonly EligibilityReason[];
} {
  const state = removedState(proposal, current, ward);
  const reasons: EligibilityReason[] = [
    ...state.members.map((member) => ({ kind: 'removed_member' as const, ...member })),
    ...state.positions.map((positionId) => ({ kind: 'removed_position' as const, positionId })),
  ];
  return deepFreeze({ eligible: reasons.length === 0, reasons });
}
