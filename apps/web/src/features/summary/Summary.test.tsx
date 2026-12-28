import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Board, Member, Proposal, Ward } from '@wardboard/core';
import * as csvModule from './csv.ts';
import { buildBoard, buildProposal, buildWard, type OrgSpec } from './fixtures.ts';
import { Summary, type SummaryProps } from './Summary.tsx';

vi.mock('./csv.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./csv.ts')>();
  return {
    ...actual,
    summaryCsv: vi.fn(actual.summaryCsv),
  };
});

function memberByName(ward: Ward, name: string): Member {
  const member = Object.values(ward.members).find((m) => m.name === name);
  if (member === undefined) {
    throw new Error(`no member named ${name}`);
  }
  return member;
}

/** A structural ward copy with `name`'s member given a non-null `removedDate`. */
function wardWithRemovedMember(ward: Ward, name: string, removedDate = '2026-10-24'): Ward {
  const member = memberByName(ward, name);
  return {
    ...ward,
    members: { ...ward.members, [member.id]: { ...member, removedDate } },
  };
}

interface Scenario {
  readonly ward: Ward;
  readonly current: Board;
  readonly proposal: Proposal;
}

/** A ward, a Current, and a proposal with nothing changed and nothing removed. */
function quietScenario(): Scenario {
  const spec: OrgSpec[] = [
    {
      name: 'Alpha',
      groups: [
        {
          name: 'Alpha Group',
          assignments: [
            { title: 'Alpha One', type: 'single', occupants: ['Ann Alpha'] },
            { title: 'Alpha Two', type: 'list', occupants: ['Bob Beta', 'Cid C'] },
          ],
        },
      ],
    },
  ];
  const ward = buildWard(['Ann Alpha', 'Bob Beta', 'Cid C']);
  const current = buildBoard(spec, { kind: 'current', id: 'b-current' }, ward);
  const baseline = buildBoard(spec, { kind: 'baseline', id: 'b-baseline' }, ward);
  const board = buildBoard(spec, { kind: 'proposal', id: 'b-board' }, ward);
  const proposal = buildProposal(baseline, board, ward, { name: 'Spring adjustments' });
  return { ward, current, proposal };
}

/**
 * Current re-imported since the baseline: three slots of Alpha One removed
 * (one held, two vacant in the proposal) and a new two-slot Alpha New added,
 * and Ann removed from the ward. Ann holds Alpha One and Alpha Extra on the
 * proposal board. Alpha Extra stays on Current (vacant) so it is a placement
 * change, not a position removal. Total: six differences.
 */
function divergedScenario(): Scenario {
  const baseSpec: OrgSpec[] = [
    {
      name: 'Alpha',
      groups: [
        {
          name: 'Alpha Group',
          assignments: [
            { title: 'Alpha One', type: 'list', occupants: ['Ann Alpha', 'Bob Beta', null, null] },
            { title: 'Alpha Extra', type: 'single', occupants: ['Ann Alpha'] },
          ],
        },
      ],
    },
    {
      name: 'Beta',
      groups: [
        {
          name: 'Beta Group',
          assignments: [{ title: 'Beta One', type: 'list', occupants: ['Cid C', null] }],
        },
      ],
    },
  ];
  // The new Alpha New slots live in their own org so their lineages cannot
  // collide with the baseline's Alpha Extra lineage.
  const currentSpec: OrgSpec[] = [
    {
      name: 'Alpha',
      groups: [
        {
          name: 'Alpha Group',
          assignments: [
            { title: 'Alpha One', type: 'list', occupants: ['Ann Alpha'] },
            // Kept on Current so only the three Alpha One slots diverge.
            { title: 'Alpha Extra', type: 'single', occupants: [null] },
          ],
        },
      ],
    },
    {
      name: 'Beta',
      groups: [
        {
          name: 'Beta Group',
          assignments: [{ title: 'Beta One', type: 'list', occupants: ['Cid C', null] }],
        },
      ],
    },
    {
      name: 'Gamma',
      groups: [
        {
          name: 'Gamma Group',
          assignments: [{ title: 'Alpha New', type: 'list', occupants: ['Dora D', 'Eve E'] }],
        },
      ],
    },
  ];
  const ward = buildWard(['Ann Alpha', 'Bob Beta', 'Cid C', 'Dora D', 'Eve E']);
  const current = buildBoard(currentSpec, { kind: 'current', id: 'b-current' }, ward);
  const baseline = buildBoard(baseSpec, { kind: 'baseline', id: 'b-baseline' }, ward);
  const board = buildBoard(baseSpec, { kind: 'proposal', id: 'b-board' }, ward);
  const proposal = buildProposal(baseline, board, ward, { name: 'Spring adjustments' });
  return { ward, current, proposal };
}

/**
 * One calling (Dann, a dugout member, into Beta One), one release (Ann, from
 * Alpha One), one added position, one trimmed position, two vacancies. Ann
 * appears only in the release so her name renders exactly once.
 */
function cardedScenario(): Scenario {
  const baseSpec: OrgSpec[] = [
    {
      name: 'Alpha',
      groups: [
        {
          name: 'Alpha Group',
          assignments: [
            { title: 'Alpha One', type: 'single', occupants: ['Ann Alpha'] },
            { title: 'Alpha Two', type: 'single', occupants: ['Bob Beta'] },
          ],
        },
      ],
    },
    {
      name: 'Beta',
      groups: [
        { name: 'Beta Group', assignments: [{ title: 'Beta One', type: 'list', occupants: ['Cid C', null] }] },
      ],
    },
    {
      name: 'Gamma',
      groups: [{ name: 'Gamma Group', assignments: [{ title: 'Gamma One', type: 'single', occupants: [null] }] }],
    },
  ];
  const proposalSpec: OrgSpec[] = [
    {
      name: 'Alpha',
      groups: [
        {
          name: 'Alpha Group',
          assignments: [
            { title: 'Alpha One', type: 'single', occupants: [null] },
            { title: 'Alpha Two', type: 'single', occupants: ['Bob Beta'] },
            { title: 'Alpha Three', type: 'single', occupants: [null] },
          ],
        },
      ],
    },
    {
      name: 'Beta',
      groups: [
        { name: 'Beta Group', assignments: [{ title: 'Beta One', type: 'list', occupants: ['Cid C', 'Dann Delta'] }] },
      ],
    },
  ];
  const ward = buildWard(['Ann Alpha', 'Bob Beta', 'Cid C', 'Dann Delta']);
  const current = buildBoard(baseSpec, { kind: 'current', id: 'b-current' }, ward);
  const baseline = buildBoard(baseSpec, { kind: 'baseline', id: 'b-baseline' }, ward);
  const board = buildBoard(proposalSpec, { kind: 'proposal', id: 'b-board' }, ward);
  const proposal = buildProposal(baseline, board, ward, { name: 'Spring adjustments' });
  return { ward, current, proposal };
}

function summaryProps(scenario: Scenario, overrides: Partial<SummaryProps> = {}): SummaryProps {
  return {
    proposal: scenario.proposal,
    current: scenario.current,
    ward: scenario.ward,
    importedAt: '2026-10-24T12:00:00Z',
    onExit: () => undefined,
    ...overrides,
  };
}

describe('Summary', () => {
  it('divergence hidden when total 0', () => {
    const scenario = quietScenario();
    render(<Summary {...summaryProps(scenario)} />);

    expect(screen.queryByRole('heading', { name: /Current changed since this baseline/u })).toBeNull();
    expect(screen.queryByText(/this proposal is unchanged/u)).toBeNull();
  });

  it('header: name, baseline-captured subtitle with formatted date, back button, Download CSV', () => {
    const scenario = quietScenario();
    render(<Summary {...summaryProps(scenario)} />);

    expect(screen.getByRole('heading', { level: 1, name: 'Spring adjustments' })).toBeInTheDocument();
    expect(screen.getByText('PROPOSAL SUMMARY')).toBeInTheDocument();
    expect(
      screen.getByText('Compared with baseline captured Oct 19, 2026 · net changes only'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Back to board/u })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download CSV' })).toBeInTheDocument();
  });

  it('divergence heading count, three details groups with singular/plural counts, line notes', () => {
    const scenario = divergedScenario();
    const diverged = render(
      <Summary {...summaryProps(scenario, { ward: wardWithRemovedMember(scenario.ward, 'Ann Alpha') })} />,
    );

    const region = screen.getByRole('region', { name: 'Current changed since this baseline · 6 differences' });
    expect(within(region).getByText('Current changed since this baseline · 6 differences')).toBeInTheDocument();
    expect(within(region).getByText('Oct 24, 2026 · this proposal is unchanged')).toBeInTheDocument();

    const summaries = region.querySelectorAll('details > summary');
    expect(summaries).toHaveLength(3);
    expect(Array.from(summaries).map((s) => s.textContent)).toEqual([
      '+Positions added to Current2 positions',
      '−Positions removed from Current3 positions',
      '−Ward member removed1 person',
    ]);
    expect(screen.getAllByText('Not in this proposal')).toHaveLength(2);
    expect(screen.getAllByText('Still vacant in this proposal')).toHaveLength(2);
    expect(screen.getAllByText('Held in this proposal by Bob Beta')).toHaveLength(1);
    expect(screen.getAllByText('Proposed here as Alpha · Alpha One')).toHaveLength(1);
    expect(screen.getAllByText('Proposed here as Alpha · Alpha Extra')).toHaveLength(1);

    // Singular counts on a one-each divergence.
    const baseSpec: OrgSpec[] = [
      {
        name: 'Alpha',
        groups: [
          {
            name: 'Alpha Group',
            assignments: [{ title: 'Alpha One', type: 'list', occupants: ['Ann Alpha', 'Bob Beta', null, null] }],
          },
        ],
      },
    ];
    const singularCurrentSpec: OrgSpec[] = [
      {
        name: 'Alpha',
        groups: [
          {
            name: 'Alpha Group',
            assignments: [
              { title: 'Alpha One', type: 'list', occupants: ['Ann Alpha', 'Bob Beta', null] },
              { title: 'Alpha New', type: 'list', occupants: ['Dora D'] },
            ],
          },
        ],
      },
    ];
    const ward = buildWard(['Ann Alpha', 'Bob Beta', 'Dora D']);
    const current = buildBoard(singularCurrentSpec, { kind: 'current', id: 'b-current' }, ward);
    const baseline = buildBoard(baseSpec, { kind: 'baseline', id: 'b-baseline' }, ward);
    const board = buildBoard(baseSpec, { kind: 'proposal', id: 'b-board' }, ward);
    const proposal = buildProposal(baseline, board, ward, { name: 'Spring adjustments' });

    // Unmount the first page: both pages share the summary's fixed element
    // ids, and a second mounted page would steal the first one's heading.
    diverged.unmount();
    render(
      <Summary
        {...summaryProps(
          { ward, current, proposal },
          { ward: wardWithRemovedMember(ward, 'Ann Alpha') },
        )}
      />,
    );

    const singularRegion = screen.getByRole('region', { name: 'Current changed since this baseline · 3 differences' });
    const singularSummaries = singularRegion.querySelectorAll('details > summary');
    expect(Array.from(singularSummaries).map((s) => s.textContent)).toEqual([
      '+Positions added to Current1 position',
      '−Positions removed from Current1 position',
      '−Ward member removed1 person',
    ]);
  });

  it('importedAt null omits the date fragment but the section still renders', () => {
    const scenario = divergedScenario();
    const ward = wardWithRemovedMember(scenario.ward, 'Ann Alpha');
    const { rerender } = render(<Summary {...summaryProps(scenario, { ward })} />);

    // With an importedAt the note carries the date.
    expect(screen.getByText('Oct 24, 2026 · this proposal is unchanged')).toBeInTheDocument();

    rerender(<Summary {...summaryProps(scenario, { ward, importedAt: null })} />);
    const region = screen.getByRole('region', { name: 'Current changed since this baseline · 6 differences' });
    expect(within(region).getByText('this proposal is unchanged')).toBeInTheDocument();
    expect(region.textContent).not.toContain('Oct 24, 2026');
  });

  it('rationale section only when present', () => {
    const scenario = quietScenario();
    const { rerender } = render(
      <Summary {...summaryProps(scenario, { proposal: { ...scenario.proposal, rationale: null } })} />,
    );
    expect(screen.queryByText('Rationale')).toBeNull();

    rerender(
      <Summary
        {...summaryProps(scenario, { proposal: { ...scenario.proposal, rationale: 'Fill the teaching gaps.' } })}
      />,
    );
    expect(screen.getByText('Rationale')).toBeInTheDocument();
    expect(screen.getByText('Fill the teaching gaps.')).toBeInTheDocument();

    rerender(
      <Summary {...summaryProps(scenario, { proposal: { ...scenario.proposal, rationale: '   ' } })} />,
    );
    expect(screen.queryByText('Rationale')).toBeNull();
  });

  it('four cards with counts; zero-count card renders the None line', () => {
    const scenario = cardedScenario();
    const { rerender } = render(<Summary {...summaryProps(scenario)} />);

    expect(screen.getByText('+ Suggested callings · 1')).toBeInTheDocument();
    expect(screen.getByText('− Suggested releases · 1')).toBeInTheDocument();
    expect(screen.getByText('Position changes · 2')).toBeInTheDocument();
    expect(screen.getByText('Remaining vacancies · 2')).toBeInTheDocument();
    expect(screen.getByText('Ann Alpha')).toBeInTheDocument();
    expect(screen.getByText('Beta · Beta One')).toBeInTheDocument();
    expect(screen.getByText('Added')).toBeInTheDocument();
    expect(screen.getByText('Alpha · Alpha Three')).toBeInTheDocument();
    expect(screen.getByText('Trimmed')).toBeInTheDocument();
    expect(screen.getByText('Gamma · Gamma One')).toBeInTheDocument();
    expect(screen.getByText('Alpha One, Alpha Three')).toBeInTheDocument();
    expect(screen.queryByText('None')).toBeNull();

    const quiet = quietScenario();
    rerender(<Summary {...summaryProps(quiet)} />);
    expect(screen.getByText('+ Suggested callings · 0')).toBeInTheDocument();
    expect(screen.getByText('− Suggested releases · 0')).toBeInTheDocument();
    expect(screen.getByText('Position changes · 0')).toBeInTheDocument();
    expect(screen.getByText('Remaining vacancies · 0')).toBeInTheDocument();
    expect(screen.getAllByText('None')).toHaveLength(4);
  });

  it('B-104: Download CSV defers URL.revokeObjectURL so Safari/WebKit downloads do not abort', () => {
    vi.useFakeTimers();
    const createSpy = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test-csv');
    const revokeSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    try {
      const scenario = quietScenario();
      render(<Summary {...summaryProps(scenario)} />);

      fireEvent.click(screen.getByRole('button', { name: 'Download CSV' }));

      expect(createSpy).toHaveBeenCalledTimes(1);
      expect(clickSpy).toHaveBeenCalledTimes(1);
      // Must NOT revoke synchronously right after click().
      expect(revokeSpy).not.toHaveBeenCalled();

      vi.advanceTimersByTime(1000);
      expect(revokeSpy).toHaveBeenCalledWith('blob:test-csv');
    } finally {
      createSpy.mockRestore();
      revokeSpy.mockRestore();
      clickSpy.mockRestore();
      vi.useRealTimers();
    }
  });

  it('B-033: collapsed vacancies row and divergence heading use singular/plural grammar', () => {
    const buildCollapsed = (tailVacanciesPerOrg: readonly number[]): Scenario => {
      const names = ['One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven'];
      const spec: OrgSpec[] = [
        ...names.slice(0, 5).map(
          (name): OrgSpec => ({
            name,
            groups: [{ name: `${name} Group`, assignments: [{ title: `${name} Seat`, type: 'list', occupants: [null] }] }],
          }),
        ),
        ...tailVacanciesPerOrg.map(
          (count, idx): OrgSpec => ({
            name: names[5 + idx] ?? `Extra ${String(idx)}`,
            groups: [
              {
                name: `Extra Group ${String(idx)}`,
                assignments: [{ title: `Seat ${String(idx)}`, type: 'list', occupants: Array.from({ length: count }, () => null) }],
              },
            ],
          }),
        ),
      ];
      const ward = buildWard(['Ann Alpha']);
      const current = buildBoard(spec, { kind: 'current', id: 'b-current' }, ward);
      const baseline = buildBoard(spec, { kind: 'baseline', id: 'b-baseline' }, ward);
      const board = buildBoard(spec, { kind: 'proposal', id: 'b-board' }, ward);
      const proposal = buildProposal(baseline, board, ward, { name: 'Spring adjustments' });
      return { ward, current, proposal };
    };

    const { rerender } = render(<Summary {...summaryProps(buildCollapsed([1]))} />);
    expect(screen.getByText('1 position across 1 group')).toBeInTheDocument();

    rerender(<Summary {...summaryProps(buildCollapsed([2]))} />);
    expect(screen.getByText('2 positions across 1 group')).toBeInTheDocument();

    rerender(<Summary {...summaryProps(buildCollapsed([1, 2]))} />);
    expect(screen.getByText('3 positions across 2 groups')).toBeInTheDocument();

    // Singular divergence heading ("1 difference").
    const quiet = quietScenario();
    const removedWard = wardWithRemovedMember(quiet.ward, 'Ann Alpha');
    rerender(<Summary {...summaryProps(quiet, { ward: removedWard })} />);
    expect(screen.getByRole('heading', { name: 'Current changed since this baseline · 1 difference' })).toBeInTheDocument();
  });

  it('B-105: summaryCsv is computed lazily on Download CSV click, not on render', () => {
    const csvSpy = vi.mocked(csvModule.summaryCsv);
    csvSpy.mockClear();
    const createSpy = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:lazy-csv');
    const revokeSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    try {
      const scenario = quietScenario();
      render(<Summary {...summaryProps(scenario)} />);
      expect(csvSpy).not.toHaveBeenCalled();

      fireEvent.click(screen.getByRole('button', { name: 'Download CSV' }));
      expect(csvSpy).toHaveBeenCalledTimes(1);
    } finally {
      createSpy.mockRestore();
      revokeSpy.mockRestore();
      clickSpy.mockRestore();
    }
  });
});
