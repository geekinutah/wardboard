import { useEffect, useMemo, type ReactElement } from 'react';
import type { AuthMode } from '../features/auth/types.ts';
import { SettingsPage } from '../features/settings/SettingsPage.tsx';
import type {
  AccessErrorCode,
  ActionResult,
  CreateInviteLinkResult,
  SettingsActions,
} from '../features/settings/types.ts';
import type { SyncClient } from '../sync/client.ts';
import type { RequestResult } from '../sync/protocol.ts';
import { useAccess, useMe, useSettings, useSync, useSyncClient } from '../sync/react.tsx';
import { ImportSection } from './ImportSection.tsx';
import { navigate, SETTINGS_PATH, usePathname } from './navigation.ts';
import { PhotoBundleSection } from './PhotoBundleSection.tsx';
import { postRestore } from './restore-client.ts';
import { TagLibrarySection } from './TagLibrarySection.tsx';
import './settings-route.css';

export { navigate, SETTINGS_PATH, usePathname };

const BACKUP_URL = '/api/admin/backup';

const ACCESS_CODES: ReadonlySet<string> = new Set<AccessErrorCode>([
  'forbidden',
  'not_found',
  'invalid_login',
  'already_user',
  'already_invited',
  'last_admin',
  'revoked',
  'invalid_label',
  'invalid_ttl',
  'used',
  'offline',
]);

function isAccessCode(code: string): code is AccessErrorCode {
  return ACCESS_CODES.has(code);
}

function toActionResult(result: RequestResult): ActionResult {
  if (result.ok) return { ok: true };
  return { ok: false, code: isAccessCode(result.code) ? result.code : 'unknown' };
}

function buildActions(client: SyncClient): SettingsActions {
  return {
    invite: async (login) => toActionResult(await client.invite(login)),
    revokeInvitation: async (invitationId) => toActionResult(await client.revokeInvitation(invitationId)),
    createInviteLink: async (label, ttlSeconds): Promise<CreateInviteLinkResult> => {
      const result = await client.createInviteLink(label, ttlSeconds);
      if (result.ok) {
        return { ok: true, link: result.link, token: result.token, url: result.url };
      }
      return { ok: false, code: isAccessCode(result.code) ? result.code : 'unknown' };
    },
    revokeInviteLink: async (linkId) => toActionResult(await client.revokeInviteLink(linkId)),
    revokeUser: async (userId) => toActionResult(await client.revokeUser(userId)),
    setRole: async (userId, role) => toActionResult(await client.setRole(userId, role)),
    transferAdmin: async (toUserId) => toActionResult(await client.transferAdmin(toUserId)),
    setShowNeedsApproval: async (value) => toActionResult(await client.setShowNeedsApproval(value)),
    validateRestore: (file) => postRestore('dry-run', file),
    applyRestore: (file) => postRestore('apply', file),
  };
}

function backToBoard(): void {
  navigate('/');
}

function reloadBoard(): void {
  window.location.assign('/');
}

export function SettingsRoute({
  authMode = 'tailscale',
  onSignOut,
}: {
  authMode?: AuthMode;
  onSignOut?: (() => void | Promise<void>) | undefined;
} = {}): ReactElement {
  const client = useSyncClient();
  const me = useMe();
  const settings = useSettings();
  const access = useAccess();
  const { status } = useSync();
  const isAdmin = me !== null && me.role === 'admin';
  const actions = useMemo(() => buildActions(client), [client]);

  // Admins only: editors never probe the admin API. Re-list after a reconnect,
  // because the client clears `access` when the socket drops.
  useEffect(() => {
    if (!isAdmin || status !== 'live') return;
    void client.listAccess();
  }, [client, isAdmin, status]);

  if (me === null) {
    return (
      <div className="settings-route">
        <p className="settings-route-loading" role="status">
          Loading…
        </p>
      </div>
    );
  }

  return (
    <div className="settings-route">
      <SettingsPage
        me={me}
        access={access}
        showNeedsApproval={settings?.showNeedsApproval ?? false}
        backupUrl={BACKUP_URL}
        actions={actions}
        authMode={authMode}
        onSignOut={onSignOut}
        onBack={backToBoard}
        onRestored={reloadBoard}
        extra={
          <>
            <TagLibrarySection />
            <PhotoBundleSection />
            {isAdmin ? <ImportSection /> : null}
          </>
        }
      />
    </div>
  );
}
