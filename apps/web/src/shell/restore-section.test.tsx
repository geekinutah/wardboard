import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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

  it('T-141: shares validation failure, Escape dismissal, and apply flow with SettingsPage restore control', async () => {
    const fetchStub = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: 'invalid_archive' }), {
          status: 422,
          headers: { 'content-type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            summary: {
              createdAt: '2026-10-24T18:00:00Z',
              schemaVersion: 1,
              members: 41,
              proposals: 2,
              users: 3,
              photos: 12,
              hasCurrent: true,
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            summary: {
              createdAt: '2026-10-24T18:00:00Z',
              schemaVersion: 1,
              members: 41,
              proposals: 2,
              users: 3,
              photos: 12,
              hasCurrent: true,
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      );
    vi.stubGlobal('fetch', fetchStub);

    const onRestored = vi.fn();
    render(<RestoreSection onRestored={onRestored} />);

    const fileInput = screen.getByLabelText('Backup file');
    fireEvent.change(fileInput, {
      target: { files: [new File(['bad'], 'bad.txt', { type: 'text/plain' })] },
    });
    expect(await screen.findByRole('alert')).toHaveTextContent('This file is not a WardBoard backup.');

    fireEvent.change(fileInput, {
      target: { files: [new File(['good'], 'ward.backup', { type: 'application/octet-stream' })] },
    });
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Current from Oct 24, 2026')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Replace all data' }));

    await vi.waitFor(() => {
      expect(onRestored).toHaveBeenCalledTimes(1);
    });
  });

  it('B-116: pressing Escape dismisses the restore confirmation dialog when idle and is blocked while apply is in flight', async () => {
    const user = userEvent.setup();
    const validSummary = {
      createdAt: '2026-10-24T18:00:00Z',
      schemaVersion: 1,
      members: 41,
      proposals: 2,
      users: 3,
      photos: 12,
      hasCurrent: true,
    };
    const applyDeferred = Promise.withResolvers<Response>();
    const fetchStub = vi
      .fn<typeof fetch>()
      // 1st dry-run: open dialog to test Escape dismissal while idle
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ summary: validSummary }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      )
      // 2nd dry-run: reopen dialog to test Escape blocked during apply
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ summary: validSummary }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      )
      // apply: held pending until we assert Escape is blocked
      .mockImplementationOnce(() => applyDeferred.promise);
    vi.stubGlobal('fetch', fetchStub);

    const onRestored = vi.fn();
    render(<RestoreSection onRestored={onRestored} />);

    const fileInput = screen.getByLabelText('Backup file');
    fireEvent.change(fileInput, {
      target: { files: [new File(['good-1'], 'ward-1.backup', { type: 'application/octet-stream' })] },
    });
    expect(await screen.findByRole('dialog')).toBeInTheDocument();

    // Idle dialog dismisses on Escape.
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(onRestored).not.toHaveBeenCalled();

    // Reopen dialog and start restore apply (kept in flight).
    fireEvent.change(fileInput, {
      target: { files: [new File(['good-2'], 'ward-2.backup', { type: 'application/octet-stream' })] },
    });
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Replace all data' }));

    expect(within(dialog).getByRole('button', { name: 'Restoring…' })).toBeDisabled();
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeDisabled();

    // Pressing Escape while apply is in flight MUST NOT close the dialog.
    await user.keyboard('{Escape}');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(onRestored).not.toHaveBeenCalled();

    // Complete the apply request; dialog closes and onRestored fires.
    applyDeferred.resolve(
      new Response(JSON.stringify({ restored: true, summary: validSummary }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );

    await waitFor(() => {
      expect(onRestored).toHaveBeenCalledTimes(1);
    });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
