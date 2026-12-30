import { createInterface } from 'node:readline/promises';
import { isatty, ReadStream } from 'node:tty';
import { stopSpinnersForPrompt } from './output.js';
import { isQuietMode, isTuiMode } from './output-mode.js';
import type { RequestOptions } from './client/types.js';

export class PhoneConsentError extends Error {}

export function phoneAction({ method, path, body }: RequestOptions): string | undefined {
  if (method !== 'POST') return;
  switch (path.replace(/^\/v1\//, '/').replace(/\/$/, '')) {
    case '/auth/cli/recovery/start': return 'recover this CLI session';
    case '/oauth/iphone/start': return 'authorize SSO';
    case '/auth/unseal/iphone/start': return 'approve unseal';
    case '/user-sealed/approval/iphone/start': return 'approve User-Sealed access';
    case '/auth/login':
      if ((body as { iphone?: { action?: string } } | undefined)?.iphone?.action === 'start') return 'sign in';
  }
}

// The SSO controller uses stdin for a single JSON request and IPC for the code.
// Only an interactive parent passes a separate terminal for human input.
function ssoTerminal(): boolean {
  return process.connected && !!process.send && process.argv.at(-2) === 'sso' &&
    process.argv.at(-1) === 'authorize' && isatty(4);
}

export function requirePhoneTerminal(): void {
  if (process.env.CI || isQuietMode() || !process.stderr.isTTY ||
      process.argv.some(arg => /^(?:-q|--(?:quiet|json|raw|field|print-port|non-interactive|yes))(?:=|$)/.test(arg)) ||
      !(ssoTerminal() || (process.stdin.isTTY && process.stdout.isTTY && isTuiMode()))) {
    throw new PhoneConsentError('iPhone approval requires interactive confirmation. Retry in a terminal without machine output flags.');
  }
}

// A decision is scoped to one outgoing challenge. No cached consent, --yes or pipe.
export async function confirmPhoneRequest(action: string, origin: string, signal?: AbortSignal): Promise<void> {
  requirePhoneTerminal();
  signal?.throwIfAborted();
  stopSpinnersForPrompt();
  const terminal = ssoTerminal() ? new ReadStream(4) : undefined;
  const prompt = createInterface({ input: terminal ?? process.stdin, output: process.stderr, terminal: true });
  const cancelled = new AbortController();
  const stop = (): void => { cancelled.abort(); };
  prompt.once('SIGINT', stop);
  prompt.once('close', stop);
  const timeout = AbortSignal.timeout(30_000);
  const deadline = AbortSignal.any([cancelled.signal, timeout, ...(signal ? [signal] : [])]);
  try {
    const reply = await prompt.question(
      'Send an iPhone request to ' + action + ' at ' + new URL(origin).origin + '? Type yes to send [no] ',
      { signal: deadline },
    );
    deadline.throwIfAborted();
    if (reply.trim().toLowerCase() !== 'yes') throw new PhoneConsentError();
  } catch {
    throw new PhoneConsentError('Cancelled. No iPhone request sent.');
  } finally {
    prompt.close();
    terminal?.destroy();
  }
}
