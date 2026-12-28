import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { buildPreviewData } from '../../preview/data.ts';
import { PhoneBoard } from '../phone-board/PhoneBoard.tsx';
import { PhoneChanges } from '../phone-changes/PhoneChanges.tsx';
import { buildPhoneChangesModel } from '../phone-changes/model.ts';
import { PhoneDugout } from '../phone-dugout/PhoneDugout.tsx';
import { PhoneShell, type PhoneShellProps } from './PhoneShell.tsx';
import type { BoardEntry } from './summary.ts';

const fixtureBoards: BoardEntry[] = [
  {
    id: 'b-current',
    kind: 'current',
    name: 'Current',
    status: 'current',
    importedAt: '2026-10-24T12:00:00Z',
    changeCount: 0,
    removedCount: 0,
  },
  {
    id: 'b-spring',
    kind: 'proposal',
    name: 'Spring adjustments',
    status: 'draft',
    importedAt: null,
    changeCount: 7,
    removedCount: 2,
  },
  {
    id: 'b-youth',
    kind: 'proposal',
    name: 'Youth focus',
    status: 'accepted',
    importedAt: null,
    changeCount: 0,
    removedCount: 0,
  },
];

function renderShell(overrides: Partial<PhoneShellProps> = {}) {
  const props: PhoneShellProps = {
    boards: fixtureBoards,
    activeBoardId: 'b-spring',
    summary: '+4 callings · −3 releases · 20 vacant',
    activeTab: 'board',
    onTabChange: vi.fn(),
    dugoutCount: 14,
    onSelectBoard: vi.fn(),
    onStartProposal: vi.fn(),
    canStartProposal: true,
    children: <div>Active tab child content</div>,
    ...overrides,
  };
  const result = render(<PhoneShell {...props} />);
  return { ...result, props };
}

describe('PhoneShell', () => {
  it('header shows status text, board name and summary', () => {
    // 1. Draft proposal
    const { rerender } = renderShell({
      activeBoardId: 'b-spring',
      summary: '+4 callings · −3 releases · 20 vacant',
    });
    expect(screen.getByText('PROPOSED')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Spring adjustments' })).toBeInTheDocument();
    expect(screen.getByText('+4 callings · −3 releases · 20 vacant')).toBeInTheDocument();

    // 2. Accepted proposal
    rerender(
      <PhoneShell
        boards={fixtureBoards}
        activeBoardId="b-youth"
        summary="+0 callings · −0 releases · 20 vacant"
        activeTab="board"
        onTabChange={vi.fn()}
        dugoutCount={14}
        onSelectBoard={vi.fn()}
        onStartProposal={vi.fn()}
        canStartProposal={true}
      >
        <div>Content</div>
      </PhoneShell>,
    );
    expect(screen.getByText('ACCEPTED')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Youth focus' })).toBeInTheDocument();

    // 3. Current board
    rerender(
      <PhoneShell
        boards={fixtureBoards}
        activeBoardId="b-current"
        summary="20 vacant"
        activeTab="board"
        onTabChange={vi.fn()}
        dugoutCount={14}
        onSelectBoard={vi.fn()}
        onStartProposal={vi.fn()}
        canStartProposal={true}
      >
        <div>Content</div>
      </PhoneShell>,
    );
    expect(screen.getByText('CURRENT')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Current' })).toBeInTheDocument();
    expect(screen.getByText('20 vacant')).toBeInTheDocument();
  });

  it('tabs show counts and mark the active tab', async () => {
    const user = userEvent.setup();
    const onTabChange = vi.fn();

    // On proposal: Dugout · 14, Changes · 7
    const { rerender } = renderShell({
      activeBoardId: 'b-spring',
      activeTab: 'board',
      dugoutCount: 14,
      onTabChange,
    });

    const boardTab = screen.getByRole('button', { name: 'Board' });
    const searchTab = screen.getByRole('button', { name: 'Search' });
    const dugoutTab = screen.getByRole('button', { name: 'Dugout · 14' });
    const changesTab = screen.getByRole('button', { name: 'Changes · 7' });

    expect(boardTab).toHaveAttribute('aria-current', 'page');
    expect(searchTab).not.toHaveAttribute('aria-current');
    expect(dugoutTab).not.toHaveAttribute('aria-current');
    expect(changesTab).not.toHaveAttribute('aria-current');

    await user.click(searchTab);
    expect(onTabChange).toHaveBeenCalledWith('search');

    // On Current board: Changes has no count
    rerender(
      <PhoneShell
        boards={fixtureBoards}
        activeBoardId="b-current"
        summary="20 vacant"
        activeTab="changes"
        onTabChange={onTabChange}
        dugoutCount={14}
        onSelectBoard={vi.fn()}
        onStartProposal={vi.fn()}
        canStartProposal={true}
      >
        <div>Content</div>
      </PhoneShell>,
    );

    const changesCurrentTab = screen.getByRole('button', { name: 'Changes' });
    expect(changesCurrentTab).toHaveAttribute('aria-current', 'page');
    expect(screen.queryByRole('button', { name: /Changes ·/ })).not.toBeInTheDocument();
  });

  it('switcher lists Current and proposals and marks the viewed board', async () => {
    const user = userEvent.setup();
    renderShell({ activeBoardId: 'b-spring' });

    // Open via header button
    const headerBtn = screen.getByRole('button', {
      name: 'Switch board, current board Spring adjustments',
    });
    await user.click(headerBtn);

    const dialog = screen.getByRole('dialog', { name: 'Boards' });
    expect(dialog).toBeInTheDocument();

    // Check Current option
    expect(screen.getByText('Current')).toBeInTheDocument();
    expect(screen.getByText('Read-only · imported Oct 24')).toBeInTheDocument();

    // Check heading Proposals
    expect(screen.getByRole('heading', { level: 3, name: 'Proposals' })).toBeInTheDocument();

    // Check proposals listed in given order
    const springOption = within(dialog).getByRole('button', { name: /Spring adjustments/ });
    const youthOption = within(dialog).getByRole('button', { name: /Youth focus/ });
    expect(springOption).toBeInTheDocument();
    expect(youthOption).toBeInTheDocument();

    // Spring adjustments is active -> aria-current="page" and visible "Viewing" text
    expect(springOption).toHaveAttribute('aria-current', 'page');
    expect(screen.getByText('Viewing')).toBeInTheDocument();
    expect(youthOption).not.toHaveAttribute('aria-current');
  });

  it('choosing another board selects it once and closes', async () => {
    const user = userEvent.setup();
    const onSelectBoard = vi.fn();
    renderShell({ activeBoardId: 'b-spring', onSelectBoard });

    const headerBtn = screen.getByRole('button', {
      name: 'Switch board, current board Spring adjustments',
    });
    await user.click(headerBtn);

    const dialog = screen.getByRole('dialog', { name: 'Boards' });
    const youthOption = within(dialog).getByRole('button', { name: /Youth focus/ });
    await user.click(youthOption);

    expect(onSelectBoard).toHaveBeenCalledTimes(1);
    expect(onSelectBoard).toHaveBeenCalledWith('b-youth');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(headerBtn).toHaveFocus();
  });

  it('choosing the viewed board just closes', async () => {
    const user = userEvent.setup();
    const onSelectBoard = vi.fn();
    renderShell({ activeBoardId: 'b-spring', onSelectBoard });

    const headerBtn = screen.getByRole('button', {
      name: 'Switch board, current board Spring adjustments',
    });
    await user.click(headerBtn);

    const dialog = screen.getByRole('dialog', { name: 'Boards' });
    const springOption = within(dialog).getByRole('button', { name: /Spring adjustments/ });
    await user.click(springOption);

    expect(onSelectBoard).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(headerBtn).toHaveFocus();
  });

  it('Start proposal calls back and closes; hidden when not allowed', async () => {
    const user = userEvent.setup();
    const onStartProposal = vi.fn();

    // Allowed:
    const { rerender } = renderShell({
      canStartProposal: true,
      onStartProposal,
    });

    const headerBtn = screen.getByRole('button', {
      name: 'Switch board, current board Spring adjustments',
    });
    await user.click(headerBtn);

    const startBtn = screen.getByRole('button', { name: 'Start proposal' });
    await user.click(startBtn);

    expect(onStartProposal).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // Not allowed:
    rerender(
      <PhoneShell
        boards={fixtureBoards}
        activeBoardId="b-spring"
        summary="+4 callings · −3 releases · 20 vacant"
        activeTab="board"
        onTabChange={vi.fn()}
        dugoutCount={14}
        onSelectBoard={vi.fn()}
        onStartProposal={onStartProposal}
        canStartProposal={false}
      >
        <div>Content</div>
      </PhoneShell>,
    );

    await user.click(screen.getByRole('button', {
      name: 'Switch board, current board Spring adjustments',
    }));
    expect(screen.queryByRole('button', { name: 'Start proposal' })).not.toBeInTheDocument();
  });

  it('Close and Escape close without calling back', async () => {
    const user = userEvent.setup();
    const onSelectBoard = vi.fn();
    const onStartProposal = vi.fn();
    renderShell({ onSelectBoard, onStartProposal });

    const headerBtn = screen.getByRole('button', {
      name: 'Switch board, current board Spring adjustments',
    });

    // 1. Close button
    await user.click(headerBtn);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    const closeBtn = screen.getByRole('button', { name: 'Close' });
    await user.click(closeBtn);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(onSelectBoard).not.toHaveBeenCalled();
    expect(onStartProposal).not.toHaveBeenCalled();
    expect(headerBtn).toHaveFocus();

    // 2. Escape key
    await user.click(headerBtn);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape', code: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(onSelectBoard).not.toHaveBeenCalled();
    expect(onStartProposal).not.toHaveBeenCalled();
    expect(headerBtn).toHaveFocus();
  });

  it('no proposals shows the empty text', async () => {
    const user = userEvent.setup();
    renderShell({
      boards: fixtureBoards.slice(0, 1), // only Current
      activeBoardId: 'b-current',
    });

    await user.click(screen.getByRole('button', {
      name: 'Switch board, current board Current',
    }));

    expect(screen.getByText('No proposals yet.')).toBeInTheDocument();
  });

  it('unknown active board id renders Unknown board without throwing', async () => {
    const user = userEvent.setup();
    renderShell({ activeBoardId: 'b-missing' });

    expect(screen.getByRole('heading', { level: 1, name: 'Unknown board' })).toBeInTheDocument();
    expect(screen.queryByText('PROPOSED')).not.toBeInTheDocument();
    expect(screen.queryByText('ACCEPTED')).not.toBeInTheDocument();
    expect(screen.queryByText('CURRENT')).not.toBeInTheDocument();

    // Clicking switcher trigger still works without throwing
    const switcherTrigger = screen.getByRole('button', {
      name: 'Switch board, current board Unknown board',
    });
    await user.click(switcherTrigger);
    expect(screen.getByRole('dialog', { name: 'Boards' })).toBeInTheDocument();
  });

  it('renders children for the active tab', () => {
    renderShell({ children: <div data-testid="test-child">Child tab body</div> });
    expect(screen.getByTestId('test-child')).toHaveTextContent('Child tab body');
  });

  it('renders a Settings link in the header when settingsHref is provided', async () => {
    const user = userEvent.setup();
    const onOpenSettings = vi.fn();
    const { rerender } = renderShell();

    expect(screen.queryByRole('link', { name: 'Settings' })).not.toBeInTheDocument();

    rerender(
      <PhoneShell
        boards={fixtureBoards}
        activeBoardId="b-spring"
        summary="+4 callings · −3 releases · 20 vacant"
        activeTab="board"
        onTabChange={vi.fn()}
        dugoutCount={14}
        onSelectBoard={vi.fn()}
        onStartProposal={vi.fn()}
        canStartProposal={true}
        settingsHref="/settings"
        onOpenSettings={onOpenSettings}
      >
        <div>Content</div>
      </PhoneShell>,
    );

    const link = screen.getByRole('link', { name: 'Settings' });
    expect(link).toHaveAttribute('href', '/settings');
    await user.click(link);
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });

  it('renders a single main landmark with PhoneBoard, PhoneChanges, and PhoneDugout children', () => {
    const data = buildPreviewData({ steps: [] });
    const changesModel = buildPhoneChangesModel(data.proposal, data.current, data.ward);

    const { rerender } = renderShell({
      activeTab: 'board',
      children: (
        <PhoneBoard
          board={data.proposal.board}
          baseline={data.proposal.baseline}
          ward={data.ward}
          editable
          onOpenPerson={vi.fn()}
          onOpenVacancy={vi.fn()}
        />
      ),
    });
    expect(screen.getAllByRole('main')).toHaveLength(1);
    expect(screen.getByRole('region', { name: 'Organizations' })).toBeInTheDocument();

    rerender(
      <PhoneShell
        boards={fixtureBoards}
        activeBoardId="b-spring"
        summary="+4 callings · −3 releases · 20 vacant"
        activeTab="changes"
        onTabChange={vi.fn()}
        dugoutCount={14}
        onSelectBoard={vi.fn()}
        onStartProposal={vi.fn()}
        canStartProposal
      >
        <PhoneChanges model={changesModel} onAccept={vi.fn()} />
      </PhoneShell>,
    );
    expect(screen.getAllByRole('main')).toHaveLength(1);

    rerender(
      <PhoneShell
        boards={fixtureBoards}
        activeBoardId="b-current"
        summary="20 vacant"
        activeTab="changes"
        onTabChange={vi.fn()}
        dugoutCount={14}
        onSelectBoard={vi.fn()}
        onStartProposal={vi.fn()}
        canStartProposal
      >
        <PhoneChanges model={null} onAccept={vi.fn()} />
      </PhoneShell>,
    );
    expect(screen.getAllByRole('main')).toHaveLength(1);

    rerender(
      <PhoneShell
        boards={fixtureBoards}
        activeBoardId="b-spring"
        summary="+4 callings · −3 releases · 20 vacant"
        activeTab="dugout"
        onTabChange={vi.fn()}
        dugoutCount={14}
        onSelectBoard={vi.fn()}
        onStartProposal={vi.fn()}
        canStartProposal
      >
        <PhoneDugout board={data.proposal.board} ward={data.ward} editable onPlaceMember={vi.fn()} />
      </PhoneShell>,
    );
    expect(screen.getAllByRole('main')).toHaveLength(1);
  });

  it('T-141: renders Live, Reconnecting…, and Offline connection status indicators with role="status"', () => {
    const { rerender } = renderShell({ connectionStatus: 'live' });
    const liveStatus = screen.getByRole('status');
    expect(liveStatus).toHaveTextContent('Live');
    expect(liveStatus).toHaveAttribute('data-state', 'live');

    rerender(
      <PhoneShell
        boards={fixtureBoards}
        activeBoardId="b-spring"
        summary="+4 callings · −3 releases · 20 vacant"
        activeTab="board"
        onTabChange={vi.fn()}
        dugoutCount={14}
        onSelectBoard={vi.fn()}
        onStartProposal={vi.fn()}
        canStartProposal
        connectionStatus="reconnecting"
      >
        <div>Content</div>
      </PhoneShell>,
    );
    expect(screen.getByRole('status')).toHaveTextContent('Reconnecting…');
    expect(screen.getByRole('status')).toHaveAttribute('data-state', 'reconnecting');

    rerender(
      <PhoneShell
        boards={fixtureBoards}
        activeBoardId="b-spring"
        summary="+4 callings · −3 releases · 20 vacant"
        activeTab="board"
        onTabChange={vi.fn()}
        dugoutCount={14}
        onSelectBoard={vi.fn()}
        onStartProposal={vi.fn()}
        canStartProposal
        connectionStatus="offline"
      >
        <div>Content</div>
      </PhoneShell>,
    );
    expect(screen.getByRole('status')).toHaveTextContent('Offline');
    expect(screen.getByRole('status')).toHaveAttribute('data-state', 'offline');
  });

  it('T-141: switcher shows footnote and per-proposal options menu', async () => {
    const user = userEvent.setup();
    const onDuplicateProposal = vi.fn();
    const onViewProposalChanges = vi.fn();
    const onReopenProposal = vi.fn();

    renderShell({
      onDuplicateProposal,
      onViewProposalChanges,
      onReopenProposal,
    });

    await user.click(screen.getByRole('button', { name: 'Switch board, current board Spring adjustments' }));
    const dialog = screen.getByRole('dialog', { name: 'Boards' });

    // Switcher footnote
    expect(
      within(dialog).getByText(
        "Each person picks their own board; switching here never changes anyone else's view.",
      ),
    ).toBeInTheDocument();

    // Draft proposal options: Duplicate & View changes (no Return to Draft)
    const springOptionsBtn = within(dialog).getByRole('button', { name: 'Options for Spring adjustments' });
    expect(springOptionsBtn).toHaveAttribute('aria-haspopup', 'menu');
    expect(springOptionsBtn).toHaveAttribute('aria-expanded', 'false');
    await user.click(springOptionsBtn);
    expect(springOptionsBtn).toHaveAttribute('aria-expanded', 'true');

    const springMenu = within(dialog).getByRole('menu', { name: 'Options for Spring adjustments' });
    expect(within(springMenu).getByRole('menuitem', { name: 'Duplicate proposal' })).toBeInTheDocument();
    expect(within(springMenu).getByRole('menuitem', { name: 'View changes' })).toBeInTheDocument();
    expect(within(springMenu).queryByRole('menuitem', { name: 'Return to Draft' })).not.toBeInTheDocument();

    await user.click(within(springMenu).getByRole('menuitem', { name: 'Duplicate proposal' }));
    expect(onDuplicateProposal).toHaveBeenCalledTimes(1);
    expect(onDuplicateProposal).toHaveBeenCalledWith('b-spring');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // Accepted proposal options include Return to Draft
    await user.click(screen.getByRole('button', { name: 'Switch board, current board Spring adjustments' }));
    const reopenedDialog = screen.getByRole('dialog', { name: 'Boards' });
    await user.click(within(reopenedDialog).getByRole('button', { name: 'Options for Youth focus' }));
    const youthMenu = within(reopenedDialog).getByRole('menu', { name: 'Options for Youth focus' });
    await user.click(within(youthMenu).getByRole('menuitem', { name: 'Return to Draft' }));
    expect(onReopenProposal).toHaveBeenCalledTimes(1);
    expect(onReopenProposal).toHaveBeenCalledWith('b-youth');
  });

  it('T-141: renders strictly one h1 across PhoneBoard, PhoneChanges, and PhoneDugout', () => {
    const data = buildPreviewData({ steps: [] });
    const primaryGroup = Object.values(data.proposal.board.boardGroups).find((g) => g.name === 'Primary');
    if (primaryGroup === undefined) throw new Error('missing Primary');
    const changesModel = buildPhoneChangesModel(data.proposal, data.current, data.ward);

    const { rerender } = renderShell({
      activeTab: 'board',
      children: (
        <PhoneBoard
          board={data.proposal.board}
          baseline={data.proposal.baseline}
          ward={data.ward}
          editable
          initialScreen={{ kind: 'organization', boardGroupId: primaryGroup.id }}
          onOpenPerson={vi.fn()}
          onOpenVacancy={vi.fn()}
        />
      ),
    });
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 2, name: 'Primary' })).toBeInTheDocument();

    rerender(
      <PhoneShell
        boards={fixtureBoards}
        activeBoardId="b-spring"
        summary="+4 callings · −3 releases · 20 vacant"
        activeTab="changes"
        onTabChange={vi.fn()}
        dugoutCount={14}
        onSelectBoard={vi.fn()}
        onStartProposal={vi.fn()}
        canStartProposal
      >
        <PhoneChanges model={changesModel} onAccept={vi.fn()} />
      </PhoneShell>,
    );
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 2, name: 'Changes' })).toBeInTheDocument();

    rerender(
      <PhoneShell
        boards={fixtureBoards}
        activeBoardId="b-current"
        summary="20 vacant"
        activeTab="changes"
        onTabChange={vi.fn()}
        dugoutCount={14}
        onSelectBoard={vi.fn()}
        onStartProposal={vi.fn()}
        canStartProposal
      >
        <PhoneChanges model={null} onAccept={vi.fn()} />
      </PhoneShell>,
    );
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 2, name: 'Changes' })).toBeInTheDocument();

    rerender(
      <PhoneShell
        boards={fixtureBoards}
        activeBoardId="b-spring"
        summary="+4 callings · −3 releases · 20 vacant"
        activeTab="dugout"
        onTabChange={vi.fn()}
        dugoutCount={14}
        onSelectBoard={vi.fn()}
        onStartProposal={vi.fn()}
        canStartProposal
      >
        <PhoneDugout board={data.proposal.board} ward={data.ward} editable onPlaceMember={vi.fn()} />
      </PhoneShell>,
    );
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 2, name: /Dugout/ })).toBeInTheDocument();
  });

  it('T-141 edge case: header with a long proposal name, Live indicator, and Settings link renders all controls cleanly', () => {
    const longName = 'Very long quarterly ward leadership reorganization and youth realignment proposal';
    const longBoards: BoardEntry[] = [
      {
        id: 'b-long',
        kind: 'proposal',
        name: longName,
        status: 'draft',
        importedAt: null,
        changeCount: 3,
        removedCount: 0,
      },
    ];
    renderShell({
      boards: longBoards,
      activeBoardId: 'b-long',
      connectionStatus: 'live',
      settingsHref: '/settings',
      onOpenSettings: vi.fn(),
    });

    expect(screen.getByRole('heading', { level: 1, name: longName })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Live');
    expect(screen.getByRole('link', { name: 'Settings' })).toBeInTheDocument();
  });
});
