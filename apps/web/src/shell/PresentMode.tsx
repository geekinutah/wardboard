import { useEffect, useState, type ReactElement } from 'react';
import type { Board, Ward } from '@wardboard/core';
import { Presentation, type PresentationStatus } from '../features/presentation/Presentation.tsx';
import { useSync, useSyncClient } from '../sync/react.tsx';

export interface PresentModeProps {
  board: Board;
  ward: Ward;
  baseline: Board | null;
  title: string;
  status: PresentationStatus;
  baselineCapturedAt: string | null;
  showNeedsApproval: boolean;
  onExit: () => void;
}

/**
 * Fullscreen around the presentation. The page requests fullscreen only if the
 * browser allows it; if the request fails (no user gesture, user refusal, or
 * an unsupported browser) the presentation keeps going windowed.
 */
function enterFullscreen(): void {
  const root = document.documentElement;
  if (typeof root.requestFullscreen !== 'function') return;
  void root.requestFullscreen().catch(() => {
    // Refused or unsupported. Continue windowed.
  });
}

function exitFullscreen(): void {
  const root = document.documentElement;
  if (document.fullscreenElement !== root) return;
  if (typeof document.exitFullscreen !== 'function') return;
  void document.exitFullscreen().catch(() => undefined);
}

export function PresentMode({
  board,
  ward,
  baseline,
  title,
  status,
  baselineCapturedAt,
  showNeedsApproval,
  onExit,
}: PresentModeProps): ReactElement {
  const client = useSyncClient();
  const { boards, proposal, status: syncStatus } = useSync();
  const [proposalCreatedAt, setProposalCreatedAt] = useState<{
    readonly id: string;
    readonly createdAt: string;
  } | null>(null);

  useEffect(() => {
    enterFullscreen();
    return () => {
      exitFullscreen();
    };
  }, []);

  const proposalId = status === 'current' ? null : (proposal?.id ?? null);
  const directBaselineDate = baselineCapturedAt ?? baseline?.capturedAt ?? null;

  useEffect(() => {
    if (proposalId === null || directBaselineDate !== null || syncStatus !== 'live') return;
    let cancelled = false;
    void client.getProposal(proposalId).then((result) => {
      if (cancelled || !result.ok || result.proposal.id !== proposalId) return;
      setProposalCreatedAt({ id: proposalId, createdAt: result.proposal.createdAt });
    });
    return () => {
      cancelled = true;
    };
  }, [client, proposalId, directBaselineDate, syncStatus]);

  const effectiveCapturedAt =
    status === 'current'
      ? (baselineCapturedAt ?? board.capturedAt ?? boards?.current?.importedAt ?? null)
      : (directBaselineDate ??
        (proposalCreatedAt !== null && proposalCreatedAt.id === proposalId ? proposalCreatedAt.createdAt : null));

  return (
    <div
      className="wb-present-surface"
      style={{
        display: 'flex',
        flexDirection: 'column',
        width: '100%',
        minHeight: '100vh',
        background: 'var(--wb-tv-ground, #10171e)',
      }}
    >
      <Presentation
        board={board}
        ward={ward}
        baseline={baseline}
        title={title}
        status={status}
        baselineCapturedAt={effectiveCapturedAt}
        showNeedsApproval={showNeedsApproval}
        onExit={onExit}
      />
    </div>
  );
}
