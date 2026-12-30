import { EventEmitter } from 'node:events';
import { createInterface } from 'node:readline/promises';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { confirmPhoneRequest, phoneAction, requirePhoneTerminal } from '../../src/lib/phone-consent.js';
import { spinner } from '../../src/lib/output.js';
import { resetOutputMode, setQuietMode } from '../../src/lib/output-mode.js';

vi.mock('ora', () => ({default: () => ({
  isSpinning: false,
  start() { this.isSpinning = true; return this; },
  stop() { this.isSpinning = false; return this; },
})}));
vi.mock('node:readline/promises', () => ({createInterface: vi.fn()}));

describe('phone challenge boundaries', () => {
  it.each(['/auth/cli/recovery/start', '/v1/oauth/iphone/start', '/v1/auth/unseal/iphone/start',
    '/v1/user-sealed/approval/iphone/start'])('protects %s and leaves cancellation available', path => {
    expect(phoneAction({method: 'POST', path})).toBeTruthy();
    for (const step of ['cancel', 'complete', 'status', 'events']) {
      expect(phoneAction({method: 'POST', path: path.replace(/start$/, step)})).toBeUndefined();
    }
  });
  it('distinguishes a new password/iPhone challenge from TOTP, completion and refresh', () => {
    const method = 'POST', path = '/auth/login';
    expect(phoneAction({method, path, body: {iphone: {action: 'start'}}})).toBeTruthy();
    expect(phoneAction({method, path, body: {iphone: {action: 'complete'}}})).toBeUndefined();
    expect(phoneAction({method, path, body: {totpCode: '000000'}})).toBeUndefined();
    expect(phoneAction({method, path: '/auth/refresh'})).toBeUndefined();
  });
});

describe('interactive consent admission', () => {
  const streams = [process.stdin, process.stdout, process.stderr];
  const argv = process.argv;
  const saved = streams.map(s => Object.getOwnPropertyDescriptor(s, 'isTTY'));
  beforeEach(() => {
    resetOutputMode();
    vi.stubEnv('CI', undefined);
    vi.stubEnv('GITHUB_ACTIONS', undefined);
    vi.stubEnv('ZNVAULT_QUIET', undefined);
    process.argv = ['node', 'znvault'];
    for (const stream of streams) Object.defineProperty(stream, 'isTTY', {configurable: true, value: true});
  });
  afterEach(() => {
    resetOutputMode();
    streams.forEach((s, i) => {
      if (saved[i]) Object.defineProperty(s, 'isTTY', saved[i]!);
      else Reflect.deleteProperty(s, 'isTTY');
    });
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    process.argv = argv;
  });
  it.each([0, 1, 2])('rejects redirected fd %i', fd => {
    Object.defineProperty(streams[fd], 'isTTY', {configurable: true, value: false});
    expect(requirePhoneTerminal).toThrow(/interactive confirmation/);
  });
  it.each(['--raw', '--json', '--field=x', '--yes', '--quiet', '-q', '--print-port'])('refuses %s on a TTY', flag => {
    process.argv.push(flag);
    expect(requirePhoneTerminal).toThrow(/interactive confirmation/);
  });
  it('refuses CI and quiet mode even with a terminal', () => {
    vi.stubEnv('CI', '1');
    expect(requirePhoneTerminal).toThrow(/interactive confirmation/);
    vi.stubEnv('CI', undefined);
    setQuietMode(true);
    expect(requirePhoneTerminal).toThrow(/interactive confirmation/);
  });
  it('releases the terminal before reading a decision and leaves the prompt visible', async () => {
    const progress = spinner('Authenticating').start();
    expect(progress.isSpinning).toBe(true);
    const prompt = Object.assign(new EventEmitter(), {
      question: async () => { expect(progress.isSpinning).toBe(false); return 'yes'; },
      close: vi.fn(),
    });
    vi.mocked(createInterface).mockReturnValueOnce(prompt as never);
    await confirmPhoneRequest('sign in', 'https://vault.example.test');
    expect(progress.isSpinning).toBe(false);
  });
  it.each(['', 'no', 'y', 'yes', 'YES'])('checks the exact reply %j and always closes the prompt', async reply => {
    const prompt = Object.assign(new EventEmitter(), {question: vi.fn().mockResolvedValue(reply), close: vi.fn()});
    vi.mocked(createInterface).mockReturnValueOnce(prompt as never);
    const decision = confirmPhoneRequest('sign in', 'https://vault.example.test');
    if (reply.toLowerCase() === 'yes') await expect(decision).resolves.toBeUndefined();
    else await expect(decision).rejects.toThrow('No iPhone request sent');
    expect(createInterface).toHaveBeenCalledWith(expect.objectContaining({input: process.stdin, output: process.stderr}));
    expect(prompt.close).toHaveBeenCalledOnce();
  });
});
