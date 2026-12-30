import type { Command } from 'commander';
import { PhoneConsentError } from '../../lib/phone-consent.js';
import { getRuntimeProfile } from '../../lib/config/store.js';
import { client } from '../../lib/client.js';
import { authorizeSSO } from '../../lib/oauth-approval.js';

export function registerAuthorization(sso: Command): void {
  sso
    .command('authorize')
    .description('Authorize a single PKCE request over private Node IPC')
    .action(async () => {
      const profile = getRuntimeProfile();
      if (
        !profile ||
        !process.connected ||
        !process.send ||
        process.stdin.isTTY ||
        !process.argv.includes('--no-plugins') ||
        process.env.ZNVAULT_LOCAL === '1' ||
        ['ZNVAULT_USERNAME', 'ZNVAULT_PASSWORD', 'ZNVAULT_API_KEY'].some((key) => process.env[key] !== undefined)
      ) {
        throw new Error('SSO requires private IPC, --no-plugins and an explicit native profile.');
      }
      const controller = new AbortController();
      const cancel = (): void => {
        controller.abort();
      };
      const events = ['SIGINT', 'SIGTERM', 'disconnect'] as const;
      for (const event of events) process.once(event, cancel);
      try {
        let raw = '';
        process.stdin.setEncoding('utf8');
        for await (const chunk of process.stdin) {
          raw += String(chunk);
          if (raw.length > 8192) throw new Error('Invalid SSO request.');
        }
        const input = JSON.parse(raw) as Parameters<typeof authorizeSSO>[2];
        const code = await authorizeSSO(client, profile, input, controller.signal, (number) => {
          console.error(
            'SSO for %s at %s. Choose %s in ZnVault Authenticator.',
            JSON.stringify(input.redirectUri),
            JSON.stringify(input.origin),
            number,
          );
        });
        controller.signal.throwIfAborted();
        process.send(code);
      } catch (error) {
        const status = (error as { statusCode?: number } | null)?.statusCode;
        if (controller.signal.aborted) throw new Error('SSO cancelled.');
        if (error instanceof PhoneConsentError) throw error;
        if (status === 401)
          throw new Error('Vault session expired or revoked. Recover the session before retrying.');
        if (status === 429) throw new Error('Too many requests. Wait before retrying SSO.');
        if (status === 409)
          throw new Error('Check the paired iPhone and whether another CLI is renewing this profile.');
        if (
          error instanceof Error &&
          ['iPhone approval was denied.', 'iPhone approval expired. Start again.'].includes(error.message)
        )
          throw new Error(error.message);
        if (error instanceof Error && error.message === 'MOBILE_AUTH_EVENTS_EXPIRED')
          throw new Error('iPhone approval expired.');
        throw new Error(
          'SSO did not complete. Check access, consent and paired iPhone availability before explicitly retrying.',
        );
      } finally {
        for (const event of events) process.removeListener(event, cancel);
      }
    });
}
