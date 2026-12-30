import { randomUUID } from 'node:crypto';
import type { HttpClient } from './client/http.js';
import type { RequestOptions } from './client/types.js';
import type { LoginResponse } from '../types/index.js';
import { observeMobileStatus } from './mobile-auth/mobile-auth-wait.js';

export const phoneRequestId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
export const phoneCapability = /^[A-Za-z0-9_-]{43}$/;
const base = '/auth/mfa/iphone';

export interface IPhonePasswordLoginOptions {
  signal?: AbortSignal;
  onPending: (view: { comparisonNumber: string; expiresAt: number; pushStatus?: string }) => void;
}

export async function requireIPhoneLoginEvents(
  peer: Pick<HttpClient, 'request'>,
  guard: () => void,
  signal?: AbortSignal,
): Promise<void> {
  const protocol = await peer.request<{ waitEvents?: { version: number; enabled: boolean } }>({
    method: 'GET',
    path: `${base}/protocol`,
    skipAuth: true,
    skipAuthRefresh: true,
    sessionGuard: guard,
    signal,
  });
  if (protocol.waitEvents?.version !== 1 || !protocol.waitEvents.enabled) {
    throw new Error('Live iPhone approval is unavailable. Use TOTP or explicitly retry.');
  }
}

export async function passwordIPhoneLogin(
  peer: Pick<HttpClient, 'request' | 'openEventStream'>,
  options: IPhonePasswordLoginOptions & {
    username: string;
    password: string;
    guard: () => void;
    completeLogin: (complete: (guard: () => void) => Promise<LoginResponse>) => Promise<LoginResponse>;
  },
): Promise<LoginResponse> {
  const { username, password, guard, onPending } = options;
  const signal = options.signal ?? new AbortController().signal;
  const transport = { skipAuth: true, skipAuthRefresh: true, sessionGuard: guard };
  const request = async <T>(args: RequestOptions): Promise<T> =>
    await peer.request<T>({ ...transport, signal, ...args });
  const started = await request<PhoneChallenge>({
    method: 'POST',
    path: '/auth/login',
    body: { username, password, iphone: { action: 'start', clientId: randomUUID() } },
  });
  return await finishPhoneApproval(
    peer,
    started,
    { signal, guard, onPending },
    async ({ requestId, claimant }) =>
      await options.completeLogin(async (completionGuard) => {
        const response = await request<Partial<LoginResponse>>({
          method: 'POST',
          path: '/auth/login',
          sessionGuard: completionGuard,
          body: { username, password, iphone: { action: 'complete', requestId, claimant } },
        });
        const { accessToken, refreshToken, expiresIn, user } = response;
        if (
          typeof accessToken !== 'string' ||
          !accessToken ||
          typeof refreshToken !== 'string' ||
          !refreshToken ||
          !user ||
          typeof user.id !== 'string' ||
          !user.id ||
          typeof user.username !== 'string' ||
          typeof user.role !== 'string' ||
          (user.tenantId !== null && typeof user.tenantId !== 'string') ||
          typeof expiresIn !== 'number' ||
          !Number.isSafeInteger(expiresIn) ||
          expiresIn < 1
        ) {
          throw new Error('Vault did not return a valid login session. Start again.');
        }
        return { accessToken, refreshToken, expiresIn, user, userSealedUnlocked: response.userSealedUnlocked };
      }),
  );
}

export interface PhoneChallenge {
  requestId: string;
  claimant: string;
  comparisonNumber: string;
  expiresAt: number;
  pushStatus?: string;
}

/** One capability, one event stream and one completion. Never replay a decision. */
export async function finishPhoneApproval<T>(
  peer: Pick<HttpClient, 'request' | 'openEventStream'>,
  started: PhoneChallenge,
  { signal, guard, onPending }: IPhonePasswordLoginOptions & { signal: AbortSignal; guard: () => void },
  complete: (proof: Pick<PhoneChallenge, 'requestId' | 'claimant'>) => Promise<T>,
): Promise<T> {
  const transport = { skipAuth: true, skipAuthRefresh: true, sessionGuard: guard };
  const request = async <R>(args: RequestOptions): Promise<R> =>
    await peer.request<R>({ ...transport, signal, ...args });
  const { requestId, claimant, comparisonNumber, expiresAt, pushStatus } = started;
  if (!phoneRequestId.test(requestId) || !phoneCapability.test(claimant))
    throw new Error('Invalid iPhone approval response.');
  const path = `${base}/requests/${requestId}`;
  const capability = { ...transport, mobileLoginClaimant: claimant };
  let completed = false;
  try {
    if (
      !/^\d{2}$/.test(comparisonNumber) ||
      !Number.isSafeInteger(expiresAt) ||
      expiresAt <= Date.now() / 1000 ||
      expiresAt > Date.now() / 1000 + 180
    ) {
      throw new Error('Invalid or expired iPhone approval response.');
    }
    onPending({ comparisonNumber, expiresAt, pushStatus });
    for await (const status of observeMobileStatus({
      requestId,
      expiresAt: expiresAt * 1000,
      signal,
      openEvents: (afterRevision, streamSignal) =>
        peer.openEventStream(`${path}/events`, afterRevision === undefined ? {} : { afterRevision }, {
          ...capability,
          signal: streamSignal,
          requestId,
        }),
      readStatus: async (statusSignal) =>
        await request<{ state: string }>({
          method: 'GET',
          path,
          mobileLoginClaimant: claimant,
          signal: statusSignal,
        }),
    })) {
      if (status.state === 'pending') continue;
      if (status.state === 'denied') throw new Error('iPhone approval was denied.');
      if (status.state === 'expired') throw new Error('iPhone approval expired. Start again.');
      if (status.state !== 'approved') throw new Error('iPhone approval is no longer available.');
      signal.throwIfAborted();
      guard();
      const session = await complete({ requestId, claimant });
      completed = true;
      return session;
    }
    throw new Error('iPhone approval expired. Start again.');
  } finally {
    if (!completed) {
      try {
        await peer.request({ method: 'DELETE', path, ...capability, signal: AbortSignal.timeout(3000) });
      } catch {
        /* The same request will expire. */
      }
    }
  }
}
