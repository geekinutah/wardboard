import { useEffect, useState, type ReactElement } from 'react';
import type { Board, Proposal, Ward } from '@wardboard/core';
import { Summary } from '../features/summary/Summary.tsx';
import type { ProposalView } from '../sync/protocol.ts';
import { useSync, useSyncClient } from '../sync/react.tsx';

export interface SummaryModeProps {
  readonly proposal: ProposalView;
  readonly baseline: Board | null;
  readonly board: Board | null;
  readonly ward: Ward | null;
  readonly current: Board | null;
  readonly importedAt: string | null;
  readonly onExit: () => void;
}

export function SummaryMode({
  proposal: view,
  baseline,
  board,
  ward,
  current,
  importedAt,
  onExit,
}: SummaryModeProps): ReactElement {
  const client = useSyncClient();
  const { status } = useSync();
  const [detail, setDetail] = useState<{ readonly id: string; readonly createdAt: string } | null>(null);

  useEffect(() => {
    if (status !== 'live') return;
    let cancelled = false;
    void client.getProposal(view.id).then((result) => {
      if (cancelled || !result.ok || result.proposal.id !== view.id) return;
      setDetail({ id: view.id, createdAt: result.proposal.createdAt });
    });
    return () => {
      cancelled = true;
    };
  }, [client, view.id, status]);

  if (current === null || baseline === null || board === null || ward === null) {
    return (
      <div className="shell-body">
        <p className="shell-loading">Loading summary…</p>
      </div>
    );
  }

  const createdAt = detail !== null && detail.id === view.id ? detail.createdAt : '';

  const proposal: Proposal = {
    id: view.id,
    name: view.name,
    status: view.status,
    rationale: view.rationale,
    accepted: null,
    tabOrder: 0,
    createdAt,
    updatedAt: '',
    baseline,
    board,
  };

  return (
    <Summary
      proposal={proposal}
      current={current}
      ward={ward}
      importedAt={importedAt}
      onExit={onExit}
    />
  );
}
