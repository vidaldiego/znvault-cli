import {phoneCapability, phoneRequestId} from './iphone-password-login.js';
import {observeMobileStatus} from './mobile-auth/mobile-auth-wait.js';
import type {ApprovalSession} from './session-approval.js';

const base = '/auth/mfa/iphone';
interface EnrollmentOptions {
  name: string;
  password: string;
  totpCode: string;
  signal?: AbortSignal;
  onQr: (qr: string) => void;
  compareCode: (code: string, signal: AbortSignal) => Promise<boolean>;
}

interface PairingResponse {
  requestId: string;
  deviceId: string;
  claimant: string;
  expiresAt: number;
  payload: string;
  installationId: string;
  origin: string;
  username: string;
}

export async function enrollIPhone(session: ApprovalSession, options: EnrollmentOptions): Promise<{deviceId:string}> {
  const name = options.name.trim();
  if (!name || name.length>128 || Array.from(name).some(character=>character.charCodeAt(0)<32 || character.charCodeAt(0)===127) || !/^\d{6}$/.test(options.totpCode)) {
    throw new Error('Enter a device name and a six-digit TOTP code.');
  }
  const protocol = await session.request<{waitEvents?: {version:number;enabled:boolean}}>('GET',`${base}/protocol`,undefined,options.signal);
  if (protocol.waitEvents?.version !== 1 || !protocol.waitEvents.enabled) throw new Error('Live iPhone pairing is unavailable. Explicitly retry.');
  const response = await session.request<PairingResponse>('POST',`${base}/pairings`,
    {name,password:options.password,totpCode:options.totpCode,mode:'qr'},options.signal);
  const {requestId,deviceId,claimant,expiresAt,payload,installationId,origin,username} = response;
  if (!phoneRequestId.test(requestId)) throw new Error('Invalid iPhone pairing response.');
  const path = `${base}/pairings/${requestId}`;
  let complete = false, confirmed = false;
  try {
    const remaining = expiresAt*1000-Date.now();
    if (!phoneRequestId.test(deviceId) || !phoneRequestId.test(installationId) || !phoneCapability.test(claimant) || origin !== session.origin ||
      typeof username !== 'string' || username.length<1 || username.length>256 || typeof payload !== 'string' || payload.length>8192 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(payload) || !Number.isSafeInteger(expiresAt) || remaining<=0 || remaining>330000) {
      throw new Error('Invalid iPhone pairing response.');
    }
    const deadline = AbortSignal.timeout(remaining);
    const signal = options.signal ? AbortSignal.any([options.signal,deadline]) : deadline;
    signal.throwIfAborted();
    options.onQr(JSON.stringify({version:1,requestId,deviceId,claimant,expiresAt,payload,installationId,origin,username}));
    for await (const status of observeMobileStatus({requestId,expiresAt:expiresAt*1000,signal,
      openEvents:(afterRevision,eventSignal)=>session.openEvents(`${path}/events`,afterRevision===undefined?{}:{afterRevision},eventSignal,requestId),
      readStatus:async statusSignal=>await session.request<{state:string;comparisonCode?:string}>('GET',path,undefined,statusSignal),
    })) {
      if (status.state==='pending') continue;
      if (status.state==='claimed' && !confirmed) {
        if (!status.comparisonCode || !/^[A-F0-9]{4}-[A-F0-9]{4}$/.test(status.comparisonCode)) throw new Error('Invalid iPhone comparison code.');
        if (!await options.compareCode(status.comparisonCode,signal)) throw new Error('Pairing cancelled.');
        const result = await session.request<{confirmed?:unknown}>('POST',`${path}/confirm`,{},signal);
        if (result.confirmed!==true) throw new Error('Vault did not confirm the iPhone.');
        confirmed = true;
        continue;
      }
      if (confirmed && (status.state==='approved' || status.state==='claimed')) continue;
      if (confirmed && status.state==='consumed') {complete=true;return {deviceId};}
      throw new Error('iPhone pairing is no longer available.');
    }
    throw new Error('iPhone pairing expired.');
  } finally {
    if (!complete) {
      try {await session.request('POST',`${path}/cancel`,{},AbortSignal.timeout(3000));} catch { /* The same invitation will expire. */ }
    }
  }
}
