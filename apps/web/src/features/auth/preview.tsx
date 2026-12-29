import { useState, type ReactElement } from 'react';
import type { PreviewModule } from '../../preview/types.ts';
import { SignInPage } from './SignInPage.tsx';
import type { OidcProvider } from './types.ts';

type PreviewVariant =
  | 'google-only'
  | 'google-apple'
  | 'invite'
  | 'error-uninvited'
  | 'error-invalid-invite'
  | 'forbidden';

const VARIANTS: ReadonlyArray<{
  readonly id: PreviewVariant;
  readonly label: string;
  readonly providers: readonly OidcProvider[];
  readonly inviteToken: string | null;
  readonly authError: string | null;
  readonly forbidden: boolean;
}> = [
  {
    id: 'google-only',
    label: 'Google only',
    providers: ['google'],
    inviteToken: null,
    authError: null,
    forbidden: false,
  },
  {
    id: 'google-apple',
    label: 'Google + Apple',
    providers: ['google', 'apple'],
    inviteToken: null,
    authError: null,
    forbidden: false,
  },
  {
    id: 'invite',
    label: 'Invite link',
    providers: ['google', 'apple'],
    inviteToken: 'sample-invite-token',
    authError: null,
    forbidden: false,
  },
  {
    id: 'error-uninvited',
    label: 'Error: uninvited',
    providers: ['google', 'apple'],
    inviteToken: null,
    authError: 'uninvited',
    forbidden: false,
  },
  {
    id: 'error-invalid-invite',
    label: 'Error: invalid invite',
    providers: ['google', 'apple'],
    inviteToken: null,
    authError: 'invalid_invite',
    forbidden: false,
  },
  {
    id: 'forbidden',
    label: 'Revoked session (403)',
    providers: ['google', 'apple'],
    inviteToken: null,
    authError: null,
    forbidden: true,
  },
];

function initialVariant(): PreviewVariant {
  if (typeof window === 'undefined') return 'google-apple';
  const param = new URLSearchParams(window.location.search).get('state');
  if (param !== null && VARIANTS.some((v) => v.id === param)) {
    return param as PreviewVariant;
  }
  return 'google-apple';
}

const DEFAULT_VARIANT = {
  id: 'google-apple' as PreviewVariant,
  label: 'Google + Apple',
  providers: ['google', 'apple'] as readonly OidcProvider[],
  inviteToken: null as string | null,
  authError: null as string | null,
  forbidden: false,
};

function AuthPreview(): ReactElement {
  const [selected, setSelected] = useState<PreviewVariant>(initialVariant);
  const current = VARIANTS.find((v) => v.id === selected) ?? DEFAULT_VARIANT;

  return (
    <div>
      <aside
        aria-label="Sign-in preview states"
        style={{
          padding: '10px 16px',
          background: '#E3EEEF',
          borderBottom: '1px solid #D9DDD8',
          display: 'flex',
          flexWrap: 'wrap',
          gap: '8px',
        }}
      >
        {VARIANTS.map((variant) => {
          const active = variant.id === current.id;
          return (
            <button
              key={variant.id}
              type="button"
              aria-pressed={active}
              onClick={() => {
                setSelected(variant.id);
              }}
              style={{
                minHeight: '44px',
                minWidth: '44px',
                padding: '0 12px',
                borderRadius: '8px',
                border: active ? '1px solid #123E47' : '1px solid #B9C8CA',
                background: active ? '#1D5C68' : '#FFFFFF',
                color: active ? '#FFFFFF' : '#18212B',
                fontFamily: 'inherit',
                fontSize: '13px',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              {variant.label}
            </button>
          );
        })}
      </aside>

      <SignInPage
        embedded
        providers={current.providers}
        inviteToken={current.inviteToken}
        authError={current.authError}
        forbidden={current.forbidden}
        onSignOut={
          current.forbidden
            ? () => {
                setSelected('google-apple');
              }
            : undefined
        }
      />
    </div>
  );
}

const preview: PreviewModule = {
  title: 'Sign in',
  render: () => <AuthPreview />,
};

export default preview;
