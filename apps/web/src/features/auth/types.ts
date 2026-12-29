export type AuthMode = 'tailscale' | 'oidc';

export type OidcProvider = 'google' | 'apple';

export type AuthConfig = {
  readonly mode: AuthMode;
  readonly providers: readonly OidcProvider[];
};

export type AuthSessionUser = {
  readonly id: string;
  readonly login: string;
  readonly displayName: string;
  readonly role: 'editor' | 'admin';
};

export type AuthSessionResult =
  | { readonly status: 'authenticated'; readonly user: AuthSessionUser }
  | { readonly status: 'unauthenticated' }
  | { readonly status: 'forbidden' };

export type AuthErrorCode = 'uninvited' | 'revoked' | 'invalid_invite' | 'already_bound' | 'auth_failed';

export interface AuthClient {
  fetchConfig(): Promise<AuthConfig>;
  fetchSession(): Promise<AuthSessionResult>;
  logout(): Promise<boolean>;
}
