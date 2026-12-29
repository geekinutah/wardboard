import { useEffect, useId, useRef, useState, type ReactElement, type ReactNode, type SyntheticEvent } from 'react';
import type { AuthMode } from '../auth/types.ts';
import { accessErrorText } from './messages.ts';
import { RestoreBackupControl } from './RestoreBackupControl.tsx';
import type { AccessData, AccessInviteLink, AccessUser, Me, Role, SettingsActions } from './types.ts';
import './settings.css';

export interface SettingsPageProps {
  me: Me;
  access: AccessData | null;
  showNeedsApproval: boolean;
  backupUrl: string;
  actions: SettingsActions;
  onBack: () => void;
  onRestored: () => void;
  /** Extra content rendered after the last card in the main cards column. */
  extra?: ReactNode;
  authMode?: AuthMode;
  onSignOut?: (() => void | Promise<void>) | undefined;
  /** Injectable clock for deterministic expiry display in tests. */
  now?: () => Date;
}

const INVITE_DATE = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC',
});

function formatUtcDate(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return '';
  return INVITE_DATE.format(parsed);
}

type InviteLinkStatus = 'active' | 'used' | 'expired' | 'revoked';

function inviteLinkStatus(link: AccessInviteLink, nowMs: number): InviteLinkStatus {
  if (link.revokedAt !== null) return 'revoked';
  if (link.usedAt !== null) return 'used';
  const expiresMs = Date.parse(link.expiresAt);
  if (!Number.isNaN(expiresMs) && expiresMs <= nowMs) return 'expired';
  return 'active';
}

const INVITE_STATUS_LABEL: Readonly<Record<InviteLinkStatus, string>> = {
  active: 'Active',
  used: 'Used',
  expired: 'Expired',
  revoked: 'Revoked',
};

function inviteLinkMeta(link: AccessInviteLink, status: InviteLinkStatus): string {
  if (status === 'revoked' && link.revokedAt !== null) {
    return `Revoked ${formatUtcDate(link.revokedAt)}`;
  }
  if (status === 'used' && link.usedAt !== null) {
    return `Used ${formatUtcDate(link.usedAt)}`;
  }
  if (status === 'expired') {
    return `Expired ${formatUtcDate(link.expiresAt)}`;
  }
  return `Expires ${formatUtcDate(link.expiresAt)}`;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  const first = parts[0];
  if (!first) return '?';
  if (parts.length === 1) return first.slice(0, 2).toUpperCase();
  const last = parts[parts.length - 1];
  if (!last) return first.slice(0, 2).toUpperCase();
  const c1 = first[0] ?? '';
  const c2 = last[0] ?? '';
  return (c1 + c2).toUpperCase() || '?';
}

export function SettingsPage({
  me,
  access,
  showNeedsApproval,
  backupUrl,
  actions,
  onBack,
  onRestored,
  extra,
  authMode = 'tailscale',
  onSignOut,
  now = () => new Date(),
}: SettingsPageProps): ReactElement {
  const isAdmin = me.role === 'admin';
  const showSignOut = authMode === 'oidc' && onSignOut !== undefined;

  // State for invite form
  const [inviteLogin, setInviteLogin] = useState('');
  const [isInviting, setIsInviting] = useState(false);

  // State for invite links
  const [inviteLinkLabel, setInviteLinkLabel] = useState('');
  const [isCreatingLink, setIsCreatingLink] = useState(false);
  const [createdInvite, setCreatedInvite] = useState<{ readonly label: string; readonly url: string } | null>(null);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'manual'>('idle');
  const [pendingLinkId, setPendingLinkId] = useState<string | null>(null);
  const createdUrlInputRef = useRef<HTMLInputElement | null>(null);

  // Sign out pending state
  const [isSigningOut, setIsSigningOut] = useState(false);

  // General access error (in People & access section)
  const [accessError, setAccessError] = useState<string | null>(null);

  // Pending user or invitation row action
  const [pendingRowId, setPendingRowId] = useState<string | null>(null);

  // Dialogs
  const [userToRemove, setUserToRemove] = useState<AccessUser | null>(null);
  const [isRemovingUser, setIsRemovingUser] = useState(false);

  const [showTransferDialog, setShowTransferDialog] = useState(false);
  const [selectedTransferTarget, setSelectedTransferTarget] = useState<string | null>(null);
  const [isTransferring, setIsTransferring] = useState(false);

  // Presentation switch pending & error
  const [isTogglingApproval, setIsTogglingApproval] = useState(false);
  const [presentationError, setPresentationError] = useState<string | null>(null);

  // Escape key handler for dialogs
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (userToRemove) {
          if (!isRemovingUser) setUserToRemove(null);
        } else if (showTransferDialog) {
          if (!isTransferring) {
            setShowTransferDialog(false);
            setSelectedTransferTarget(null);
          }
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [userToRemove, isRemovingUser, showTransferDialog, isTransferring]);

  // Active users & sole admin calculation
  const activeUsers = access ? access.users.filter((u) => u.revokedAt === null) : [];
  const sortedUsers = [...activeUsers].sort((a, b) => {
    if (a.role !== b.role) {
      return a.role === 'admin' ? -1 : 1;
    }
    return a.displayName.localeCompare(b.displayName, 'en');
  });

  const sortedInvitations = access
    ? [...access.invitations].sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    : [];

  const inviteLinks = access?.inviteLinks ?? [];
  const nowMs = now().getTime();

  const activeAdminsCount = activeUsers.filter((u) => u.role === 'admin').length;
  const isSoleAdmin = activeAdminsCount <= 1;

  // Handlers for People & access
  const handleInvite = async (e: SyntheticEvent) => {
    e.preventDefault();
    const trimmed = inviteLogin.trim();
    if (!trimmed || isInviting) return;

    setIsInviting(true);
    setAccessError(null);
    try {
      const result = await actions.invite(trimmed);
      if (result.ok) {
        setInviteLogin('');
      } else {
        setAccessError(accessErrorText(result.code));
      }
    } finally {
      setIsInviting(false);
    }
  };

  const handleSetRole = async (userId: string, newRole: Role) => {
    if (pendingRowId !== null) return;
    setPendingRowId(userId);
    setAccessError(null);
    try {
      const result = await actions.setRole(userId, newRole);
      if (!result.ok) {
        setAccessError(accessErrorText(result.code));
      }
    } finally {
      setPendingRowId(null);
    }
  };

  const handleConfirmRemove = async () => {
    if (!userToRemove || isRemovingUser) return;
    setIsRemovingUser(true);
    setAccessError(null);
    try {
      const result = await actions.revokeUser(userToRemove.id);
      if (result.ok) {
        setUserToRemove(null);
      } else {
        setUserToRemove(null);
        setAccessError(accessErrorText(result.code));
      }
    } finally {
      setIsRemovingUser(false);
    }
  };

  const handleRevokeInvitation = async (invitationId: string) => {
    if (pendingRowId !== null) return;
    setPendingRowId(invitationId);
    setAccessError(null);
    try {
      const result = await actions.revokeInvitation(invitationId);
      if (!result.ok) {
        setAccessError(accessErrorText(result.code));
      }
    } finally {
      setPendingRowId(null);
    }
  };

  const handleCreateInviteLink = async (e: SyntheticEvent) => {
    e.preventDefault();
    const trimmed = inviteLinkLabel.trim();
    if (!trimmed || isCreatingLink || actions.createInviteLink === undefined) return;
    setIsCreatingLink(true);
    setAccessError(null);
    try {
      const result = await actions.createInviteLink(trimmed);
      if (result.ok) {
        setInviteLinkLabel('');
        setCreatedInvite({ label: result.link.label, url: result.url });
        setCopyState('idle');
      } else {
        setAccessError(accessErrorText(result.code));
      }
    } finally {
      setIsCreatingLink(false);
    }
  };

  const handleCopyInviteUrl = async () => {
    if (createdInvite === null) return;
    const clipboard = typeof navigator !== 'undefined' ? navigator.clipboard : undefined;
    if (clipboard !== undefined && typeof clipboard.writeText === 'function') {
      try {
        await clipboard.writeText(createdInvite.url);
        setCopyState('copied');
        return;
      } catch {
        // Fall through to manual selection guidance.
      }
    }
    createdUrlInputRef.current?.focus();
    createdUrlInputRef.current?.select();
    setCopyState('manual');
  };

  const handleRevokeInviteLink = async (linkId: string) => {
    if (pendingLinkId !== null || actions.revokeInviteLink === undefined) return;
    setPendingLinkId(linkId);
    setAccessError(null);
    try {
      const result = await actions.revokeInviteLink(linkId);
      if (!result.ok) {
        setAccessError(accessErrorText(result.code));
      }
    } finally {
      setPendingLinkId(null);
    }
  };

  const handleSignOut = async () => {
    if (onSignOut === undefined || isSigningOut) return;
    setIsSigningOut(true);
    try {
      await onSignOut();
    } finally {
      setIsSigningOut(false);
    }
  };

  const handleTransferAdmin = async () => {
    if (!selectedTransferTarget || isTransferring) return;
    setIsTransferring(true);
    setAccessError(null);
    try {
      const result = await actions.transferAdmin(selectedTransferTarget);
      if (result.ok) {
        setShowTransferDialog(false);
        setSelectedTransferTarget(null);
      } else {
        setShowTransferDialog(false);
        setSelectedTransferTarget(null);
        setAccessError(accessErrorText(result.code));
      }
    } finally {
      setIsTransferring(false);
    }
  };

  // Handler for Presentation switch
  const handleToggleNeedsApproval = async () => {
    if (!isAdmin || isTogglingApproval) return;
    setIsTogglingApproval(true);
    setPresentationError(null);
    try {
      const result = await actions.setShowNeedsApproval(!showNeedsApproval);
      if (!result.ok) {
        setPresentationError(accessErrorText(result.code));
      }
    } finally {
      setIsTogglingApproval(false);
    }
  };

  const switchLabelId = useId();
  const removeDialogTitleId = useId();
  const transferDialogTitleId = useId();
  const inviteLinkInputId = useId();

  return (
    <main aria-labelledby="settings-heading" className="wb-settings-page">
      <div className="wb-settings-container">
        {/* Navigation Sidebar */}
        <div className="wb-settings-sidebar">
          <nav aria-label="Settings" className="wb-settings-nav">
            <button
              type="button"
              className="wb-settings-back-link"
              onClick={() => {
                onBack();
              }}
            >
              ← Back to board
            </button>
            <h1 id="settings-heading" className="wb-settings-title">
              Settings
            </h1>
            <a href="#access" className="wb-settings-nav-item">
              People &amp; access
            </a>
            <a href="#presentation" className="wb-settings-nav-item">
              Presentation
            </a>
            <a href="#backup" className="wb-settings-nav-item">
              Backup &amp; restore
            </a>
          </nav>

          {showSignOut ? (
            <div className="wb-settings-account-card">
              <div className="wb-settings-account-meta">
                <span className="wb-settings-account-name">{me.displayName}</span>
                <span className="wb-settings-account-login">{me.login}</span>
              </div>
              <button
                type="button"
                className="wb-settings-btn wb-settings-btn-secondary wb-settings-signout-btn"
                disabled={isSigningOut}
                onClick={() => {
                  void handleSignOut();
                }}
              >
                {isSigningOut ? 'Signing out…' : 'Sign out'}
              </button>
            </div>
          ) : null}
        </div>

        {/* Main Content Area */}
        <div className="wb-settings-main">
          {/* Section 1: People & access */}
          <section id="access" aria-labelledby="access-heading" className="wb-settings-card">
            <div className="wb-settings-section-header">
              <div className="wb-settings-header-text">
                <h2 id="access-heading" className="wb-settings-section-title">
                  People &amp; access
                </h2>
                {isAdmin ? (
                  <span className="wb-settings-section-sub">
                    Everyone invited can edit every proposal. Admins also manage access.
                  </span>
                ) : null}
              </div>

              {isAdmin ? (
                <form
                  onSubmit={(e) => {
                    void handleInvite(e);
                  }}
                  className="wb-settings-invite-form"
                >
                  <label htmlFor="invite-login" className="wb-settings-invite-label">
                    Login to invite
                  </label>
                  <input
                    id="invite-login"
                    type="text"
                    className="wb-settings-input"
                    value={inviteLogin}
                    onChange={(e) => {
                      setInviteLogin(e.target.value);
                    }}
                    placeholder="name@example.test"
                    disabled={isInviting}
                  />
                  <button
                    type="submit"
                    className="wb-settings-btn wb-settings-btn-primary"
                    disabled={inviteLogin.trim().length === 0 || isInviting}
                  >
                    {isInviting ? 'Inviting…' : 'Invite editor'}
                  </button>
                </form>
              ) : null}
            </div>

            {!isAdmin ? (
              <p className="wb-settings-editor-note">Only an Admin can manage access.</p>
            ) : access === null ? (
              <p className="wb-settings-editor-note">Loading people…</p>
            ) : (
              <>
                {accessError ? (
                  <div role="alert" className="wb-settings-alert">
                    {accessError}
                  </div>
                ) : null}

                <div className="wb-settings-table-wrapper">
                  <div className="wb-settings-table">
                    {/* Active users */}
                    {sortedUsers.map((user) => {
                      const isMe = user.login === me.login;
                      const isRowPending = pendingRowId === user.id;

                      return (
                        <div key={user.id} className="wb-settings-row">
                          <span className="wb-settings-avatar">
                            {getInitials(user.displayName)}
                          </span>
                          <span className="wb-settings-user-info">
                            <span className="wb-settings-user-name">
                              {user.displayName}
                              {isMe ? ' (you)' : ''}
                            </span>
                            <span className="wb-settings-user-login">{user.login}</span>
                          </span>
                          <span
                            className={`wb-settings-role-badge ${
                              user.role === 'admin'
                                ? 'wb-settings-role-admin'
                                : 'wb-settings-role-editor'
                            }`}
                          >
                            {user.role === 'admin' ? 'Admin' : 'Editor'}
                          </span>

                          <div className="wb-settings-row-actions">
                            {isMe ? (
                              <>
                                {activeUsers.length > 1 ? (
                                  <button
                                    type="button"
                                    className="wb-settings-row-btn"
                                    onClick={() => {
                                      setShowTransferDialog(true);
                                    }}
                                    disabled={isRowPending}
                                  >
                                    Transfer admin
                                  </button>
                                ) : null}

                                <button
                                  type="button"
                                  className="wb-settings-row-btn"
                                  onClick={() => {
                                    void handleSetRole(user.id, 'editor');
                                  }}
                                  disabled={isSoleAdmin || isRowPending}
                                >
                                  Make editor
                                </button>

                                <button
                                  type="button"
                                  className="wb-settings-row-btn"
                                  onClick={() => {
                                    setUserToRemove(user);
                                  }}
                                  disabled={isSoleAdmin || isRowPending}
                                >
                                  Remove access
                                </button>
                              </>
                            ) : (
                              <>
                                {user.role === 'editor' ? (
                                  <button
                                    type="button"
                                    className="wb-settings-row-btn"
                                    onClick={() => {
                                      void handleSetRole(user.id, 'admin');
                                    }}
                                    disabled={isRowPending}
                                  >
                                    Make admin
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    className="wb-settings-row-btn"
                                    onClick={() => {
                                      void handleSetRole(user.id, 'editor');
                                    }}
                                    disabled={isRowPending}
                                  >
                                    Make editor
                                  </button>
                                )}

                                <button
                                  type="button"
                                  className="wb-settings-row-btn"
                                  onClick={() => {
                                    setUserToRemove(user);
                                  }}
                                  disabled={isRowPending}
                                >
                                  Remove access
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      );
                    })}

                    {/* Invitations */}
                    {sortedInvitations.map((inv) => {
                      const isRowPending = pendingRowId === inv.id;

                      return (
                        <div key={inv.id} className="wb-settings-row">
                          <span className="wb-settings-avatar">?</span>
                          <span className="wb-settings-user-info">
                            <span className="wb-settings-user-name">{inv.login}</span>
                            <span className="wb-settings-user-login">Invitation pending</span>
                          </span>
                          <span className="wb-settings-role-badge wb-settings-role-invited">
                            Invited
                          </span>
                          <div className="wb-settings-row-actions">
                            <button
                              type="button"
                              className="wb-settings-row-btn"
                              onClick={() => {
                                void handleRevokeInvitation(inv.id);
                              }}
                              disabled={isRowPending}
                            >
                              Revoke
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {isSoleAdmin ? (
                  <div className="wb-settings-callout">
                    <svg
                      width="16"
                      height="16"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="#3A444F"
                      strokeWidth="2"
                      aria-hidden="true"
                      className="wb-settings-callout-icon"
                    >
                      <circle cx="12" cy="12" r="9" />
                      <path d="M12 8v5M12 16h.01" />
                    </svg>
                    <span>
                      You&apos;re the only admin, so you can&apos;t remove your own admin role or
                      access. Make someone else an admin first, or use Transfer admin.
                    </span>
                  </div>
                ) : null}

                {actions.createInviteLink !== undefined || inviteLinks.length > 0 ? (
                  <div className="wb-settings-invite-links">
                    <div className="wb-settings-subsection-header">
                      <div className="wb-settings-header-text">
                        <h3 className="wb-settings-subsection-title">Invite links</h3>
                        <span className="wb-settings-section-sub">
                          Single-use expiring links let someone sign in without matching an email address ahead of time
                          — recommended for Apple &ldquo;Hide My Email&rdquo;.
                        </span>
                      </div>
                    </div>

                    {actions.createInviteLink !== undefined ? (
                      <form
                        onSubmit={(e) => {
                          void handleCreateInviteLink(e);
                        }}
                        className="wb-settings-invite-form"
                      >
                        <label htmlFor={inviteLinkInputId} className="wb-settings-invite-label">
                          Invite label
                        </label>
                        <input
                          id={inviteLinkInputId}
                          type="text"
                          className="wb-settings-input"
                          value={inviteLinkLabel}
                          onChange={(e) => {
                            setInviteLinkLabel(e.target.value);
                          }}
                          placeholder="First Counselor"
                          maxLength={120}
                          disabled={isCreatingLink}
                        />
                        <button
                          type="submit"
                          className="wb-settings-btn wb-settings-btn-primary"
                          disabled={inviteLinkLabel.trim().length === 0 || isCreatingLink}
                        >
                          {isCreatingLink ? 'Creating…' : 'Create invite link'}
                        </button>
                      </form>
                    ) : null}

                    {createdInvite !== null ? (
                      <div className="wb-settings-invite-created" role="status">
                        <div className="wb-settings-invite-created-head">
                          <strong>Invite link ready for {createdInvite.label}</strong>
                          <span>Share this link now. The full link is shown only once.</span>
                        </div>
                        <div className="wb-settings-invite-created-controls">
                          <input
                            ref={createdUrlInputRef}
                            type="text"
                            readOnly
                            aria-label="Created invite link URL"
                            value={createdInvite.url}
                            onFocus={(e) => {
                              e.currentTarget.select();
                            }}
                            className="wb-settings-input wb-settings-invite-url-input"
                          />
                          <button
                            type="button"
                            className="wb-settings-btn wb-settings-btn-primary"
                            onClick={() => {
                              void handleCopyInviteUrl();
                            }}
                          >
                            {copyState === 'copied' ? 'Copied' : 'Copy link'}
                          </button>
                          <button
                            type="button"
                            className="wb-settings-btn wb-settings-btn-secondary"
                            onClick={() => {
                              setCreatedInvite(null);
                              setCopyState('idle');
                            }}
                          >
                            Dismiss
                          </button>
                        </div>
                        {copyState === 'manual' ? (
                          <p className="wb-settings-invite-copy-hint">
                            Clipboard access is unavailable. Select and copy the link above.
                          </p>
                        ) : null}
                      </div>
                    ) : null}

                    {inviteLinks.length > 0 ? (
                      <div className="wb-settings-invite-links-list">
                        {inviteLinks.map((link) => {
                          const status = inviteLinkStatus(link, nowMs);
                          const isPending = pendingLinkId === link.id;
                          return (
                            <div key={link.id} className="wb-settings-invite-link-row">
                              <div className="wb-settings-invite-link-info">
                                <span className="wb-settings-user-name">{link.label}</span>
                                <span className="wb-settings-user-login">{inviteLinkMeta(link, status)}</span>
                              </div>
                              <span
                                className={`wb-settings-role-badge wb-settings-link-status-${status}`}
                              >
                                {INVITE_STATUS_LABEL[status]}
                              </span>
                              {status === 'active' && actions.revokeInviteLink !== undefined ? (
                                <div className="wb-settings-row-actions">
                                  <button
                                    type="button"
                                    className="wb-settings-row-btn"
                                    disabled={isPending}
                                    onClick={() => {
                                      void handleRevokeInviteLink(link.id);
                                    }}
                                  >
                                    Revoke
                                  </button>
                                </div>
                              ) : null}
                            </div>
                          );
                        })}
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </>
            )}
          </section>

          {/* Section 2: Presentation */}
          <section
            id="presentation"
            aria-labelledby="presentation-heading"
            className="wb-settings-card"
          >
            <h2 id="presentation-heading" className="wb-settings-section-title">
              Presentation
            </h2>
            <div className="wb-settings-switch-row">
              <div className="wb-settings-header-text">
                <span id={switchLabelId} className="wb-settings-switch-title">
                  Show Needs approval
                  <span className="wb-settings-badge-admin">Admins only</span>
                </span>
                <span className="wb-settings-switch-desc">
                  Off by default. Only an Admin can change this.
                </span>
              </div>
              <div className="wb-settings-switch-control">
                <span className="wb-settings-switch-state">
                  {showNeedsApproval ? 'On' : 'Off'}
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-labelledby={switchLabelId}
                  aria-checked={showNeedsApproval}
                  aria-disabled={!isAdmin ? 'true' : undefined}
                  disabled={!isAdmin || isTogglingApproval}
                  onClick={
                    isAdmin
                      ? () => {
                          void handleToggleNeedsApproval();
                        }
                      : undefined
                  }
                  className={`wb-settings-switch ${
                    showNeedsApproval ? 'wb-settings-switch--checked' : ''
                  }`}
                >
                  <span className="wb-settings-switch-thumb" />
                </button>
              </div>
            </div>
            {presentationError ? (
              <div role="alert" className="wb-settings-alert">
                {presentationError}
              </div>
            ) : null}
          </section>

          {/* Section 3: Backup & restore */}
          <section id="backup" aria-labelledby="backup-heading" className="wb-settings-card">
            {isAdmin ? (
              <RestoreBackupControl
                validateRestore={(file) => actions.validateRestore(file)}
                applyRestore={(file) => actions.applyRestore(file)}
                onRestored={onRestored}
                showSuccessStatus
                disableEscape={Boolean(userToRemove || showTransferDialog)}
                renderTrigger={({ disabled, onClick }) => (
                  <div className="wb-settings-section-header">
                    <div className="wb-settings-header-text">
                      <h2 id="backup-heading" className="wb-settings-section-title">
                        Backup &amp; restore
                      </h2>
                      <span className="wb-settings-section-sub">
                        Backups include members, photos, Current, every proposal and settings. Treat
                        them as confidential.
                      </span>
                    </div>
                    <div className="wb-settings-backup-buttons">
                      <button
                        type="button"
                        className="wb-settings-btn wb-settings-btn-secondary"
                        onClick={onClick}
                        disabled={disabled}
                      >
                        Restore from file…
                      </button>
                      <a href={backupUrl} download className="wb-settings-btn wb-settings-btn-primary">
                        Create backup
                      </a>
                    </div>
                  </div>
                )}
              />
            ) : (
              <>
                <div className="wb-settings-section-header">
                  <div className="wb-settings-header-text">
                    <h2 id="backup-heading" className="wb-settings-section-title">
                      Backup &amp; restore
                    </h2>
                  </div>
                </div>
                <p className="wb-settings-editor-note">
                  Only an Admin can create or restore backups.
                </p>
              </>
            )}
          </section>
          {extra}
        </div>
      </div>

      {/* Remove Access Confirmation Dialog */}
      {userToRemove ? (
        <div
          className="wb-settings-backdrop"
          onClick={() => {
            if (!isRemovingUser) setUserToRemove(null);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby={removeDialogTitleId}
            className="wb-settings-dialog"
            onClick={(e) => {
              e.stopPropagation();
            }}
          >
            <h3 id={removeDialogTitleId} className="wb-settings-dialog-title">
              Remove access for {userToRemove.displayName}?
            </h3>
            <p className="wb-settings-dialog-text">
              They will be signed out right away and can no longer open WardBoard.
            </p>
            <div className="wb-settings-dialog-actions">
              <button
                type="button"
                className="wb-settings-btn wb-settings-btn-secondary"
                onClick={() => {
                  setUserToRemove(null);
                }}
                disabled={isRemovingUser}
              >
                Cancel
              </button>
              <button
                type="button"
                className="wb-settings-btn wb-settings-btn-danger"
                onClick={() => {
                  void handleConfirmRemove();
                }}
                disabled={isRemovingUser}
              >
                {isRemovingUser ? 'Removing…' : 'Remove access'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Transfer Admin Confirmation Dialog */}
      {showTransferDialog ? (
        <div
          className="wb-settings-backdrop"
          onClick={() => {
            if (!isTransferring) {
              setShowTransferDialog(false);
              setSelectedTransferTarget(null);
            }
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby={transferDialogTitleId}
            className="wb-settings-dialog"
            onClick={(e) => {
              e.stopPropagation();
            }}
          >
            <h3 id={transferDialogTitleId} className="wb-settings-dialog-title">
              Transfer admin
            </h3>
            <div className="wb-settings-radio-list">
              {activeUsers
                .filter((u) => u.login !== me.login)
                .map((u) => (
                  <label key={u.id} className="wb-settings-radio-label">
                    <input
                      type="radio"
                      name="transfer-target"
                      value={u.id}
                      checked={selectedTransferTarget === u.id}
                      onChange={() => {
                        setSelectedTransferTarget(u.id);
                      }}
                      disabled={isTransferring}
                    />
                    Make {u.displayName} the admin
                  </label>
                ))}
            </div>
            <div className="wb-settings-dialog-actions">
              <button
                type="button"
                className="wb-settings-btn wb-settings-btn-secondary"
                onClick={() => {
                  setShowTransferDialog(false);
                  setSelectedTransferTarget(null);
                }}
                disabled={isTransferring}
              >
                Cancel
              </button>
              <button
                type="button"
                className="wb-settings-btn wb-settings-btn-primary"
                onClick={() => {
                  void handleTransferAdmin();
                }}
                disabled={!selectedTransferTarget || isTransferring}
              >
                {isTransferring ? 'Transferring…' : 'Transfer'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

    </main>
  );
}
