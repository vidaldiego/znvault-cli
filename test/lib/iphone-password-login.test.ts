import {describe, expect, it, vi} from 'vitest';
import {passwordIPhoneLogin} from '../../src/lib/iphone-password-login.js';
import type {HttpClient, RequestOptions} from '../../src/lib/client.js';

const requestId = '93ad3f24-a60d-4961-8c31-3e6912212262';
const claimant = Buffer.alloc(32, 2).toString('base64url');
const path = `/auth/mfa/iphone/requests/${requestId}`;

function fixture(state: string) {
  const pending = {requestId,claimant,comparisonNumber:'42',expiresAt:Math.floor(Date.now()/1000)+60,pushStatus:'sent'};
  const request = vi.fn(async (options: RequestOptions) => {
    if (options.path.endsWith('/protocol')) return {waitEvents:{version:1,enabled:true}};
    if (options.path===path) return {state};
    if ((options.body as {iphone?: {action?: string}})?.iphone?.action==='start') return pending;
    return {user:{id:'public-user',username:'operator',role:'user',tenantId:'tenant'},accessToken:'public-token',refreshToken:'public-refresh',expiresIn:3600};
  });
  const openEventStream = vi.fn(async function*() {
    yield {type:'changed' as const,version:1 as const,requestId,revision:'1'};
  });
  const peer = {request,openEventStream} as unknown as HttpClient;
  const onPending = vi.fn();
  return {request,openEventStream,onPending,run:() => passwordIPhoneLogin(peer,{
    username:'tenant/operator', password:'synthetic password', onPending, guard:vi.fn(),completeLogin:async complete=>await complete(vi.fn()),
  })};
}

describe('password login with iPhone approval', () => {
  it('creates one logical request, waits with its own bearer and consumes it once', async () => {
    const f = fixture('approved');
    expect(await f.run()).toMatchObject({user:{id:'public-user'}});
    const login = f.request.mock.calls.map(([option])=>option).filter(option=>option.path==='/auth/login');
    expect(login.map(option=>option.body)).toEqual([
      {username:'tenant/operator',password:'synthetic password',iphone:{action:'start',clientId:expect.any(String)}},
      {username:'tenant/operator',password:'synthetic password',iphone:{action:'complete',claimant,requestId}},
    ]);
    expect(f.openEventStream).toHaveBeenCalledWith(`${path}/events`,{},expect.objectContaining({requestId,mobileLoginClaimant:claimant,skipAuth:true}));
    expect(f.onPending).toHaveBeenCalledWith(expect.objectContaining({comparisonNumber:'42',pushStatus:'sent'}));
    expect(JSON.stringify(f.onPending.mock.calls)).not.toContain(claimant);
  });
  it('does not complete a denied request', async () => {
    const f = fixture('denied');
    await expect(f.run()).rejects.toThrow('denied');
    expect(f.request.mock.calls.filter(([option])=>option.path==='/auth/login')).toHaveLength(1);
    expect(f.request.mock.calls.find(([option])=>option.method==='DELETE')?.[0]).toMatchObject({path,mobileLoginClaimant:claimant,skipAuth:true});
  });
});

describe('replacement login admission', () => {
  it('keeps the existing profile and recovery when Vault rejects the password or has no eligible iPhone', async () => {
    const {HttpClient} = await import('../../src/lib/client.js');
    const {store,getProfile,invalidateAllProfileCaches,setRuntimeProfile} = await import('../../src/lib/config.js');
    const url = 'https://vault.example.test';
    store.set('profiles',{cliFixture:{url,insecure:false,timeout:1000,authGeneration:'original',
      credentials:{accessToken:'public-old-token',refreshToken:'public-old-refresh',expiresAt:Date.now()+60000,userId:'public-user',username:'operator',role:'user',tenantId:'tenant'},
      cliRecovery:{state:'active',grantId:requestId,credential:claimant,origin:url,installationId:requestId,expiresAtSec:Math.floor(Date.now()/1000)+60}}});
    store.set('activeProfile','cliFixture');setRuntimeProfile(null);invalidateAllProfileCaches();
    const prior = structuredClone(getProfile('cliFixture'));
    const client = new HttpClient({baseUrl:url,insecure:false});
    const request = vi.spyOn(client,'request').mockResolvedValueOnce({waitEvents:{version:1,enabled:true}})
      .mockRejectedValueOnce(new Error('Vault rejected the start'));
    const beforeStart = vi.fn(async () => {});
    try {
      await expect(client.loginWithIPhone('tenant/operator','synthetic password',{onPending:vi.fn(),beforeStart})).rejects.toThrow('Vault rejected the start');
      expect(request).toHaveBeenCalledTimes(2);
      expect(beforeStart).not.toHaveBeenCalled();
      expect(getProfile('cliFixture')).toEqual(prior);
    } finally {request.mockRestore();setRuntimeProfile(null);invalidateAllProfileCaches();}
  });
});
