import type { Migration } from '../types.ts';

export const oidcAuthMigration: Migration = {
  id: 5,
  name: 'oidc-auth',
  up: `
CREATE TABLE user_identities (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('google', 'apple')),
  subject TEXT NOT NULL CHECK (length(trim(subject)) > 0),
  email TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (provider, subject)
);

CREATE INDEX user_identities_user_id ON user_identities (user_id);

CREATE TABLE auth_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT
);

CREATE INDEX auth_sessions_user_id ON auth_sessions (user_id);

CREATE TABLE invite_links (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL CHECK (length(trim(label)) > 0 AND length(label) <= 120),
  invited_by TEXT REFERENCES users (id),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_by TEXT REFERENCES users (id),
  used_at TEXT,
  revoked_at TEXT
);
`,
};
