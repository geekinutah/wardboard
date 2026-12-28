import type { Migration } from '../types.ts';

// Additive integrity constraints (B-007, B-008, B-023):
// 1. members.removed_date must be a real calendar day (rejects 2026-02-31, 2026-02-29, etc.).
// 2. boards.baseline_board_id must reference a board with kind = 'baseline'.
// 3. oversight rows are unique per (board_id, target) for both board-group and calling-group targets.
export const constraintsMigration: Migration = {
  id: 4,
  name: 'constraints',
  up: `
CREATE TRIGGER members_removed_date_insert
BEFORE INSERT ON members
WHEN NEW.removed_date IS NOT NULL
  AND (date(NEW.removed_date) IS NULL OR date(NEW.removed_date) <> NEW.removed_date)
BEGIN
  SELECT RAISE(ABORT, 'CHECK constraint failed: members.removed_date must be a valid calendar date');
END;

CREATE TRIGGER members_removed_date_update
BEFORE UPDATE OF removed_date ON members
WHEN NEW.removed_date IS NOT NULL
  AND (date(NEW.removed_date) IS NULL OR date(NEW.removed_date) <> NEW.removed_date)
BEGIN
  SELECT RAISE(ABORT, 'CHECK constraint failed: members.removed_date must be a valid calendar date');
END;

CREATE TRIGGER boards_baseline_kind_insert
BEFORE INSERT ON boards
WHEN NEW.baseline_board_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM boards WHERE id = NEW.baseline_board_id AND kind = 'baseline'
  )
BEGIN
  SELECT RAISE(ABORT, 'FOREIGN KEY constraint failed: baseline_board_id must reference a baseline board');
END;

CREATE TRIGGER boards_baseline_kind_update
BEFORE UPDATE OF baseline_board_id ON boards
WHEN NEW.baseline_board_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM boards WHERE id = NEW.baseline_board_id AND kind = 'baseline'
  )
BEGIN
  SELECT RAISE(ABORT, 'FOREIGN KEY constraint failed: baseline_board_id must reference a baseline board');
END;

CREATE TRIGGER boards_baseline_kind_protect
BEFORE UPDATE OF kind ON boards
WHEN OLD.kind = 'baseline'
  AND NEW.kind <> 'baseline'
  AND EXISTS (SELECT 1 FROM boards WHERE baseline_board_id = OLD.id)
BEGIN
  SELECT RAISE(ABORT, 'FOREIGN KEY constraint failed: referenced baseline board must remain kind baseline');
END;

CREATE UNIQUE INDEX oversight_unique_board_group
  ON oversight (board_id, target_board_group_id)
  WHERE target_board_group_id IS NOT NULL;

CREATE UNIQUE INDEX oversight_unique_calling_group
  ON oversight (board_id, target_calling_group_id)
  WHERE target_calling_group_id IS NOT NULL;
`,
};
