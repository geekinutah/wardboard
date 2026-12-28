import { useCallback, useEffect, useRef, type ReactElement } from 'react';
import { Button } from '../design/Button.tsx';
import { CurrentReadOnlyBar } from '../features/proposals/CurrentReadOnlyBar.tsx';
import {
  StartProposalDialog,
  type CreateProposalRequest,
  type CreateProposalResult,
  type StartProposalChoice,
  type StartProposalSource,
} from '../features/proposals/StartProposalDialog.tsx';
import { REPLY_MS, type SyncClient, type SyncState } from '../sync/client.ts';
import { useSync, useSyncClient } from '../sync/react.tsx';

export type StartProposalProps = {
  readonly isOpen: boolean;
  readonly onOpen: () => void;
  readonly onClose: () => void;
  /** Whether to show the Current read-only banner when on Current. Defaults to true. */
  readonly showCurrentBar?: boolean;
  /** Optional override for the dialog's initially selected source (e.g. duplicating a proposal). */
  readonly initialSource?: StartProposalSource;
};

export function StartProposalTabButton({ onClick }: { onClick: () => void }): ReactElement {
  return (
    <Button type="button" variant="primary" onClick={onClick} style={{ minWidth: 44, minHeight: 44, flex: 'none' }}>
      + Start proposal
    </Button>
  );
}

function listed(boards: SyncState['boards'], boardId: string): boolean {
  return boards?.proposals.some((item) => item.boardId === boardId) ?? false;
}

type WaitResult = 'listed' | 'offline' | 'timeout' | 'aborted';

/**
 * Resolves once `boards` lists `boardId`, or settles early if the socket leaves
 * `live`, the component unmounts (`signal`), or `REPLY_MS` elapses.
 */
function waitForBoard(client: SyncClient, boardId: string, signal: AbortSignal): Promise<WaitResult> {
  if (signal.aborted) return Promise.resolve('aborted');
  const current = client.getState();
  if (listed(current.boards, boardId)) return Promise.resolve('listed');
  if (current.status !== 'live') return Promise.resolve('offline');

  return new Promise((resolve) => {
    let settled = false;
    let stop: (() => void) | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const finish = (outcome: WaitResult): void => {
      if (settled) return;
      settled = true;
      stop?.();
      if (timer !== null) clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      resolve(outcome);
    };

    const onAbort = (): void => {
      finish('aborted');
    };

    signal.addEventListener('abort', onAbort, { once: true });
    timer = setTimeout(() => {
      finish('timeout');
    }, REPLY_MS);

    stop = client.subscribe((state) => {
      if (listed(state.boards, boardId)) {
        finish('listed');
        return;
      }
      if (state.status !== 'live') {
        finish('offline');
      }
    });

    const latest = client.getState();
    if (listed(latest.boards, boardId)) finish('listed');
    else if (latest.status !== 'live') finish('offline');
  });
}

export function StartProposal({
  isOpen,
  onOpen,
  onClose,
  showCurrentBar = true,
  initialSource: initialSourceOverride,
}: StartProposalProps): ReactElement | null {
  const client = useSyncClient();
  const { boards, subscribedBoardId, open } = useSync();
  const waitsRef = useRef<Set<AbortController>>(new Set());

  useEffect(() => {
    const waits = waitsRef.current;
    return () => {
      for (const controller of waits) controller.abort();
      waits.clear();
    };
  }, []);

  const current = boards?.current ?? null;
  const onCurrent = current !== null && subscribedBoardId === current.boardId;
  const importedAt = current?.importedAt ?? '';
  const proposals: readonly StartProposalChoice[] =
    boards?.proposals.map((item) => ({
      id: item.id,
      name: item.name,
      status: item.status,
      tabOrder: item.tabOrder,
    })) ?? [];
  const activeProposal = boards?.proposals.find((item) => item.boardId === subscribedBoardId);
  const defaultInitialSource: StartProposalSource =
    activeProposal === undefined ? { kind: 'current' } : { kind: 'proposal', proposalId: activeProposal.id };
  const initialSource = initialSourceOverride ?? defaultInitialSource;

  const onCreate = useCallback(
    async (request: CreateProposalRequest): Promise<CreateProposalResult> => {
      const result = await client.createProposal(request);
      if (!result.ok) return { ok: false, message: result.message };
      // StartProposalDialog calls onClose as soon as this resolves ok. Wait until
      // the new board is listed — proposalCreated can arrive before that push —
      // and subscribe before resolving, so this client switches only then.
      const controller = new AbortController();
      waitsRef.current.add(controller);
      let waited: WaitResult;
      try {
        waited = await waitForBoard(client, result.boardId, controller.signal);
      } finally {
        waitsRef.current.delete(controller);
      }
      if (waited === 'aborted') return { ok: false, message: 'cancelled' };
      if (waited === 'offline') return { ok: false, message: 'connection lost before the new proposal appeared' };
      if (waited === 'timeout') return { ok: false, message: 'timed out waiting for the new proposal to appear' };
      open(result.boardId);
      return { ok: true };
    },
    [client, open],
  );

  const showBar = onCurrent && showCurrentBar;
  if (!showBar && !isOpen) return null;

  return (
    <>
      {showBar ? <CurrentReadOnlyBar importedAt={importedAt} onStartProposal={onOpen} /> : null}
      {isOpen ? (
        <div style={{ position: 'fixed', inset: 0, zIndex: 80 }}>
          <StartProposalDialog
            importedAt={importedAt}
            proposals={proposals}
            initialSource={initialSource}
            onCreate={onCreate}
            onClose={onClose}
          />
        </div>
      ) : null}
    </>
  );
}
