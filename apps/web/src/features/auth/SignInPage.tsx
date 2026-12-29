import type { ReactElement } from 'react';
import { authErrorMessage, buildLoginHref } from './client.ts';
import type { OidcProvider } from './types.ts';
import './auth.css';

export interface SignInPageProps {
  providers: readonly OidcProvider[];
  inviteToken?: string | null;
  authError?: string | null;
  forbidden?: boolean;
  signingOut?: boolean;
  embedded?: boolean;
  onSignOut?: (() => void | Promise<void>) | undefined;
}

function BrandMark(): ReactElement {
  return (
    <svg className="wb-auth-mark" width="28" height="28" viewBox="0 0 28 28" aria-hidden="true">
      <rect x="2" y="2" width="10" height="10" rx="2" fill="currentColor" />
      <rect
        x="16"
        y="2"
        width="10"
        height="10"
        rx="2"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeDasharray="3 2"
      />
      <rect x="2" y="16" width="10" height="10" rx="2" fill="none" stroke="currentColor" strokeWidth="2" />
      <rect x="16" y="16" width="10" height="10" rx="2" fill="currentColor" opacity="0.45" />
    </svg>
  );
}

function GoogleIcon(): ReactElement {
  return (
    <svg className="wb-auth-provider-icon" width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="currentColor"
        d="M21.35 11.1h-9.18v2.92h5.27c-.23 1.48-1.71 4.35-5.27 4.35-3.17 0-5.76-2.62-5.76-5.87s2.59-5.87 5.76-5.87c1.81 0 3.02.77 3.71 1.43l2.53-2.44C16.79 4.1 14.68 3.2 12.17 3.2 7.12 3.2 3.05 7.28 3.05 12.5s4.07 9.3 9.12 9.3c5.26 0 8.75-3.7 8.75-8.91 0-.6-.06-1.06-.15-1.79Z"
      />
    </svg>
  );
}

function AppleIcon(): ReactElement {
  return (
    <svg className="wb-auth-provider-icon" width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="currentColor"
        d="M16.37 12.65c-.02-2.16 1.77-3.2 1.85-3.25-1.01-1.48-2.58-1.67-3.14-1.7-1.33-.14-2.61.79-3.29.79-.68 0-1.72-.77-2.83-.75-1.45.02-2.8.85-3.55 2.15-1.52 2.63-.39 6.53 1.09 8.66.72 1.04 1.58 2.21 2.71 2.17 1.09-.04 1.5-.7 2.82-.7 1.32 0 1.69.7 2.84.68 1.18-.02 1.92-1.06 2.64-2.11.84-1.22 1.18-2.4 1.2-2.46-.03-.01-2.32-.89-2.34-3.48ZM14.23 6.26c.6-.73 1.01-1.74.9-2.76-.87.04-1.93.58-2.55 1.31-.55.64-1.04 1.67-.91 2.66.97.08 1.96-.49 2.56-1.21Z"
      />
    </svg>
  );
}

function inviteProviderText(providers: readonly OidcProvider[]): string {
  const hasGoogle = providers.includes('google');
  const hasApple = providers.includes('apple');
  if (hasGoogle && hasApple) {
    return 'Sign in with your Google or Apple account below to accept your invitation.';
  }
  if (hasApple) {
    return 'Sign in with your Apple account below to accept your invitation.';
  }
  return 'Sign in with your Google account below to accept your invitation.';
}

export function SignInPage({
  providers,
  inviteToken = null,
  authError = null,
  forbidden = false,
  signingOut = false,
  embedded = false,
  onSignOut,
}: SignInPageProps): ReactElement {
  const hasInvite = !forbidden && inviteToken !== null && inviteToken.length > 0;
  const Container = embedded ? 'div' : 'main';

  return (
    <Container className={`wb-auth-page ${embedded ? 'wb-auth-page--embedded' : ''}`}>
      <section className="wb-auth-card" aria-labelledby="wb-auth-heading">
        <div className="wb-auth-brand">
          <BrandMark />
          <span>WardBoard</span>
        </div>

        <header className="wb-auth-header">
          <h1 id="wb-auth-heading" className="wb-auth-title">
            Sign in to WardBoard
          </h1>
          <p className="wb-auth-subtitle">
            Access is by invitation only for authorized ward leaders.
          </p>
        </header>

        {hasInvite ? (
          <div className="wb-auth-invite-banner" role="status">
            <strong>You&apos;ve been invited to WardBoard</strong>
            <span>{inviteProviderText(providers)}</span>
          </div>
        ) : null}

        {forbidden ? (
          <div className="wb-auth-alert" role="alert">
            Your account does not currently have access to WardBoard. Sign out to clear your session or try a different
            account.
          </div>
        ) : authError !== null && authError.length > 0 ? (
          <div className="wb-auth-alert" role="alert">
            {authErrorMessage(authError)}
          </div>
        ) : null}

        <div className="wb-auth-actions">
          {forbidden && onSignOut !== undefined ? (
            <button
              type="button"
              className="wb-auth-signout-btn"
              disabled={signingOut}
              onClick={() => {
                void onSignOut();
              }}
            >
              {signingOut ? 'Signing out…' : 'Sign out'}
            </button>
          ) : null}

          {!forbidden ? (
            providers.length === 0 ? (
              <p className="wb-auth-empty-note">
                No sign-in providers are currently configured. Contact your WardBoard administrator.
              </p>
            ) : (
              providers.map((provider) =>
                provider === 'google' ? (
                  <a
                    key="google"
                    href={buildLoginHref('google', inviteToken)}
                    className="wb-auth-provider-btn wb-auth-provider-google"
                  >
                    <GoogleIcon />
                    <span>Sign in with Google</span>
                  </a>
                ) : (
                  <a
                    key="apple"
                    href={buildLoginHref('apple', inviteToken)}
                    className="wb-auth-provider-btn wb-auth-provider-apple"
                  >
                    <AppleIcon />
                    <span>Sign in with Apple</span>
                  </a>
                ),
              )
            )
          ) : null}
        </div>

        <p className="wb-auth-privacy">
          WardBoard uses your personal sign-in to verify your identity and never asks for your Church account password.
        </p>
      </section>
    </Container>
  );
}
