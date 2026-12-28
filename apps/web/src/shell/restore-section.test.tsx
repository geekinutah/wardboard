import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RestoreSection } from './RestoreSection.tsx';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('RestoreSection', () => {
  it('B-104: invalid createdAt date in backup summary falls back cleanly without throwing RangeError and uses unique dialog id', async () => {
    const fetchStub = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            summary: {
              createdAt: 'not-a-valid-date',
              schemaVersion: 1,
              members: 12,
              proposals: 2,
              users: 1,
              photos: 0,
              hasCurrent: true,
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      ),
    );
    vi.stubGlobal('fetch', fetchStub);

    render(<RestoreSection onRestored={vi.fn()} />);

    const fileInput = screen.getByLabelText('Backup file');
    const file = new File(['fictional backup'], 'ward.backup', { type: 'application/octet-stream' });
    fireEvent.change(fileInput, { target: { files: [file] } });

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Current board')).toBeInTheDocument();
    const labelledBy = dialog.getAttribute('aria-labelledby');
    expect(labelledBy).toBeTruthy();
    expect(labelledBy).not.toBe('restore-confirm-dialog-title');
    if (labelledBy === null) throw new Error('missing aria-labelledby');
    expect(document.getElementById(labelledBy)).toHaveTextContent('Restore ward.backup?');
  });
});
