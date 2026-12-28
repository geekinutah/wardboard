import { type DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { migrate, openDatabase } from '../../src/db/index.ts';

const NOW = '2026-04-01T00:00:00.000Z';
const FORBIDDEN_MEMBER_COLUMN = /email|phone|address|birth|age|record|mrn|church_id/i;

const BOARD_TABLES = [
  'board_groups',
  'calling_groups',
  'calling_assignments',
  'positions',
  'placements',
  'oversight',
  'calling_tags',
  'calling_affinities',
  'dugout_inclusions',
  'approvals',
] as const;

const databases: DatabaseSync[] = [];

afterEach(() => {
  for (const db of databases.splice(0)) {
    db.close();
  }
});

function memoryDb(): DatabaseSync {
  const db = openDatabase(':memory:');
  databases.push(db);
  return db;
}

function tableNames(db: DatabaseSync): string[] {
  return db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
    )
    .all()
    .map((row) => {
      const name = row['name'];
      if (typeof name !== 'string') throw new Error('sqlite_master.name is not text');
      return name;
    });
}

function migratedDb(): DatabaseSync {
  const db = memoryDb();
  migrate(db);
  expect(tableNames(db)).toContain('members');
  return db;
}

function insertMember(db: DatabaseSync, id: string, name: string, note: string | null = null): void {
  db.prepare(
    `INSERT INTO members (id, name, category, note, created_at, updated_at)
     VALUES (?, ?, 'adult', ?, ?, ?)`,
  ).run(id, name, note, NOW, NOW);
}

function insertUser(db: DatabaseSync, id: string): void {
  db.prepare(
    `INSERT INTO users (id, login, display_name, role, created_at)
     VALUES (?, ?, ?, 'admin', ?)`,
  ).run(id, `${id}.login`, 'Ada Example', NOW);
}

function insertTag(db: DatabaseSync, id: string, name: string): void {
  db.prepare('INSERT INTO tags (id, name) VALUES (?, ?)').run(id, name);
}

function insertCurrent(db: DatabaseSync, id: string): void {
  db.prepare(
    `INSERT INTO boards (id, kind, name, import_version, created_at, updated_at)
     VALUES (?, 'current', ?, '2026-04-01', ?, ?)`,
  ).run(id, id, NOW, NOW);
}

function insertBaseline(db: DatabaseSync, id: string): void {
  db.prepare(
    `INSERT INTO boards (id, kind, name, created_at, updated_at) VALUES (?, 'baseline', ?, ?, ?)`,
  ).run(id, id, NOW, NOW);
}

function insertProposal(db: DatabaseSync, id: string, baselineId: string): void {
  db.prepare(
    `INSERT INTO boards (
       id, kind, name, status, rationale, tab_order, baseline_board_id, created_at, updated_at
     ) VALUES (?, 'proposal', ?, 'draft', 'Fictional rationale', 1, ?, ?, ?)`,
  ).run(id, id, baselineId, NOW, NOW);
}

type Structure = {
  singleAssignmentId: string;
  listAssignmentId: string;
  singlePositionId: string;
  listPositionId: string;
  vacantPositionId: string;
  callingGroupId: string;
};

function insertStructure(
  db: DatabaseSync,
  boardId: string,
  memberId: string,
  userId: string,
  tagId: string,
): Structure {
  const groupId = `${boardId}-group`;
  const callingGroupId = `${boardId}-calling-group`;
  const nestedGroupId = `${boardId}-nested-group`;
  const singleAssignmentId = `${boardId}-single`;
  const listAssignmentId = `${boardId}-list`;
  const singlePositionId = `${boardId}-single-position`;
  const listPositionId = `${boardId}-list-position`;
  const vacantPositionId = `${boardId}-vacant-position`;

  db.prepare(
    `INSERT INTO board_groups (id, board_id, name, sort_order, visible)
     VALUES (?, ?, 'Relief Society', 0, 1)`,
  ).run(groupId, boardId);
  db.prepare(
    `INSERT INTO calling_groups (id, board_id, board_group_id, name, sort_order)
     VALUES (?, ?, ?, 'Presidency', 0)`,
  ).run(callingGroupId, boardId, groupId);
  db.prepare(
    `INSERT INTO calling_groups (id, board_id, parent_calling_group_id, name, sort_order)
     VALUES (?, ?, ?, 'Teachers class', 1)`,
  ).run(nestedGroupId, boardId, callingGroupId);
  db.prepare(
    `INSERT INTO calling_assignments (
       id, board_id, calling_group_id, title, type, sort_order, enabled, prominence, origin
     ) VALUES (?, ?, ?, 'President', 'single', 0, 1, 1, 'standard')`,
  ).run(singleAssignmentId, boardId, callingGroupId);
  db.prepare(
    `INSERT INTO calling_assignments (
       id, board_id, calling_group_id, title, type, sort_order, enabled, prominence, origin
     ) VALUES (?, ?, ?, 'Teachers', 'list', 1, 1, 0, 'custom')`,
  ).run(listAssignmentId, boardId, nestedGroupId);
  db.prepare(
    `INSERT INTO positions (id, board_id, assignment_id, lineage_id, sort_order)
     VALUES (?, ?, ?, 'lineage-president', 0)`,
  ).run(singlePositionId, boardId, singleAssignmentId);
  db.prepare(
    `INSERT INTO positions (id, board_id, assignment_id, lineage_id, sort_order)
     VALUES (?, ?, ?, 'lineage-teacher', 0)`,
  ).run(listPositionId, boardId, listAssignmentId);
  db.prepare(
    `INSERT INTO positions (id, board_id, assignment_id, lineage_id, sort_order)
     VALUES (?, ?, ?, 'lineage-teacher-vacant', 1)`,
  ).run(vacantPositionId, boardId, listAssignmentId);
  db.prepare(
    `INSERT INTO placements (id, board_id, position_id, assignment_id, member_id)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(`${boardId}-placement`, boardId, singlePositionId, singleAssignmentId, memberId);
  db.prepare(
    `INSERT INTO oversight (id, board_id, position_id, target_board_group_id, fixed)
     VALUES (?, ?, ?, ?, 1)`,
  ).run(`${boardId}-oversight`, boardId, singlePositionId, groupId);
  db.prepare(
    'INSERT INTO calling_tags (board_id, assignment_id, tag_id) VALUES (?, ?, ?)',
  ).run(boardId, singleAssignmentId, tagId);
  db.prepare(
    'INSERT INTO calling_affinities (board_id, assignment_id, tag_id) VALUES (?, ?, ?)',
  ).run(boardId, listAssignmentId, tagId);
  db.prepare('INSERT INTO dugout_inclusions (board_id, member_id) VALUES (?, ?)').run(
    boardId,
    memberId,
  );
  db.prepare(
    `INSERT INTO approvals (
       id, board_id, member_id, position_id, approver_user_id, approved_at
     ) VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(`${boardId}-approval`, boardId, memberId, singlePositionId, userId, NOW);

  return {
    singleAssignmentId,
    listAssignmentId,
    singlePositionId,
    listPositionId,
    vacantPositionId,
    callingGroupId,
  };
}

function countByBoard(db: DatabaseSync, table: string, boardId: string): number {
  const row = db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE board_id = ?`).get(boardId);
  const count = row?.['n'];
  if (typeof count !== 'number') throw new Error(`count failed for ${table}`);
  return count;
}

function snapshot(db: DatabaseSync, boardId: string): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const table of BOARD_TABLES) {
    counts[table] = countByBoard(db, table, boardId);
  }
  return counts;
}

function boardKind(db: DatabaseSync, id: string): string | undefined {
  const kind = db.prepare('SELECT kind FROM boards WHERE id = ?').get(id)?.['kind'];
  return typeof kind === 'string' ? kind : undefined;
}

describe('schema', () => {
  it('members table has no disallowed columns', () => {
    const db = migratedDb();
    const columns = db.prepare('PRAGMA table_info(members)').all();
    const names = columns.map((column) => {
      const name = column['name'];
      if (typeof name !== 'string') throw new Error('table_info.name is not text');
      return name;
    });

    expect(names).toEqual(
      expect.arrayContaining([
        'id',
        'name',
        'photo_ref',
        'category',
        'gender',
        'note',
        'needs_approval',
        'removed_date',
      ]),
    );
    expect(names.length).toBeGreaterThan(0);
    for (const name of names) {
      expect(name).not.toMatch(FORBIDDEN_MEMBER_COLUMN);
    }
  });

  it('a position holds at most one placement', () => {
    const db = migratedDb();
    insertMember(db, 'member-ada', 'Ada Example');
    insertMember(db, 'member-bea', 'Bea Example');
    insertUser(db, 'user-ada');
    insertTag(db, 'tag-weekday', 'Weekday');
    insertCurrent(db, 'current');
    const structure = insertStructure(db, 'current', 'member-ada', 'user-ada', 'tag-weekday');

    expect(() => {
      db.prepare(
        `INSERT INTO placements (id, board_id, position_id, assignment_id, member_id)
         VALUES ('placement-extra', 'current', ?, ?, 'member-bea')`,
      ).run(structure.singlePositionId, structure.singleAssignmentId);
    }).toThrow(/UNIQUE constraint failed: placements.position_id/);
    expect(
      db.prepare('SELECT COUNT(*) AS n FROM placements WHERE position_id = ?').get(
        structure.singlePositionId,
      )?.['n'],
    ).toBe(1);
  });

  it('a member may hold several different positions', () => {
    const db = migratedDb();
    insertMember(db, 'member-ada', 'Ada Example');
    insertUser(db, 'user-ada');
    insertTag(db, 'tag-weekday', 'Weekday');
    insertCurrent(db, 'current');
    const structure = insertStructure(db, 'current', 'member-ada', 'user-ada', 'tag-weekday');

    db.prepare(
      `INSERT INTO placements (id, board_id, position_id, assignment_id, member_id)
       VALUES ('placement-list', 'current', ?, ?, 'member-ada')`,
    ).run(structure.listPositionId, structure.listAssignmentId);

    const rows = db
      .prepare('SELECT position_id FROM placements WHERE member_id = ? ORDER BY position_id')
      .all('member-ada');
    expect(rows.map((row) => row['position_id'])).toEqual(
      [structure.listPositionId, structure.singlePositionId].sort(),
    );
  });

  it('deleting a board cascades to its structures only', () => {
    const db = migratedDb();
    insertMember(db, 'member-ada', 'Ada Example');
    insertUser(db, 'user-ada');
    insertTag(db, 'tag-weekday', 'Weekday');
    insertCurrent(db, 'current');
    insertBaseline(db, 'baseline-a');
    insertBaseline(db, 'baseline-b');
    insertProposal(db, 'proposal-a', 'baseline-a');
    insertProposal(db, 'proposal-b', 'baseline-b');
    insertStructure(db, 'current', 'member-ada', 'user-ada', 'tag-weekday');
    const proposalA = insertStructure(db, 'proposal-a', 'member-ada', 'user-ada', 'tag-weekday');
    insertStructure(db, 'proposal-b', 'member-ada', 'user-ada', 'tag-weekday');

    expect(() => {
      db.prepare(
        `INSERT INTO placements (id, board_id, position_id, assignment_id, member_id)
         VALUES ('placement-cross', 'proposal-b', ?, ?, 'member-ada')`,
      ).run(proposalA.vacantPositionId, 'proposal-b-list');
    }).toThrow(/FOREIGN KEY constraint failed/);

    const beforeCurrent = snapshot(db, 'current');
    const beforeB = snapshot(db, 'proposal-b');
    for (const table of BOARD_TABLES) {
      expect(beforeCurrent[table], table).toBeGreaterThan(0);
      expect(beforeB[table], table).toBeGreaterThan(0);
    }

    db.prepare("DELETE FROM boards WHERE id = 'proposal-a'").run();

    for (const table of BOARD_TABLES) {
      expect(countByBoard(db, table, 'proposal-a'), table).toBe(0);
    }
    expect(snapshot(db, 'current')).toEqual(beforeCurrent);
    expect(snapshot(db, 'proposal-b')).toEqual(beforeB);
    expect(boardKind(db, 'proposal-a')).toBeUndefined();
    expect(boardKind(db, 'current')).toBe('current');
    expect(boardKind(db, 'proposal-b')).toBe('proposal');
    expect(boardKind(db, 'baseline-a')).toBe('baseline');
    expect(boardKind(db, 'baseline-b')).toBe('baseline');
    expect(db.prepare("SELECT name FROM members WHERE id = 'member-ada'").get()?.['name']).toBe(
      'Ada Example',
    );
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  });

  it('only one current board', () => {
    const db = migratedDb();
    insertBaseline(db, 'baseline-a');
    insertBaseline(db, 'baseline-b');
    insertProposal(db, 'proposal-a', 'baseline-a');
    insertProposal(db, 'proposal-b', 'baseline-b');
    insertCurrent(db, 'current');

    expect(() => {
      insertCurrent(db, 'current-2');
    }).toThrow(/UNIQUE constraint failed/);
    expect(
      db.prepare("SELECT COUNT(*) AS n FROM boards WHERE kind = 'current'").get()?.['n'],
    ).toBe(1);
    expect(
      db.prepare("SELECT COUNT(*) AS n FROM boards WHERE kind = 'proposal'").get()?.['n'],
    ).toBe(2);
  });

  it('proposal status is draft or accepted', () => {
    const db = migratedDb();
    insertBaseline(db, 'baseline-a');
    db.prepare(
      `INSERT INTO boards (
         id, kind, name, status, baseline_board_id, created_at, updated_at
       ) VALUES ('proposal-draft', 'proposal', 'Draft', 'draft', 'baseline-a', ?, ?)`,
    ).run(NOW, NOW);
    db.prepare(
      `INSERT INTO boards (
         id, kind, name, status, baseline_board_id, created_at, updated_at
       ) VALUES ('proposal-accepted', 'proposal', 'Accepted', 'accepted', 'baseline-a', ?, ?)`,
    ).run(NOW, NOW);

    expect(() => {
      db.prepare(
        `INSERT INTO boards (
           id, kind, name, baseline_board_id, created_at, updated_at
         ) VALUES ('proposal-null', 'proposal', 'Missing status', 'baseline-a', ?, ?)`,
      ).run(NOW, NOW);
    }).toThrow(/CHECK constraint failed/);

    expect(db.prepare("SELECT status FROM boards WHERE id = 'proposal-draft'").get()?.['status']).toBe(
      'draft',
    );
    expect(
      db.prepare("SELECT status FROM boards WHERE id = 'proposal-accepted'").get()?.['status'],
    ).toBe('accepted');
    expect(db.prepare("SELECT id FROM boards WHERE id = 'proposal-null'").get()).toBeUndefined();
  });

  it('assignment type and origin are constrained', () => {
    const db = migratedDb();
    insertMember(db, 'member-ada', 'Ada Example');
    insertUser(db, 'user-ada');
    insertTag(db, 'tag-weekday', 'Weekday');
    insertCurrent(db, 'current');
    const structure = insertStructure(db, 'current', 'member-ada', 'user-ada', 'tag-weekday');

    expect(() => {
      db.prepare(
        `INSERT INTO calling_assignments (
           id, board_id, calling_group_id, title, type, sort_order, enabled, prominence, origin
         ) VALUES ('bad-type', 'current', ?, 'Clerk', 'triple', 2, 1, 0, 'standard')`,
      ).run(structure.callingGroupId);
    }).toThrow(/CHECK constraint failed/);
    expect(() => {
      db.prepare(
        `INSERT INTO calling_assignments (
           id, board_id, calling_group_id, title, type, sort_order, enabled, prominence, origin
         ) VALUES ('bad-origin', 'current', ?, 'Clerk', 'single', 3, 1, 0, 'x')`,
      ).run(structure.callingGroupId);
    }).toThrow(/CHECK constraint failed/);
    expect(
      db.prepare("SELECT COUNT(*) AS n FROM calling_assignments WHERE id IN ('bad-type', 'bad-origin')").get()
        ?.['n'],
    ).toBe(0);
  });

  it('member note length is bounded', () => {
    const db = migratedDb();
    const accepted = 'a'.repeat(280);
    insertMember(db, 'note-ok', 'Ada Example', accepted);

    expect(() => {
      insertMember(db, 'note-long', 'Bea Example', 'a'.repeat(281));
    }).toThrow(/CHECK constraint failed/);
    expect(db.prepare("SELECT note FROM members WHERE id = 'note-ok'").get()?.['note']).toBe(
      accepted,
    );
    expect(db.prepare("SELECT id FROM members WHERE id = 'note-long'").get()).toBeUndefined();
  });

  it('foreign keys are enforced', () => {
    const db = migratedDb();
    insertMember(db, 'member-ada', 'Ada Example');
    insertUser(db, 'user-ada');
    insertTag(db, 'tag-weekday', 'Weekday');
    insertCurrent(db, 'current');
    const structure = insertStructure(db, 'current', 'member-ada', 'user-ada', 'tag-weekday');

    expect(() => {
      db.prepare(
        `INSERT INTO placements (id, board_id, position_id, assignment_id, member_id)
         VALUES ('placement-missing', 'current', ?, ?, 'missing-member')`,
      ).run(structure.vacantPositionId, structure.listAssignmentId);
    }).toThrow(/FOREIGN KEY constraint failed/);
    expect(
      db.prepare("SELECT id FROM placements WHERE id = 'placement-missing'").get(),
    ).toBeUndefined();
  });

  it('dugout inclusion is unique per board and member', () => {
    const db = migratedDb();
    insertMember(db, 'member-ada', 'Ada Example');
    insertCurrent(db, 'current');
    db.prepare(
      "INSERT INTO dugout_inclusions (board_id, member_id) VALUES ('current', 'member-ada')",
    ).run();

    expect(() => {
      db.prepare(
        "INSERT INTO dugout_inclusions (board_id, member_id) VALUES ('current', 'member-ada')",
      ).run();
    }).toThrow(/UNIQUE constraint failed: dugout_inclusions.board_id, dugout_inclusions.member_id/);
    expect(
      db.prepare("SELECT COUNT(*) AS n FROM dugout_inclusions WHERE board_id = 'current'").get()?.[
        'n'
      ],
    ).toBe(1);
  });

  it('migration 004: removed_date accepts valid leap day 2024-02-29 and rejects impossible calendar dates', () => {
    const db = migratedDb();
    db.prepare(
      `INSERT INTO members (id, name, category, removed_date, created_at, updated_at)
       VALUES ('m-leap', 'Leap Example', 'adult', '2024-02-29', ?, ?)`,
    ).run(NOW, NOW);
    expect(db.prepare("SELECT removed_date FROM members WHERE id = 'm-leap'").get()?.['removed_date']).toBe(
      '2024-02-29',
    );

    for (const badDate of ['2026-02-31', '2026-02-29', '2026-13-01']) {
      expect(() => {
        db.prepare(
          `INSERT INTO members (id, name, category, removed_date, created_at, updated_at)
           VALUES (?, 'Bad Date', 'adult', ?, ?, ?)`,
        ).run(`m-${badDate}`, badDate, NOW, NOW);
      }, `insert ${badDate}`).toThrow(/CHECK constraint failed|valid calendar date/i);

      expect(() => {
        db.prepare(`UPDATE members SET removed_date = ? WHERE id = 'm-leap'`).run(badDate);
      }, `update ${badDate}`).toThrow(/CHECK constraint failed|valid calendar date/i);
    }
    expect(db.prepare("SELECT removed_date FROM members WHERE id = 'm-leap'").get()?.['removed_date']).toBe(
      '2024-02-29',
    );
  });

  it('migration 004: baseline_board_id must reference a board with kind = baseline', () => {
    const db = migratedDb();
    insertCurrent(db, 'current');
    insertBaseline(db, 'baseline-ok');
    insertProposal(db, 'proposal-ok', 'baseline-ok');

    expect(() => {
      insertProposal(db, 'proposal-points-current', 'current');
    }).toThrow(/baseline/i);

    expect(() => {
      insertProposal(db, 'proposal-points-proposal', 'proposal-ok');
    }).toThrow(/baseline/i);

    expect(() => {
      db.prepare(`UPDATE boards SET baseline_board_id = 'current' WHERE id = 'proposal-ok'`).run();
    }).toThrow(/baseline/i);

    expect(() => {
      db.prepare(`UPDATE boards SET kind = 'current', import_version = 'v' WHERE id = 'baseline-ok'`).run();
    }).toThrow(/baseline|UNIQUE/i);
  });

  it('migration 004: oversight rows are unique per board and target group', () => {
    const db = migratedDb();
    insertMember(db, 'member-ada', 'Ada Example');
    insertUser(db, 'user-ada');
    insertTag(db, 'tag-weekday', 'Weekday');
    insertCurrent(db, 'current');
    const structure = insertStructure(db, 'current', 'member-ada', 'user-ada', 'tag-weekday');

    // Duplicate target_board_group_id on the same board must fail
    expect(() => {
      db.prepare(
        `INSERT INTO oversight (id, board_id, overseer, target_board_group_id, fixed)
         VALUES ('oversight-dup-bg', 'current', 'first_counselor', 'current-group', 0)`,
      ).run();
    }).toThrow(/UNIQUE constraint failed/i);

    // First calling_group target succeeds; duplicate target_calling_group_id on same board fails
    db.prepare(
      `INSERT INTO oversight (id, board_id, overseer, target_calling_group_id, fixed)
       VALUES ('oversight-cg-1', 'current', 'bishop', ?, 1)`,
    ).run(structure.callingGroupId);

    expect(() => {
      db.prepare(
        `INSERT INTO oversight (id, board_id, overseer, target_calling_group_id, fixed)
         VALUES ('oversight-cg-2', 'current', 'second_counselor', ?, 0)`,
      ).run(structure.callingGroupId);
    }).toThrow(/UNIQUE constraint failed/i);
  });

  it('migration 005: creates user_identities, auth_sessions, and invite_links with constraints and FK cascades', () => {
    const db = migratedDb();
    expect(tableNames(db)).toEqual(
      expect.arrayContaining(['user_identities', 'auth_sessions', 'invite_links']),
    );

    insertUser(db, 'user-ada');
    insertUser(db, 'user-bea');

    // user_identities: valid google and apple bindings, nullable email
    db.prepare(
      `INSERT INTO user_identities (id, user_id, provider, subject, email, created_at)
       VALUES ('ui-1', 'user-ada', 'google', 'sub-1', 'ada@example.test', ?)`,
    ).run(NOW);
    db.prepare(
      `INSERT INTO user_identities (id, user_id, provider, subject, email, created_at)
       VALUES ('ui-2', 'user-ada', 'apple', 'sub-1', NULL, ?)`,
    ).run(NOW);

    // UNIQUE (provider, subject)
    expect(() => {
      db.prepare(
        `INSERT INTO user_identities (id, user_id, provider, subject, email, created_at)
         VALUES ('ui-dup', 'user-bea', 'google', 'sub-1', 'bea@example.test', ?)`,
      ).run(NOW);
    }).toThrow(/UNIQUE constraint failed/i);

    // CHECK (provider IN ('google', 'apple'))
    expect(() => {
      db.prepare(
        `INSERT INTO user_identities (id, user_id, provider, subject, email, created_at)
         VALUES ('ui-bad-prov', 'user-bea', 'github', 'sub-2', NULL, ?)`,
      ).run(NOW);
    }).toThrow(/CHECK constraint failed/i);

    // CHECK (length(trim(subject)) > 0)
    expect(() => {
      db.prepare(
        `INSERT INTO user_identities (id, user_id, provider, subject, email, created_at)
         VALUES ('ui-empty-sub', 'user-bea', 'google', '   ', NULL, ?)`,
      ).run(NOW);
    }).toThrow(/CHECK constraint failed/i);

    // auth_sessions: FK and user_id index
    db.prepare(
      `INSERT INTO auth_sessions (token_hash, user_id, created_at, expires_at, revoked_at)
       VALUES ('hash-ada-1', 'user-ada', ?, '2026-04-15T00:00:00.000Z', NULL)`,
    ).run(NOW);

    expect(() => {
      db.prepare(
        `INSERT INTO auth_sessions (token_hash, user_id, created_at, expires_at, revoked_at)
         VALUES ('hash-missing-user', 'no-such-user', ?, '2026-04-15T00:00:00.000Z', NULL)`,
      ).run(NOW);
    }).toThrow(/FOREIGN KEY constraint failed/i);

    const sessionIndexes = db
      .prepare(`PRAGMA index_list(auth_sessions)`)
      .all()
      .map((row) => row['name']);
    expect(sessionIndexes.some((name) => typeof name === 'string' && /user_id/i.test(name))).toBe(true);

    // ON DELETE CASCADE from users to user_identities and auth_sessions
    db.prepare(`DELETE FROM users WHERE id = 'user-ada'`).run();
    expect(
      db.prepare(`SELECT COUNT(*) AS n FROM user_identities WHERE user_id = 'user-ada'`).get()?.['n'],
    ).toBe(0);
    expect(
      db.prepare(`SELECT COUNT(*) AS n FROM auth_sessions WHERE user_id = 'user-ada'`).get()?.['n'],
    ).toBe(0);

    // invite_links constraints: unique token_hash, non-empty label <= 120, FKs
    const maxLabel = 'a'.repeat(120);
    db.prepare(
      `INSERT INTO invite_links (id, token_hash, label, invited_by, created_at, expires_at)
       VALUES ('il-1', 'invite-hash-1', ?, 'user-bea', ?, '2026-04-08T00:00:00.000Z')`,
    ).run(maxLabel, NOW);

    expect(() => {
      db.prepare(
        `INSERT INTO invite_links (id, token_hash, label, invited_by, created_at, expires_at)
         VALUES ('il-dup', 'invite-hash-1', 'Second', 'user-bea', ?, '2026-04-08T00:00:00.000Z')`,
      ).run(NOW);
    }).toThrow(/UNIQUE constraint failed/i);

    expect(() => {
      db.prepare(
        `INSERT INTO invite_links (id, token_hash, label, invited_by, created_at, expires_at)
         VALUES ('il-empty', 'invite-hash-2', '   ', 'user-bea', ?, '2026-04-08T00:00:00.000Z')`,
      ).run(NOW);
    }).toThrow(/CHECK constraint failed/i);

    expect(() => {
      db.prepare(
        `INSERT INTO invite_links (id, token_hash, label, invited_by, created_at, expires_at)
         VALUES ('il-long', 'invite-hash-3', ?, 'user-bea', ?, '2026-04-08T00:00:00.000Z')`,
      ).run('a'.repeat(121), NOW);
    }).toThrow(/CHECK constraint failed/i);

    expect(() => {
      db.prepare(
        `INSERT INTO invite_links (id, token_hash, label, invited_by, created_at, expires_at)
         VALUES ('il-bad-fk', 'invite-hash-4', 'Valid', 'missing-user', ?, '2026-04-08T00:00:00.000Z')`,
      ).run(NOW);
    }).toThrow(/FOREIGN KEY constraint failed/i);
  });
});
