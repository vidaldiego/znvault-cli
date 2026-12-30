import type { HttpClient } from './client/http.js';
import {
  authenticationFingerprint,
  getActiveProfileName,
  getApiKey,
  getProfile,
  invalidateProfileCache,
  type Profile,
} from './config.js';
import { cliLoginOrigin } from './qr-login.js';
import { finishPhoneApproval, requireIPhoneLoginEvents, type PhoneChallenge } from './iphone-password-login.js';

interface Authorization {
  origin: string;
  username: string;
  clientId: string;
  redirectUri: string;
  state: string;
  nonce: string;
  pkce: string;
}
interface Info {
  app: { id: string; redirect_uris: string[]; allowed_scopes: string[] };
  user: { username: string; email_verified: unknown };
  hasAccess: unknown;
  accessExpired: unknown;
  requiresMfa: unknown;
  mfaVerified: unknown;
  canSkipConsent: unknown;
}
interface Code {
  code: string;
  state: string;
  redirect_uri: string;
}
function check(value: unknown): asserts value {
  const valid = Boolean(value);
  if (!valid) throw new Error('SSO admission or session changed. Explicitly retry.');
}

/** Public PKCE challenge in, one code out. Never export the profile or its credentials. */
export async function authorizeSSO(
  peer: Pick<HttpClient, 'request' | 'openEventStream' | 'getBaseUrl' | 'getInsecure' | 'getTlsSpkiSha256'>,
  profile: string,
  input: Authorization,
  signal: AbortSignal,
  pending: (number: string) => void,
): Promise<Code> {
  const { origin, username, clientId, redirectUri, state, nonce, pkce } = input;
  const redirect = new URL(redirectUri);
  check(
    redirect.protocol === 'https:' &&
      !redirect.username &&
      !redirect.password &&
      !redirect.hash &&
      typeof clientId === 'string' &&
      clientId.length > 0 &&
      typeof username === 'string' &&
      username.length > 0 &&
      [state, nonce, pkce].every((v) => typeof v === 'string' && /^[A-Za-z0-9_-]{43}$/.test(v)),
  );
  const pin = peer.getTlsSpkiSha256();
  const read = (): Profile => {
    invalidateProfileCache(profile);
    const value = getProfile(profile);
    check(
      value &&
        profile === getActiveProfileName() &&
        cliLoginOrigin(value.url) === origin &&
        cliLoginOrigin(peer.getBaseUrl()) === origin &&
        peer.getTlsSpkiSha256() === pin &&
        !peer.getInsecure() &&
        !value.insecure &&
        !value.apiKey &&
        !getApiKey() &&
        value.cliRecovery?.state !== 'revocation_pending' &&
        (!value.cliRecovery || value.cliRecovery.origin === origin),
    );
    return value;
  };
  signal.throwIfAborted();
  const initial = read();
  check(initial.credentials ?? initial.cliRecovery);
  const scope = 'openid profile email';
  const inspect = (guard?: () => void): Promise<Info> =>
    peer.request<Info>({
      method: 'GET',
      path: '/v1/oauth/app-info',
      query: { client_id: clientId, scope },
      signal,
      sessionGuard: guard,
      skipAuthRefresh: !!guard,
      fixedAccessToken: !!guard,
    });
  // Only this safe read may rotate or recover. All further steps use the same access JWT.
  const info = await inspect();
  signal.throwIfAborted();
  const current = read();
  check(
    current.credentials &&
      !current.credentials.pendingRefresh &&
      current.credentials.tenantId &&
      (!initial.credentials ||
        (initial.credentials.userId === current.credentials.userId &&
          initial.credentials.tenantId === current.credentials.tenantId)) &&
      initial.cliRecovery?.grantId === current.cliRecovery?.grantId &&
      (initial.authGeneration === current.authGeneration || initial.cliRecovery?.state === 'active'),
  );
  const fingerprint = authenticationFingerprint(current);
  const guard = (): void => {
    check(fingerprint === authenticationFingerprint(read()));
  };
  function admit(value: Info): void {
    guard();
    check(
      value.app.id &&
        value.app.id === info.app.id &&
        value.user.username === username &&
        value.user.email_verified === true &&
        value.hasAccess === true &&
        value.accessExpired === false &&
        value.app.redirect_uris.includes(redirectUri) &&
        scope.split(' ').every((s) => value.app.allowed_scopes.includes(s)),
    );
  }
  admit(info);
  const body = {
    response_type: 'code',
    client_id: clientId,
    redirect_uri: redirectUri,
    scope,
    state,
    nonce,
    code_challenge: pkce,
    code_challenge_method: 'S256',
  };
  const post = <T>(path: string, proof?: Pick<PhoneChallenge, 'requestId' | 'claimant'>): Promise<T> =>
    peer.request<T>({
      method: 'POST',
      path: '/v1/oauth/' + path,
      body: { ...body, ...proof },
      signal,
      sessionGuard: guard,
      skipAuthRefresh: true,
      fixedAccessToken: true,
    });
  const result = (value: Code): Code => {
    signal.throwIfAborted();
    guard();
    check(
      value.state === state &&
        value.redirect_uri === redirectUri &&
        typeof value.code === 'string' &&
        value.code.length > 0,
    );
    return { code: value.code, state, redirect_uri: redirectUri };
  };
  let decision = info;
  if (info.requiresMfa === false && info.mfaVerified === true && info.canSkipConsent === true) {
    try {
      return result(await post<Code>('authorize'));
    } catch (error) {
      const failure = error as null | { statusCode?: number; details?: { requiresMfa?: unknown } };
      if (failure?.statusCode !== 403 || failure.details?.requiresMfa !== true) throw error;
      decision = await inspect(guard);
      admit(decision);
    }
  }
  // A recovery on the initial read already used this operation's phone interaction.
  check(
    initial.authGeneration === current.authGeneration &&
      decision.requiresMfa === true &&
      decision.mfaVerified === false,
  );
  await requireIPhoneLoginEvents(peer, guard, signal);
  const started = await post<PhoneChallenge>('iphone/start');
  return await finishPhoneApproval(
    peer,
    started,
    {
      signal,
      guard,
      onPending: (view) => {
        pending(view.comparisonNumber);
      },
    },
    async (proof) => {
      const verified = await inspect(guard);
      admit(verified);
      check(verified.requiresMfa === true && verified.mfaVerified === false);
      return result(await post<Code>('iphone/complete', proof));
    },
  );
}
