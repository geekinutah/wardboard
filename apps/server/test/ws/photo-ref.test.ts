import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { WebSocket } from 'ws';
import { WebSocket as Socket } from 'ws';
import { afterEach, describe, expect, it } from 'vitest';
import { databasePath, migrate, openDatabase } from '../../src/db/index.ts';
import { createBackup, createPhotoStore, restoreBackup } from '../../src/index.ts';
import { minimalJpeg, minimalPng } from '../photos/fixtures.ts';
import {
  ADMIN,
  EDITOR,
  Inbox,
  asRecord,
  cleanup,
  fixedClock,
  memberNamed,
  openSocket,
  restart,
  seedDraftProposals,
  startSession,
  subscribe,
  type Session,
} from './helpers.ts';

afterEach(cleanup);

const STORED = `${'cd'.repeat(32)}.png`;
const OTHER = `${'ef'.repeat(32)}.jpg`;
const PHOTO_MESSAGE =
  'photoRef must be a 64-character lowercase sha256 hex with a jpg or png extension';

function send(ws: WebSocket, message: unknown): void {
  ws.send(JSON.stringify(message));
}

function wardMember(message: Record<string, unknown>, id: string): Record<string, unknown> {
  return asRecord(asRecord(asRecord(message.ward).members)[id]);
}

async function openInbox(session: Session): Promise<{ ws: WebSocket; inbox: Inbox }> {
  const ws = await openSocket(session);
  return { ws, inbox: new Inbox(ws) };
}

async function startEditor(): Promise<Session> {
  const session = await startSession({
    identity: EDITOR,
    initialAdminLogin: ADMIN.login,
    seed: seedDraftProposals(2),
  });
  const admin = session.access.listUsers().find((user) => user.login === ADMIN.login);
  if (admin === undefined) throw new Error('missing admin');
  expect(session.access.invite(admin.id, EDITOR.login).ok).toBe(true);
  return session;
}

function editorRole(session: Session): string | undefined {
  return session.access.listUsers().find((user) => user.login === EDITOR.login)?.role;
}

describe('photoRef channel', () => {
  it('updateMember sets photoRef for an Editor and broadcasts the ward', async () => {
    const session = await startEditor();
    const [first, second] = session.store.listProposals();
    if (first === undefined || second === undefined) throw new Error('missing proposals');
    const ada = memberNamed(session.store.loadWard(), 'Ada Fictional');
    const before = ada;
    const photos = createPhotoStore(session.dataDir);
    const storedRef = await photos.put(minimalJpeg(), 'jpg');

    const sender = await openInbox(session);
    const other = await openInbox(session);
    await subscribe(sender.ws, sender.inbox, first.boardId);
    await subscribe(other.ws, other.inbox, second.boardId);
    expect(editorRole(session)).toBe('editor');

    const ack = sender.inbox.next();
    const senderWard = sender.inbox.next();
    const otherWard = other.inbox.next();
    send(sender.ws, {
      type: 'updateMember',
      requestId: 'set-photo',
      memberId: ada.id,
      patch: { photoRef: storedRef },
    });

    expect(asRecord(await ack)).toEqual({ type: 'memberUpdated', requestId: 'set-photo' });
    const senderBody = asRecord(await senderWard);
    const otherBody = asRecord(await otherWard);
    expect(senderBody.type).toBe('ward');
    expect(otherBody.type).toBe('ward');
    expect(wardMember(senderBody, ada.id).photoRef).toBe(storedRef);
    expect(wardMember(otherBody, ada.id).photoRef).toBe(storedRef);
    expect(wardMember(otherBody, ada.id).name).toBe(before.name);
    expect(wardMember(otherBody, ada.id).note).toBe(before.note);
    expect(wardMember(otherBody, ada.id).tagIds).toEqual([...before.tagIds]);

    sender.ws.close();
    other.ws.close();
    await sender.inbox.closed();
    await other.inbox.closed();
    await restart(session);
    const reloaded = memberNamed(session.store.loadWard(), 'Ada Fictional');
    expect(reloaded.photoRef).toBe(storedRef);
    expect(reloaded.name).toBe(before.name);
    expect(reloaded.note).toBe(before.note);
    expect(reloaded.tagIds).toEqual([...before.tagIds]);
  });

  it('invalid photoRef and unknown member do not write', async () => {
    const session = await startEditor();
    const ada = memberNamed(session.store.loadWard(), 'Ada Fictional');
    const photos = createPhotoStore(session.dataDir);
    const existingOther = await photos.put(minimalPng(), 'png');
    session.db.prepare('UPDATE members SET photo_ref = ? WHERE id = ?').run(STORED, ada.id);
    expect(session.store.loadWard().members[ada.id]?.photoRef).toBe(STORED);
    const { ws, inbox } = await openInbox(session);

    const bad = inbox.next();
    send(ws, {
      type: 'updateMember',
      requestId: 'bad-photo',
      memberId: ada.id,
      patch: { photoRef: '../x' },
    });
    expect(asRecord(await bad)).toMatchObject({
      type: 'rejected',
      requestId: 'bad-photo',
      code: 'bad_request',
      message: PHOTO_MESSAGE,
    });
    expect(session.store.loadWard().members[ada.id]?.photoRef).toBe(STORED);

    const missing = inbox.next();
    send(ws, {
      type: 'updateMember',
      requestId: 'missing-member',
      memberId: 'missing-member',
      patch: { photoRef: existingOther },
    });
    expect(asRecord(await missing)).toMatchObject({
      type: 'rejected',
      requestId: 'missing-member',
      code: 'not_found',
    });
    expect(session.store.loadWard().members[ada.id]?.photoRef).toBe(STORED);
    expect(ws.readyState).toBe(Socket.OPEN);
  });

  it('revoked session cannot set photoRef', async () => {
    const session = await startSession({
      identity: EDITOR,
      initialAdminLogin: ADMIN.login,
      seed: seedDraftProposals(1),
    });
    const admin = session.access.listUsers().find((user) => user.login === ADMIN.login);
    if (admin === undefined) throw new Error('missing admin');
    const ada = memberNamed(session.store.loadWard(), 'Ada Fictional');
    session.db.prepare('UPDATE members SET photo_ref = ? WHERE id = ?').run(STORED, ada.id);
    expect(session.access.invite(admin.id, EDITOR.login).ok).toBe(true);

    const { ws, inbox } = await openInbox(session);
    const editor = session.access.listUsers().find((user) => user.login === EDITOR.login);
    if (editor === undefined) throw new Error('missing editor');
    expect(session.access.revokeUser(admin.id, editor.id)).toEqual({ ok: true, value: undefined });

    const closed = inbox.closed();
    const pending = inbox.next();
    send(ws, {
      type: 'updateMember',
      requestId: 'revoked-photo',
      memberId: ada.id,
      patch: { photoRef: OTHER },
    });

    expect(asRecord(await pending)).toEqual({ type: 'error', code: 'forbidden' });
    expect(await closed).toBe(4403);
    expect(session.store.loadWard().members[ada.id]?.photoRef).toBe(STORED);
  });

  it('refuses nonexistent photoRef and allows photoRef: null to clear portrait with backup/restore succeeding afterward', async () => {
    const session = await startEditor();
    const ada = memberNamed(session.store.loadWard(), 'Ada Fictional');
    const photos = createPhotoStore(session.dataDir);
    const storedRef = await photos.put(minimalJpeg(), 'jpg');
    const nonexistentRef = `${'de'.repeat(32)}.png`;
    expect(storedRef).not.toBe(nonexistentRef);

    const { ws, inbox } = await openInbox(session);

    // 1. Nonexistent photoRef is refused before persisting
    const missingRefAck = inbox.next();
    send(ws, {
      type: 'updateMember',
      requestId: 'missing-photo',
      memberId: ada.id,
      patch: { photoRef: nonexistentRef },
    });
    expect(asRecord(await missingRefAck)).toMatchObject({
      type: 'rejected',
      requestId: 'missing-photo',
      code: 'not_found',
    });
    expect(session.store.loadWard().members[ada.id]?.photoRef).toBeNull();

    // 2. Existing photoRef succeeds
    const setAck = inbox.next();
    const setWard = inbox.next();
    send(ws, {
      type: 'updateMember',
      requestId: 'set-real-photo',
      memberId: ada.id,
      patch: { photoRef: storedRef },
    });
    expect(asRecord(await setAck)).toEqual({ type: 'memberUpdated', requestId: 'set-real-photo' });
    expect(wardMember(asRecord(await setWard), ada.id).photoRef).toBe(storedRef);

    // 3. Clearing with photoRef: null succeeds and broadcasts ward
    const clearAck = inbox.next();
    const clearWard = inbox.next();
    send(ws, {
      type: 'updateMember',
      requestId: 'clear-photo',
      memberId: ada.id,
      patch: { photoRef: null },
    });
    expect(asRecord(await clearAck)).toEqual({ type: 'memberUpdated', requestId: 'clear-photo' });
    expect(wardMember(asRecord(await clearWard), ada.id).photoRef).toBeNull();
    expect(session.store.loadWard().members[ada.id]?.photoRef).toBeNull();

    ws.close();
    await inbox.closed();
    await restart(session);
    expect(session.store.loadWard().members[ada.id]?.photoRef).toBeNull();

    // 4. Backup + restore succeeds cleanly after clearing portrait
    const archive = await createBackup(session.dataDir, fixedClock);
    const freshRoot = await mkdtemp(path.join(tmpdir(), 'wardboard-photo-clear-restore-'));
    try {
      const freshDir = path.join(freshRoot, 'data');
      await mkdir(freshDir);
      const freshDb = openDatabase(databasePath(freshDir));
      try {
        migrate(freshDb);
        const restored = await restoreBackup(freshDb, freshDir, archive, { mode: 'apply' });
        expect(restored.ok).toBe(true);
      } finally {
        freshDb.close();
      }
    } finally {
      await rm(freshRoot, { recursive: true, force: true });
    }
  });
});
