import {describe, expect, it, vi} from 'vitest';
import {enrollIPhone} from '../../src/lib/iphone-pairing.js';
import type {ApprovalSession} from '../../src/lib/session-approval.js';

const requestId = '93ad3f24-a60d-4961-8c31-3e6912212262';
const deviceId = '35784069-e1e2-449b-bdaa-beca0ae8d194';
const installationId = 'fb7843e5-2cc0-49d2-a7f5-93185e0d943e';
const origin = 'https://vault.example.test';

function fixture(accept: boolean, responseOrigin = origin) {
  const expiresAt = Math.floor(Date.now() / 1000) + 60;
  const invitation = {requestId, deviceId, installationId, origin:responseOrigin, expiresAt,
    claimant:Buffer.alloc(32, 1).toString('base64url'), payload:Buffer.from('{}').toString('base64'), username:'operator'};
  let confirmed = false;
  const read = vi.fn(async (_method: string, path: string, _body?: unknown) => {
    if (path.endsWith('/protocol')) return {waitEvents:{version:1,enabled:true}};
    if (path.endsWith('/confirm')) {confirmed = true; return {confirmed:true};}
    if (path.endsWith('/cancel')) return {cancelled:true};
    if (path.endsWith('/pairings')) return invitation;
    return {state:confirmed ? 'consumed' : 'claimed', comparisonCode:'ABCD-1234', expiresAt};
  });
  let advance!: () => void;
  const changed = new Promise<void>(resolve => {advance = resolve;});
  const session: ApprovalSession = {
    origin, profileName:'fixture', account:'tenant/operator', check:vi.fn(),
    request:read as ApprovalSession['request'],
    async *openEvents(path, body, signal, expectedId) {
      expect(path).toBe(`/auth/mfa/iphone/pairings/${requestId}/events`);
      expect(body).toEqual({});
      expect(expectedId).toBe(requestId);
      yield {type:'changed',version:1,requestId,revision:'1'};
      try {await Promise.race([changed, new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), {once:true}))]);}
      finally {if (signal.aborted) return;}
      yield {type:'changed',version:1,requestId,revision:'2'};
    },
  };
  const onQr = vi.fn();
  const compareCode = vi.fn(async () => {if (accept) setImmediate(advance); return accept;});
  return {session,read,onQr,compareCode,invitation,
    run:() => enrollIPhone(session,{name:'Second iPhone', password:'synthetic password',totpCode:'123456',onQr,compareCode})};
}

describe('iPhone pairing from the terminal', () => {
  it('presents the Authenticator QR and succeeds only after confirmation and consumption', async () => {
    const f = fixture(true);
    expect(await f.run()).toEqual({deviceId});
    expect(JSON.parse(f.onQr.mock.calls[0][0] as string)).toEqual({version:1,...f.invitation});
    expect(f.compareCode).toHaveBeenCalledWith('ABCD-1234',expect.any(AbortSignal));
    expect(f.read.mock.calls.filter(([,path])=>path.endsWith('/confirm'))).toEqual([['POST',`/auth/mfa/iphone/pairings/${requestId}/confirm`,{},expect.any(AbortSignal)]]);
    expect(f.read.mock.calls.some(([,path])=>path.endsWith('/cancel'))).toBe(false);
  });

  it('cancels without confirming if the codes do not match', async () => {
    const f = fixture(false);
    await expect(f.run()).rejects.toThrow('Pairing cancelled');
    expect(f.read.mock.calls.some(([,path])=>path.endsWith('/confirm'))).toBe(false);
    expect(f.read.mock.calls.filter(([,path])=>path.endsWith('/cancel'))).toHaveLength(1);
  });

  it('never displays a QR for a different Vault', async () => {
    const f = fixture(true, 'https://other.example.test');
    await expect(f.run()).rejects.toThrow('Invalid iPhone pairing response');
    expect(f.onQr).not.toHaveBeenCalled();
    expect(f.read.mock.calls.filter(([,path])=>path.endsWith('/cancel'))).toHaveLength(1);
  });
});
