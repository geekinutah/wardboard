import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildFixtureProposal, buildFixtureWard } from '@wardboard/core/fixtures';
import { App } from './App.tsx';
import { Root } from './main.tsx';
import type { HealthClient, HealthResponse } from './health.ts';

function jsonResponse(status: number, body: unknown): HealthResponse {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(body),
  };
}

function clientReturning(response: HealthResponse): HealthClient {
  return () => Promise.resolve(response);
}

describe('App shell', () => {
  it('shows the brand in a header landmark', async () => {
    render(<App healthClient={() => new Promise<HealthResponse>(() => undefined)} />);

    const banner = await screen.findByRole('banner');
    expect(within(banner).getByText('WardBoard')).toBeInTheDocument();
    expect(screen.getByRole('main')).toBeInTheDocument();
  });

  it('shows Checking server while health is pending', async () => {
    render(<App healthClient={() => new Promise<HealthResponse>(() => undefined)} />);

    const main = await screen.findByRole('main');
    expect(within(main).getByText('Checking server…')).toBeInTheDocument();
    expect(screen.queryByText('Server: ok')).not.toBeInTheDocument();
    expect(screen.queryByText('Server unreachable')).not.toBeInTheDocument();
  });

  it('shows Server: ok when health is ok', async () => {
    render(<App healthClient={clientReturning(jsonResponse(200, { status: 'ok' }))} />);

    expect(await screen.findByText('Server: ok')).toBeInTheDocument();
    expect(screen.queryByText('Checking server…')).not.toBeInTheDocument();
  });

  it('shows Server unreachable on network error', async () => {
    const client: HealthClient = () => Promise.reject(new TypeError('Failed to fetch'));
    render(<App healthClient={client} />);

    expect(await screen.findByText('Server unreachable')).toBeInTheDocument();
    expect(screen.queryByText('Checking server…')).not.toBeInTheDocument();
  });

  it('shows Server unreachable on a non-ok response or unexpected body', async () => {
    const cases: { name: string; response: HealthResponse }[] = [
      { name: '500 with ok body', response: jsonResponse(500, { status: 'ok' }) },
      { name: '200 with status down', response: jsonResponse(200, { status: 'down' }) },
      { name: '200 with non-object body', response: jsonResponse(200, 'ok') },
      { name: '200 with null body', response: jsonResponse(200, null) },
      {
        name: '200 with invalid JSON',
        response: { ok: true, status: 200, json: () => Promise.reject(new SyntaxError('Unexpected token')) },
      },
    ];

    for (const { name, response } of cases) {
      const { unmount } = render(<App healthClient={clientReturning(response)} />);

      expect(await screen.findByText('Server unreachable'), name).toBeInTheDocument();
      expect(screen.queryByText('Server: ok'), name).not.toBeInTheDocument();
      unmount();
    }
  });

  it('default health client calls /api/health', async () => {
    const fetchStub = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        new Response('{"status":"ok"}', { status: 200, headers: { 'content-type': 'application/json' } }),
      ),
    );
    vi.stubGlobal('fetch', fetchStub);

    render(<App />);

    expect(await screen.findByText('Server: ok')).toBeInTheDocument();
    expect(fetchStub).toHaveBeenCalledTimes(1);
    expect(fetchStub).toHaveBeenCalledWith('/api/health', expect.anything());
  });

  it('default health client maps a failing response to Server unreachable', async () => {
    const fetchStub = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response('{"error":"internal_error"}', { status: 500 })),
    );
    vi.stubGlobal('fetch', fetchStub);

    render(<App />);

    expect(await screen.findByText('Server unreachable')).toBeInTheDocument();
    expect(fetchStub).toHaveBeenCalledWith('/api/health', expect.anything());
  });
});

describe('App sync wiring', () => {
  class SocketSpy {
    static urls: string[] = [];
    readyState = 0;
    onopen: ((event: unknown) => void) | null = null;
    onmessage: ((event: { readonly data: unknown }) => void) | null = null;
    onclose: ((event: { readonly code?: number }) => void) | null = null;
    onerror: ((event: unknown) => void) | null = null;

    constructor(url: string) {
      SocketSpy.urls.push(url);
    }

    send(): void {}

    close(): void {}
  }

  it('app shell renders indicator and keeps Server: ok', async () => {
    SocketSpy.urls = [];
    vi.stubGlobal('WebSocket', SocketSpy);
    render(<App healthClient={clientReturning(jsonResponse(200, { status: 'ok' }))} />);

    expect(await screen.findByText('Server: ok')).toBeInTheDocument();
    const header = screen.getByRole('banner');
    expect(within(header).getByText('WardBoard')).toBeInTheDocument();
    expect(within(header).getByRole('status')).toHaveTextContent('Connecting…');
    expect(SocketSpy.urls).toEqual([`ws://${window.location.host}/api/ws`]);
  });

  it('gallery route does not open a socket', async () => {
    SocketSpy.urls = [];
    vi.stubGlobal('WebSocket', SocketSpy);
    const previous = `${window.location.pathname}${window.location.search}`;
    window.history.pushState({}, '', '/__gallery');
    try {
      render(<App />);
      expect(SocketSpy.urls).toEqual([]);
      expect(await screen.findByRole('heading', { name: 'Components' })).toBeInTheDocument();
    } finally {
      window.history.pushState({}, '', previous);
    }
  });
});

describe('preview gating and Settings navigation state (B-105, B-041)', () => {
  class InteractiveSocket {
    static instances: InteractiveSocket[] = [];
    readyState = 0;
    sent: string[] = [];
    onopen: ((event: unknown) => void) | null = null;
    onmessage: ((event: { readonly data: unknown }) => void) | null = null;
    onclose: ((event: { readonly code?: number }) => void) | null = null;
    onerror: ((event: unknown) => void) | null = null;

    constructor() {
      InteractiveSocket.instances.push(this);
    }

    send(frame: string): void {
      this.sent.push(frame);
    }

    close(): void {
      this.readyState = 3;
    }

    open(): void {
      this.readyState = 1;
      this.onopen?.({});
    }

    receive(message: unknown): void {
      this.onmessage?.({ data: JSON.stringify(message) });
    }
  }

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    window.history.replaceState({}, '', '/');
    InteractiveSocket.instances = [];
  });

  function lastReqId(socket: InteractiveSocket, type: string): string {
    for (let i = socket.sent.length - 1; i >= 0; i -= 1) {
      const parsed = JSON.parse(socket.sent[i] ?? '{}') as Record<string, unknown>;
      if (parsed.type === type && typeof parsed.requestId === 'string') return parsed.requestId;
    }
    throw new Error(`no ${type} frame sent`);
  }

  it('VITE_DISABLE_PREVIEWS=1 gates /__gallery and /__preview/* to the normal app', async () => {
    vi.stubEnv('VITE_DISABLE_PREVIEWS', '1');
    vi.stubGlobal('WebSocket', InteractiveSocket);

    window.history.replaceState({}, '', '/__gallery');
    const galleryView = render(<App healthClient={clientReturning(jsonResponse(200, { status: 'ok' }))} />);
    expect(await screen.findByRole('banner')).toHaveTextContent('WardBoard');
    expect(screen.queryByRole('heading', { name: 'Components' })).not.toBeInTheDocument();
    galleryView.unmount();

    const previewView = render(<Root pathname="/__preview/tags" />);
    expect(await screen.findByRole('banner')).toHaveTextContent('WardBoard');
    expect(screen.queryByRole('heading', { name: 'Previews' })).not.toBeInTheDocument();
    previewView.unmount();
  });

  it('returning from Settings preserves active board tab, zoom/camera, and health without remounting (B-041)', async () => {
    vi.stubGlobal('WebSocket', InteractiveSocket);
    const user = userEvent.setup();
    const healthClient = vi.fn<HealthClient>(() => Promise.resolve(jsonResponse(200, { status: 'ok' })));
    const fixture = buildFixtureWard();
    const proposal = buildFixtureProposal(fixture.current, fixture.ward);

    render(<App healthClient={healthClient} />);
    expect(await screen.findByText('Server: ok')).toBeInTheDocument();
    expect(healthClient).toHaveBeenCalledTimes(1);

    const socket = InteractiveSocket.instances[0];
    if (socket === undefined) throw new Error('expected socket');
    act(() => {
      socket.open();
    });
    act(() => {
      socket.receive({
        type: 'me',
        requestId: lastReqId(socket, 'whoami'),
        user: { login: 'ada@example.test', displayName: 'Ada Admin', role: 'admin' },
      });
      socket.receive({
        type: 'boards',
        current: {
          boardId: fixture.current.id,
          version: fixture.current.version,
          importVersion: 'fixture',
          importedAt: '2026-07-01T00:00:00.000Z',
        },
        proposals: [
          {
            id: proposal.id,
            name: proposal.name,
            status: proposal.status,
            tabOrder: proposal.tabOrder,
            boardId: proposal.board.id,
            version: proposal.board.version,
            updatedAt: proposal.updatedAt,
          },
        ],
      });
    });
    act(() => {
      socket.receive({
        type: 'snapshot',
        boardId: fixture.current.id,
        version: fixture.current.version,
        board: fixture.current,
        ward: fixture.ward,
        proposal: null,
      });
    });

    // Switch to the proposal tab and zoom into Relief Society (Level 2).
    await user.click(screen.getByRole('tab', { name: proposal.name }));
    act(() => {
      socket.receive({
        type: 'snapshot',
        boardId: proposal.board.id,
        version: proposal.board.version,
        board: proposal.board,
        ward: fixture.ward,
        proposal: {
          id: proposal.id,
          name: proposal.name,
          status: proposal.status,
          rationale: proposal.rationale,
          baselineBoardId: proposal.baseline.id,
        },
      });
    });
    await user.dblClick(screen.getByRole('article', { name: 'Relief Society' }));
    expect(document.querySelector('.wb-canvas-level')).toHaveTextContent('Organization');

    // Open Settings, then click Back to board.
    await user.click(screen.getByRole('link', { name: 'Settings' }));
    expect(await screen.findByRole('heading', { name: 'Settings', level: 1 })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '← Back to board' }));
    expect(screen.queryByRole('heading', { name: 'Settings', level: 1 })).not.toBeInTheDocument();

    // BoardShell stayed mounted: exact tab, zoom level, and health without re-checking.
    expect(screen.getByRole('tab', { name: proposal.name })).toHaveAttribute('aria-selected', 'true');
    expect(document.querySelector('.wb-canvas-level')).toHaveTextContent('Organization');
    expect(screen.getByText('Server: ok')).toBeInTheDocument();
    expect(screen.queryByText('Checking server…')).not.toBeInTheDocument();
    expect(healthClient).toHaveBeenCalledTimes(1);
  });

  it('hidden BoardShell while Settings is open blurs Canvas and does not handle Escape meant for Settings', async () => {
    vi.stubGlobal('WebSocket', InteractiveSocket);
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve(
          new Response(JSON.stringify({ status: 'idle', progress: '' }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
        ),
      ),
    );
    const user = userEvent.setup();
    const fixture = buildFixtureWard();

    render(<App healthClient={clientReturning(jsonResponse(200, { status: 'ok' }))} />);
    expect(await screen.findByRole('banner')).toBeInTheDocument();
    const socket = InteractiveSocket.instances[0];
    if (socket === undefined) throw new Error('expected socket');
    act(() => {
      socket.open();
    });
    await waitFor(() => {
      expect(lastReqId(socket, 'whoami')).toBeTruthy();
    });
    act(() => {
      socket.receive({
        type: 'me',
        requestId: lastReqId(socket, 'whoami'),
        user: { login: 'ada@example.test', displayName: 'Ada Admin', role: 'admin' },
      });
      socket.receive({
        type: 'boards',
        current: {
          boardId: fixture.current.id,
          version: fixture.current.version,
          importVersion: 'fixture',
          importedAt: '2026-07-01T00:00:00.000Z',
        },
        proposals: [],
      });
    });
    act(() => {
      socket.receive({
        type: 'snapshot',
        boardId: fixture.current.id,
        version: fixture.current.version,
        board: fixture.current,
        ward: fixture.ward,
        proposal: null,
      });
    });

    // Zoom into Relief Society and open a member inspector so PersonPanel has active selection.
    await user.dblClick(screen.getByRole('article', { name: 'Relief Society' }));
    expect(document.querySelector('.wb-canvas-level')).toHaveTextContent('Organization');
    const card = document.querySelector<HTMLElement>('[data-member-id]');
    if (card === null) throw new Error('expected a member card on Level 2');
    await user.click(card);
    const inspector = screen.getByRole('complementary', { name: /^Person:/ });
    const inspectorLabel = inspector.getAttribute('aria-label');
    expect(inspectorLabel).toBeTruthy();

    // Put focus directly on the Canvas (which listens for Escape on itself to zoom out),
    // then navigate to Settings programmatically so no click steals focus from Canvas first.
    const canvas = screen.getByRole('region', { name: 'Board canvas' });
    canvas.focus();
    expect(document.activeElement).toBe(canvas);

    act(() => {
      window.history.pushState({}, '', '/settings');
      window.dispatchEvent(new Event('wardboard:navigate'));
    });
    expect(await screen.findByRole('heading', { name: 'Settings', level: 1 })).toBeInTheDocument();

    // BoardShell's hidden effect must have blurred Canvas so Escape cannot zoom it out.
    expect(document.activeElement).not.toBe(canvas);
    expect(canvas.contains(document.activeElement)).toBe(false);

    // Press Escape directly on Settings (reaches window without stopPropagation):
    // hidden Canvas must not zoom out and hidden PersonPanel must not clear selection.
    await user.keyboard('{Escape}');

    // Also verify a Settings dialog receives Escape cleanly.
    const firstDelete = screen.getAllByRole('button', { name: /^Delete / })[0];
    if (firstDelete === undefined) throw new Error('expected a tag Delete button');
    await user.click(firstDelete);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    // Return to board: exact Organization zoom level and exact PersonPanel selection survived.
    await user.click(screen.getByRole('button', { name: '← Back to board' }));
    expect(document.querySelector('.wb-canvas-level')).toHaveTextContent('Organization');
    expect(screen.getByRole('complementary', { name: inspectorLabel ?? /^Person:/ })).toBeInTheDocument();
  });

  it('phone layout lazily loads PhoneApp and SettingsRoute while preserving active phone tab across Settings (B-105, B-041)', async () => {
    vi.stubGlobal('WebSocket', InteractiveSocket);
    const user = userEvent.setup();
    const fixture = buildFixtureWard();
    window.sessionStorage.clear();
    window.history.replaceState({}, '', '/?layout=phone');

    try {
      render(<App healthClient={clientReturning(jsonResponse(200, { status: 'ok' }))} />);
      expect(await screen.findByRole('navigation', { name: 'Board sections' })).toBeInTheDocument();
      expect(screen.queryByRole('tablist', { name: 'Boards' })).not.toBeInTheDocument();

      const socket = InteractiveSocket.instances[0];
      if (socket === undefined) throw new Error('expected socket');
      act(() => {
        socket.open();
      });
      await waitFor(() => {
        expect(lastReqId(socket, 'whoami')).toBeTruthy();
      });
      act(() => {
        socket.receive({
          type: 'me',
          requestId: lastReqId(socket, 'whoami'),
          user: { login: 'ada@example.test', displayName: 'Ada Admin', role: 'admin' },
        });
        socket.receive({
          type: 'boards',
          current: {
            boardId: fixture.current.id,
            version: fixture.current.version,
            importVersion: 'fixture',
            importedAt: '2026-07-01T00:00:00.000Z',
          },
          proposals: [],
        });
      });
      act(() => {
        socket.receive({
          type: 'snapshot',
          boardId: fixture.current.id,
          version: fixture.current.version,
          board: fixture.current,
          ward: fixture.ward,
          proposal: null,
        });
      });

      // Switch to Dugout tab, open Settings, then click Back to board.
      await user.click(screen.getByRole('button', { name: /^Dugout · / }));
      expect(screen.getByText('No calling in this proposal, or placed here on purpose. Not a measure of availability.')).toBeInTheDocument();

      await user.click(screen.getByRole('link', { name: 'Settings' }));
      expect(await screen.findByRole('heading', { name: 'Settings', level: 1 })).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: '← Back to board' }));
      expect(screen.queryByRole('heading', { name: 'Settings', level: 1 })).not.toBeInTheDocument();
      expect(screen.getByText('No calling in this proposal, or placed here on purpose. Not a measure of availability.')).toBeInTheDocument();
    } finally {
      window.sessionStorage.clear();
    }
  });

  it('desktop route lazily loads only BoardShell until /settings is opened, and never loads PhoneApp (B-105)', async () => {
    vi.stubGlobal('WebSocket', InteractiveSocket);
    window.sessionStorage.clear();
    window.history.replaceState({}, '', '/');

    const loaded = { boardShell: 0, phoneApp: 0, settingsRoute: 0 };
    vi.resetModules();
    vi.doMock('./shell/BoardShell.tsx', () => {
      loaded.boardShell += 1;
      return {
        BoardShell: ({ hidden = false }: { hidden?: boolean }) => (
          <div data-testid="lazy-board" data-hidden={String(hidden)}>
            Lazy BoardShell
          </div>
        ),
      };
    });
    vi.doMock('./shell/PhoneApp.tsx', () => {
      loaded.phoneApp += 1;
      return {
        PhoneApp: () => <div data-testid="lazy-phone">Lazy PhoneApp</div>,
      };
    });
    vi.doMock('./shell/SettingsRoute.tsx', () => {
      loaded.settingsRoute += 1;
      return {
        SettingsRoute: () => <div data-testid="lazy-settings">Lazy SettingsRoute</div>,
      };
    });

    try {
      const { App: FreshApp } = await import('./App.tsx');
      const view = render(<FreshApp healthClient={clientReturning(jsonResponse(200, { status: 'ok' }))} />);

      expect(await screen.findByTestId('lazy-board')).toBeInTheDocument();
      expect(loaded.boardShell).toBe(1);
      expect(loaded.phoneApp).toBe(0);
      expect(loaded.settingsRoute).toBe(0);

      // Navigate to /settings: SettingsRoute loads lazily while BoardShell remains mounted & hidden.
      act(() => {
        window.history.pushState({}, '', '/settings');
        window.dispatchEvent(new Event('wardboard:navigate'));
      });
      expect(await screen.findByTestId('lazy-settings')).toBeInTheDocument();
      expect(loaded.settingsRoute).toBe(1);
      expect(loaded.phoneApp).toBe(0);
      expect(screen.getByTestId('lazy-board')).toHaveAttribute('data-hidden', 'true');
      view.unmount();
    } finally {
      vi.doUnmock('./shell/BoardShell.tsx');
      vi.doUnmock('./shell/PhoneApp.tsx');
      vi.doUnmock('./shell/SettingsRoute.tsx');
      vi.resetModules();
      window.sessionStorage.clear();
    }
  });

  it('phone route lazily loads only PhoneApp until /settings is opened, and never loads BoardShell (B-105)', async () => {
    vi.stubGlobal('WebSocket', InteractiveSocket);
    window.sessionStorage.clear();
    window.history.replaceState({}, '', '/?layout=phone');

    const loaded = { boardShell: 0, phoneApp: 0, settingsRoute: 0 };
    vi.resetModules();
    vi.doMock('./shell/BoardShell.tsx', () => {
      loaded.boardShell += 1;
      return {
        BoardShell: () => <div data-testid="lazy-board">Lazy BoardShell</div>,
      };
    });
    vi.doMock('./shell/PhoneApp.tsx', () => {
      loaded.phoneApp += 1;
      return {
        PhoneApp: () => <div data-testid="lazy-phone">Lazy PhoneApp</div>,
      };
    });
    vi.doMock('./shell/SettingsRoute.tsx', () => {
      loaded.settingsRoute += 1;
      return {
        SettingsRoute: () => <div data-testid="lazy-settings">Lazy SettingsRoute</div>,
      };
    });

    try {
      const { App: FreshApp } = await import('./App.tsx');
      const view = render(<FreshApp healthClient={clientReturning(jsonResponse(200, { status: 'ok' }))} />);

      expect(await screen.findByTestId('lazy-phone')).toBeInTheDocument();
      expect(loaded.phoneApp).toBe(1);
      expect(loaded.boardShell).toBe(0);
      expect(loaded.settingsRoute).toBe(0);

      act(() => {
        window.history.pushState({}, '', '/settings');
        window.dispatchEvent(new Event('wardboard:navigate'));
      });
      expect(await screen.findByTestId('lazy-settings')).toBeInTheDocument();
      expect(loaded.settingsRoute).toBe(1);
      expect(loaded.boardShell).toBe(0);
      view.unmount();
    } finally {
      vi.doUnmock('./shell/BoardShell.tsx');
      vi.doUnmock('./shell/PhoneApp.tsx');
      vi.doUnmock('./shell/SettingsRoute.tsx');
      vi.resetModules();
      window.sessionStorage.clear();
    }
  });

  it('Root keeps /__gallery directly accessible without OIDC gating and App notifies onAuthForbidden in oidc mode', async () => {
    vi.stubGlobal('WebSocket', InteractiveSocket);
    const fetchStub = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        new Response(JSON.stringify({ mode: 'oidc', providers: ['google'] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    );
    vi.stubGlobal('fetch', fetchStub);

    window.history.replaceState({}, '', '/__gallery');
    const galleryView = render(<Root pathname="/__gallery" />);
    expect(await screen.findByRole('heading', { name: 'Components' })).toBeInTheDocument();
    expect(fetchStub).not.toHaveBeenCalled();
    galleryView.unmount();

    window.history.replaceState({}, '', '/');
    const onAuthForbidden = vi.fn();
    render(
      <App
        healthClient={clientReturning(jsonResponse(200, { status: 'ok' }))}
        authMode="oidc"
        onAuthForbidden={onAuthForbidden}
      />,
    );
    expect(await screen.findByRole('banner')).toBeInTheDocument();
    const socket = InteractiveSocket.instances[0];
    if (socket === undefined) throw new Error('expected socket');
    act(() => {
      socket.open();
    });
    act(() => {
      socket.receive({ type: 'error', code: 'forbidden' });
    });
    await waitFor(() => {
      expect(onAuthForbidden).toHaveBeenCalledTimes(1);
    });
  });
});
