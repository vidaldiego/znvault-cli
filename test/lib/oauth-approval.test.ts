import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { authorizeSSO } from '../../src/lib/oauth-approval.js';
import {
  store,
  getProfile,
  setRuntimeProfile,
  invalidateAllProfileCaches,
  clearCredentials,
} from '../../src/lib/config.js';
import type { RequestOptions, HttpClient } from '../../src/lib/client.js';

const origin = 'https://vault.example.test',
  username = 'fixture/alice',
  profile = 'fixture';
const input = {
  origin,
  username,
  clientId: 'client',
  redirectUri: 'https://app.example.test/callback',
  state: 's'.repeat(43),
  nonce: 'n'.repeat(43),
  pkce: 'p'.repeat(43),
};
const requestId = '93ad3f24-a60d-4961-8c31-3e6912212262',
  claimant = 'a'.repeat(43);
const code = { code: 'fixture-code', state: input.state, redirect_uri: input.redirectUri };
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  store.set('profiles', {
    fixture: {
      url: origin,
      insecure: false,
      timeout: 1000,
      authGeneration: 'one',
      credentials: {
        userId: 'user',
        username,
        role: 'user',
        tenantId: 'tenant',
        accessToken: 'fixture-access',
        refreshToken: 'fixture-refresh',
        expiresAt: Date.now() + 3600000,
      },
    },
  });
  setRuntimeProfile(profile);
  invalidateAllProfileCaches();
});
afterEach(() => {
  vi.useRealTimers();
  setRuntimeProfile(null);
  invalidateAllProfileCaches();
});
function fixture(scenario: string) {
  let reads = 0;
  const controller = new AbortController();
  const request = vi.fn(async (option: RequestOptions) => {
    option.sessionGuard?.();
    const path = option.path;
    if (path.endsWith('/protocol')) return { waitEvents: { version: 1, enabled: scenario !== 'offline' } };
    if (path.endsWith('/app-info')) {
      reads++;
      const verified = ['direct', 'permissions', 'race'].includes(scenario) && reads === 1;
      return {
        app: { id: 'app', redirect_uris: [input.redirectUri], allowed_scopes: ['openid', 'profile', 'email'] },
        user: { username, email_verified: true },
        hasAccess: scenario !== 'revoked' || reads === 1,
        accessExpired: false,
        requiresMfa: !verified,
        mfaVerified: verified,
        canSkipConsent: verified,
      };
    }
    if (path.endsWith('/authorize')) {
      if (scenario !== 'direct')
        throw Object.assign(Error('forbidden'), {
          statusCode: 403,
          details: { requiresMfa: scenario === 'race' },
        });
      return code;
    }
    if (path.endsWith('/start'))
      return { requestId, claimant, comparisonNumber: '42', expiresAt: Math.floor(Date.now() / 1000) + 120 };
    if (path.endsWith(requestId)) {
      if (scenario === 'changed') clearCredentials();
      if (scenario === 'cancelled') controller.abort();
      return { state: ['expired', 'denied'].includes(scenario) ? scenario : 'approved' };
    }
    if (path.endsWith('/complete')) {
      if (scenario === 'lost') throw Error('offline');
      return { ...code, state: scenario === 'wrong' ? 'wrong' : code.state, accessToken: 'never-export' };
    }
    throw Error('unexpected path');
  });
  const peer = {
    request,
    getBaseUrl: () => origin,
    getInsecure: () => false,
    getTlsSpkiSha256: () => undefined,
    openEventStream: async function* () {
      yield { type: 'changed', version: 1, requestId, revision: '1' };
    },
  } as unknown as HttpClient;
  const pending = vi.fn();
  const calls = (suffix: string) => request.mock.calls.map(([r]) => r).filter((r) => r.path.endsWith(suffix));
  return { run: () => authorizeSSO(peer, profile, input, controller.signal, pending), calls, pending };
}
describe('SSO on a native profile', () => {
  it.each(['direct', 'phone', 'race'])(
    'exchanges one code without replacing the session (%s)',
    async (scenario) => {
      const f = fixture(scenario),
        before = structuredClone(getProfile(profile));
      expect(await f.run()).toEqual(code);
      expect(f.pending).toHaveBeenCalledTimes(scenario === 'direct' ? 0 : 1);
      expect(f.calls('/start')).toHaveLength(scenario === 'direct' ? 0 : 1);
      if (scenario !== 'direct') {
        expect(f.pending).toHaveBeenCalledWith('42');
        expect(f.calls('/complete')).toMatchObject([
          { skipAuthRefresh: true, body: { requestId, claimant, code_challenge: input.pkce } },
        ]);
        expect(f.calls('/app-info')).toHaveLength(scenario === 'race' ? 3 : 2);
      }
      expect(getProfile(profile)).toEqual(before);
    },
  );
  it.each(['offline', 'permissions', 'denied', 'expired', 'cancelled', 'changed', 'revoked', 'wrong', 'lost'])(
    'stops without replay on %s',
    async (scenario) => {
      const f = fixture(scenario);
      await expect(f.run()).rejects.toThrow();
      expect(f.calls('/start')).toHaveLength(['permissions', 'offline'].includes(scenario) ? 0 : 1);
      expect(f.calls('/complete')).toHaveLength(['wrong', 'lost'].includes(scenario) ? 1 : 0);
      if (['denied', 'expired', 'revoked', 'cancelled'].includes(scenario))
        expect(f.calls(requestId).at(-1)?.method).toBe('DELETE');
    },
  );
});
