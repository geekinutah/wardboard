import type { Board } from '@wardboard/core';
import type { OpKind } from '@wardboard/server';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import type { ReactElement, ReactNode } from 'react';
import {
  SyncClient,
  type ConnectionStatus,
  type OpOutcome,
  type SyncNotice,
  type SyncState,
  type WebSocketLike,
} from './client.ts';
import type { Me, Settings } from './protocol.ts';

const SyncContext = createContext<SyncClient | null>(null);

type LiveTracker = {
  lastStatus: ConnectionStatus;
  liveEpoch: number;
  meRequestedEpoch: number;
  settingsRequestedEpoch: number;
  listeners: Set<() => void>;
  unsubscribeClient: (() => void) | null;
};

const liveTrackers = new WeakMap<SyncClient, LiveTracker>();

function syncLiveStatus(tracker: LiveTracker, status: ConnectionStatus): boolean {
  if (status === tracker.lastStatus) return false;
  const enteredLive = status === 'live' && tracker.lastStatus !== 'live';
  tracker.lastStatus = status;
  if (enteredLive) {
    tracker.liveEpoch += 1;
    return true;
  }
  return false;
}

function getLiveTracker(client: SyncClient): LiveTracker {
  let tracker = liveTrackers.get(client);
  if (tracker === undefined) {
    const status = client.getState().status;
    tracker = {
      lastStatus: status,
      liveEpoch: status === 'live' ? 1 : 0,
      meRequestedEpoch: 0,
      settingsRequestedEpoch: 0,
      listeners: new Set(),
      unsubscribeClient: null,
    };
    liveTrackers.set(client, tracker);
  }
  return tracker;
}

function useLiveEpoch(client: SyncClient): number {
  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      const tracker = getLiveTracker(client);
      tracker.listeners.add(onStoreChange);
      if (tracker.unsubscribeClient === null) {
        tracker.unsubscribeClient = client.subscribe((state) => {
          if (syncLiveStatus(tracker, state.status)) {
            for (const listener of [...tracker.listeners]) listener();
          }
        });
      }
      if (syncLiveStatus(tracker, client.getState().status)) {
        onStoreChange();
      }
      return () => {
        tracker.listeners.delete(onStoreChange);
        if (tracker.listeners.size === 0 && tracker.unsubscribeClient !== null) {
          tracker.unsubscribeClient();
          tracker.unsubscribeClient = null;
        }
      };
    },
    [client],
  );
  const getSnapshot = useCallback(() => {
    const tracker = getLiveTracker(client);
    syncLiveStatus(tracker, client.getState().status);
    return tracker.liveEpoch;
  }, [client]);
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

const STATUS_TEXT: Readonly<Record<ConnectionStatus, string>> = {
  live: 'Live',
  connecting: 'Connecting…',
  offline: 'Offline — reconnecting',
  forbidden: 'No access',
};

const OFFLINE_TEXT = "Offline. Changes can't be saved until the connection returns.";

function browserSocket(url: string): WebSocketLike {
  const socket = new WebSocket(url);
  let onopen: WebSocketLike['onopen'] = null;
  let onmessage: WebSocketLike['onmessage'] = null;
  let onclose: WebSocketLike['onclose'] = null;
  let onerror: WebSocketLike['onerror'] = null;
  return {
    get readyState() {
      return socket.readyState;
    },
    send(data) {
      socket.send(data);
    },
    close(code, reason) {
      if (code === undefined) socket.close();
      else socket.close(code, reason);
    },
    get onopen() {
      return onopen;
    },
    set onopen(fn) {
      onopen = fn;
      socket.onopen = fn === null ? null : () => {
        fn({});
      };
    },
    get onmessage() {
      return onmessage;
    },
    set onmessage(fn) {
      onmessage = fn;
      socket.onmessage = fn === null ? null : (event) => {
        fn({ data: event.data });
      };
    },
    get onclose() {
      return onclose;
    },
    set onclose(fn) {
      onclose = fn;
      socket.onclose = fn === null ? null : (event) => {
        fn({ code: event.code });
      };
    },
    get onerror() {
      return onerror;
    },
    set onerror(fn) {
      onerror = fn;
      socket.onerror = fn === null ? null : () => {
        fn({});
      };
    },
  };
}

function browserClient(): SyncClient {
  const protocol = location.protocol === 'https:' ? 'wss' : 'ws';
  return new SyncClient({
    url: `${protocol}://${location.host}/api/ws`,
    createSocket: browserSocket,
    timers: {
      setTimeout(fn, ms) {
        return setTimeout(fn, ms);
      },
      clearTimeout(handle) {
        if (typeof handle === 'number') {
          clearTimeout(handle);
          return;
        }
        if (typeof handle === 'object' && handle !== null) {
          clearTimeout(handle as ReturnType<typeof setTimeout>);
        }
      },
    },
    requestIds: () => crypto.randomUUID(),
  });
}

export function SyncProvider({
  client,
  children,
}: {
  client?: SyncClient;
  children: ReactNode;
}): ReactElement {
  const [owned] = useState<SyncClient | null>(() => (client === undefined ? browserClient() : null));
  const active = client ?? owned;
  if (active === null) throw new Error('SyncProvider has no client');
  useLiveEpoch(active);
  useEffect(() => {
    if (client !== undefined) return;
    active.start();
    return () => {
      active.stop();
    };
  }, [active, client]);
  return <SyncContext.Provider value={active}>{children}</SyncContext.Provider>;
}

export function useSyncSelector<T>(selector: (state: SyncState) => T): T {
  const client = useContext(SyncContext);
  if (client === null) throw new Error('useSyncSelector must be used within SyncProvider');
  const selectorRef = useRef(selector);
  selectorRef.current = selector;
  const subscribe = useCallback(
    (onStoreChange: () => void) =>
      client.subscribe(() => {
        onStoreChange();
      }),
    [client],
  );
  const getSnapshot = useCallback(() => selectorRef.current(client.getState()), [client]);
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export function useSync(): SyncState & {
  open: (boardId: string) => void;
  send: (kind: OpKind, request: object) => Promise<OpOutcome>;
  dismissNotice: () => void;
  fetchBoard: (boardId: string) => Promise<Board | null>;
} {
  const client = useContext(SyncContext);
  if (client === null) throw new Error('useSync must be used within SyncProvider');
  const state = useSyncSelector((current) => current);
  return {
    ...state,
    open: client.open,
    send: client.send,
    dismissNotice: client.dismissNotice,
    fetchBoard: client.fetchBoard,
  };
}

export function useSyncClient(): SyncClient {
  const client = useContext(SyncContext);
  if (client === null) throw new Error('useSyncClient must be used within SyncProvider');
  return client;
}

export function ConnectionIndicator(): ReactElement {
  const status = useSyncSelector((state) => state.status);
  return (
    <p className="shell-connection" role="status" data-state={status}>
      <span className={`shell-connection-dot shell-connection-dot-${status}`} aria-hidden="true" />
      {STATUS_TEXT[status]}
    </p>
  );
}

function noticeText(notice: SyncNotice): string {
  if (notice.kind === 'stale') {
    return 'Someone else changed this board first. Your change was not applied; the board has been refreshed.';
  }
  if (notice.kind === 'resynced') return 'Reconnected. The board has been refreshed.';
  return `Your change was not applied: ${notice.message}`;
}

export const RESYNCED_NOTICE_MS = 5000;

export function SyncBanner(): ReactElement | null {
  const client = useSyncClient();
  const status = useSyncSelector((state) => state.status);
  const notice = useSyncSelector((state) => state.notice);
  const dismissNotice = client.dismissNotice;
  useEffect(() => {
    if (notice === null || notice.kind !== 'resynced') return;
    const handle = setTimeout(dismissNotice, RESYNCED_NOTICE_MS);
    return () => {
      clearTimeout(handle);
    };
  }, [notice, dismissNotice]);
  if (status !== 'offline' && notice === null) return null;
  return (
    <div className="shell-sync-banner" role="alert">
      {status === 'offline' ? <p className="shell-sync-offline">{OFFLINE_TEXT}</p> : null}
      {notice !== null ? (
        <div className="shell-sync-notice">
          <p>{noticeText(notice)}</p>
          <button
            type="button"
            className="shell-sync-dismiss"
            style={{ minWidth: 44, minHeight: 44 }}
            onClick={dismissNotice}
          >
            Dismiss
          </button>
        </div>
      ) : null}
    </div>
  );
}

export function useMe(): Me | null {
  const client = useSyncClient();
  const me = useSyncSelector((state) => state.me);
  const liveEpoch = useLiveEpoch(client);
  useEffect(() => {
    if (liveEpoch === 0) return;
    const tracker = getLiveTracker(client);
    if (tracker.meRequestedEpoch >= liveEpoch) return;
    tracker.meRequestedEpoch = liveEpoch;
    void client.whoami();
  }, [client, liveEpoch]);
  return me;
}

export function useBaseline(): Board | null {
  const client = useSyncClient();
  const baselineId = useSyncSelector((state) => (state.proposal === null ? null : state.proposal.baselineBoardId));
  const status = useSyncSelector((state) => state.status);
  const [loaded, setLoaded] = useState<{ id: string; board: Board } | null>(null);

  useEffect(() => {
    if (baselineId === null || status !== 'live') return;
    let cancelled = false;
    void client.fetchBoard(baselineId).then((board) => {
      // A null result means the socket dropped mid-read. Leave the baseline
      // unloaded so the next live connection with this same id fetches again.
      if (cancelled || board === null) return;
      setLoaded({ id: baselineId, board });
    });
    return () => {
      cancelled = true;
    };
  }, [client, baselineId, status]);

  if (baselineId === null || loaded === null || loaded.id !== baselineId) return null;
  return loaded.board;
}

export function useSettings(): Settings | null {
  const client = useSyncClient();
  const settings = useSyncSelector((state) => state.settings);
  const liveEpoch = useLiveEpoch(client);
  useEffect(() => {
    if (liveEpoch === 0) return;
    const tracker = getLiveTracker(client);
    if (tracker.settingsRequestedEpoch >= liveEpoch) return;
    tracker.settingsRequestedEpoch = liveEpoch;
    void client.loadSettings();
  }, [client, liveEpoch]);
  return settings;
}

export function useAccess(): SyncState['access'] {
  const client = useContext(SyncContext);
  if (client === null) throw new Error('useAccess must be used within SyncProvider');
  return useSyncSelector((state) => state.access);
}
