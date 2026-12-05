// Path: znvault-cli/src/commands/unseal.ts

import { type Command, Option } from 'commander';
import {runIPhoneApproval, reportApprovalError} from './user-sealed.js';
import {withApprovalSession} from '../lib/session-approval.js';

import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { client } from '../lib/client.js';
import { promptInput } from '../lib/prompts.js';
import * as output from '../lib/output.js';
import * as visual from '../lib/visual.js';
import { formatDuration } from '../lib/format-helpers.js';
import {
  hasAutoUnsealSecret,
  generateTOTPCode,
  storeAutoUnsealSecret,
  clearAutoUnsealSecret,
  parseOTPAuthURI,
  getActiveProfileName,
  hasApiKey,
} from '../lib/config.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

interface UnsealStatusResponse {
  unsealed: boolean;
  unsealedUntil: string | null;
  method: 'otp' | 'device' | 'iphone' | null;
  deviceId?: string;
  scope: string;
  remainingSeconds: number;
}

interface UnsealOptions {
  otp?: boolean;
  device?: boolean;
  auto?: boolean;
  iphone?: boolean;
  iphoneDevice?: string;
  scope?: 'crypto' | 'root';
  json?: boolean;
}

interface UnsealStatusOptions {
  json?: boolean;
  scope?: 'crypto' | 'root';
}

interface SealOptions {
  json?: boolean;
  scope?: 'crypto' | 'root' | 'all';
}

interface ChallengeResponse {
  challenge: string;
  expiresAt: string;
}

interface SecureEnclaveSignOutput {
  success: boolean;
  signature?: string;
  error?: string;
}

interface SecureEnclaveCheckOutput {
  success: boolean;
  exists: boolean;
  error?: string;
}

/**
 * Get path to the Secure Enclave helper binary
 */
function getSecureEnclaveHelperPath(): string | null {
  const possiblePaths = [
    // Development: relative to CLI dist
    join(__dirname, '..', '..', 'secure-enclave', '.build', 'release', 'znvault-secure-enclave'),
    // Installed: same directory as CLI
    join(__dirname, '..', 'bin', 'znvault-secure-enclave'),
    // System-wide
    '/usr/local/bin/znvault-secure-enclave',
    // Homebrew
    '/opt/homebrew/bin/znvault-secure-enclave',
  ];

  for (const path of possiblePaths) {
    if (existsSync(path)) {
      return path;
    }
  }

  return null;
}

// Track whether we're using software keys
let useSoftwareKey = false;

/**
 * Check if a software key exists
 */
function detectKeyType(): 'software' | 'secure_enclave' | 'none' {
  const helperPath = getSecureEnclaveHelperPath();
  if (!helperPath) return 'none';

  // Try software key first (more likely if Secure Enclave isn't properly signed)
  try {
    const env = { ...process.env, ZNVAULT_USE_SOFTWARE_KEYS: '1' };
    const result = execFileSync(helperPath, ['check'], {
      encoding: 'utf-8',
      stdio: ['pipe', 'pipe', 'pipe'],
      env,
    });
    const parsed = JSON.parse(result.trim()) as SecureEnclaveCheckOutput;
    if (parsed.exists) return 'software';
  } catch {
    // Ignore - key detection failure is expected when no key exists
  }

  // Try Secure Enclave
  try {
    const result = execFileSync(helperPath, ['check'], {
      encoding: 'utf-8',
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const parsed = JSON.parse(result.trim()) as SecureEnclaveCheckOutput;
    if (parsed.exists) return 'secure_enclave';
  } catch {
    // Ignore - key detection failure is expected when no key exists
  }

  return 'none';
}

/**
 * Execute Secure Enclave helper command
 * Uses execFileSync to prevent shell injection vulnerabilities
 */
// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters
function execSecureEnclaveHelper<T>(args: string[]): T {
  const helperPath = getSecureEnclaveHelperPath();
  if (!helperPath) {
    throw new Error(
      'Secure Enclave helper not found. Please build it first:\n' +
      '  cd znvault-cli/secure-enclave && swift build -c release'
    );
  }

  try {
    const env = useSoftwareKey ? { ...process.env, ZNVAULT_USE_SOFTWARE_KEYS: '1' } : process.env;
    // Use execFileSync with array args to prevent shell injection
    const result = execFileSync(helperPath, args, {
      encoding: 'utf-8',
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    return JSON.parse(result.trim()) as T;
  } catch (err: unknown) {
    const error = err as { stderr?: string; stdout?: string; message?: string };
    if (error.stdout) {
      try {
        return JSON.parse(error.stdout.trim()) as T;
      } catch {
        // Fall through - stdout wasn't valid JSON
      }
    }
    throw new Error(error.stderr ?? error.message ?? 'Unknown error');
  }
}

export function registerUnsealCommands(program: Command): void {
  const unsealCmd = program
    .command('unseal')
    .description('Unseal the vault for crypto operations');

  // Main unseal command (auto-select method)
  unsealCmd
    .option('--otp', 'Force OTP unseal')
    .option('--device', 'Force device unseal')
    .option('--auto', 'Auto-unseal using stored TOTP secret (no prompts)')
    .option('--iphone', 'Send crypto approval to all eligible iPhones')
    .option('--iphone-device <id>', 'Select a ready iPhone (requires --iphone)')
    .addOption(new Option('--scope <scope>', 'Unseal scope').choices(['crypto', 'root']))
    .option('--json', 'Output as JSON')
    .action(async (options: UnsealOptions) => {
      if ([options.auto, options.otp, options.device, options.iphone].filter(Boolean).length > 1
        || (options.iphoneDevice && !options.iphone)) {
        reportApprovalError(new Error('SESSION_APPROVAL_METHOD_REQUIRED'), options.json); return;
      }
      if (options.iphone) {
        try {await runIPhoneApproval('unseal', options);} catch (error) {reportApprovalError(error, options.json);}
        return;
      }
      try {
        if (options.auto) {
          // Auto-unseal using stored TOTP secret
          await unsealWithAutoOTP(options);
        } else if (options.otp) {
          // User explicitly requested OTP
          await unsealWithOTP(options);
        } else if (options.device) {
          // User explicitly requested device
          await unsealWithDevice(options);
        } else {
          // Auto-detect: try auto-unseal first if configured
          if (hasAutoUnsealSecret()) {
            output.info('Auto-unseal secret detected. Using --auto mode.');
            output.info('(Use --otp or --device to override)');
            console.log();
            await unsealWithAutoOTP(options);
            return;
          }

          // Try device on macOS if enrolled
          if (os.platform() === 'darwin') {
            const keyType = detectKeyType();
            if (keyType !== 'none') {
              const method = keyType === 'software' ? 'device key' : 'Touch ID';
              output.info(`Device key detected. Using ${method} for unseal.`);
              output.info('(Use --otp to force OTP unseal instead)');
              console.log();
              await unsealWithDevice(options);
              return;
            }
          }
          // Fallback to OTP
          await unsealWithOTP(options);
        }
      } catch (err) {
        output.error(err instanceof Error ? err.message : String(err));
        process.exit(1);
      }
    });

  // Unseal status subcommand
  unsealCmd
    .command('status')
    .description('Check current unseal status')
    .addOption(new Option('--scope <scope>', 'Scope to query').choices(['crypto', 'root']))
    .option('--json', 'Output as JSON')
    .action(async (options: UnsealStatusOptions) => {
      const spinner = output.spinner('Checking unseal status...').start();

      try {
        const scope = options.scope ?? unsealCmd.opts<UnsealOptions>().scope;
        const status = hasApiKey() && (scope === undefined || scope === 'crypto')
          ? await client.get<UnsealStatusResponse>('/v1/auth/unseal/status')
          : await withApprovalSession(async session => await session.request<UnsealStatusResponse>(
            'GET', `/v1/auth/unseal/status?scope=${scope ?? 'crypto'}`));
        spinner.stop();

        if (options.json) {
          output.json(status);
          return;
        }

        const statusData: Record<string, { value: string; status?: 'success' | 'warning' | 'error' | 'info' }> = {
          'Scope': {value: status.scope},
          'Unsealed': {
            value: status.unsealed ? 'Yes' : 'No',
            status: status.unsealed ? 'success' : 'warning'
          },
        };

        if (status.unsealed) {
          statusData.Method = { value: status.method ?? 'unknown' };
          statusData.Expires = { value: status.unsealedUntil ?? 'unknown' };
          statusData.Remaining = {
            value: formatDuration(status.remainingSeconds),
            status: status.remainingSeconds < 60 ? 'warning' : 'info'
          };
        }

        console.log();
        console.log(visual.statusBox('UNSEAL STATUS', statusData));
        console.log();
      } catch (err) {
        spinner.fail('Failed to check unseal status');
        output.error(err instanceof Error ? err.message : String(err));
        process.exit(1);
      }
    });

  // Seal command (revoke unseal)
  program
    .command('seal')
    .description('Close approval in this session (default: crypto; all includes User-Sealed)')
    .addOption(new Option('--scope <scope>', 'Scope to close').choices(['crypto', 'root', 'all']))
    .option('--json', 'Output as JSON')
    .action(async (options: SealOptions) => {
      const spinner = output.spinner('Sealing vault...').start();

      try {
        const scope = options.scope ?? 'crypto';
        if (hasApiKey() && scope === 'crypto') await client.post('/v1/auth/unseal/seal', {});
        else await withApprovalSession(async session => await session.request('POST', `/v1/auth/unseal/seal?scope=${scope}`, {}));
        spinner.succeed(`${scope === 'all' ? 'Crypto, root and User-Sealed' : scope} approval closed`);

        if (options.json) {
          output.json({ sealed: true, scope });
        } else {
          output.success(`${scope === 'all' ? 'Crypto, root and User-Sealed' : scope} access closed in this session.`);
        }
      } catch (err) {
        spinner.fail('Failed to seal vault');
        output.error(err instanceof Error ? err.message : String(err));
        process.exit(1);
      }
    });

  // Setup auto-unseal subcommand
  unsealCmd
    .command('setup-auto')
    .description('Configure auto-unseal with your TOTP secret (for dev convenience)')
    .option('--secret <secret>', 'TOTP secret (Base32 string from your authenticator setup)')
    .option('--uri <uri>', 'otpauth:// URI (from QR code)')
    .option('--code <code>', 'Current TOTP code (retrieves secret from server)')
    .action(async (options: { secret?: string; uri?: string; code?: string }) => {
      try {
        let secret: string;

        if (options.code) {
          // Retrieve secret from server using TOTP code
          const spinner = output.spinner('Retrieving TOTP secret from server...').start();
          try {
            const result = await client.post<{ secret: string; message: string }>(
              '/auth/2fa/reveal-secret',
              { totpCode: options.code }
            );
            secret = result.secret;
            spinner.succeed('TOTP secret retrieved from server');
          } catch (err) {
            spinner.fail('Failed to retrieve secret');
            throw err;
          }
        } else if (options.uri) {
          // Parse otpauth:// URI
          secret = parseOTPAuthURI(options.uri);
          output.info('Parsed TOTP secret from URI');
        } else if (options.secret) {
          secret = options.secret;
        } else {
          // Prompt for code or secret
          console.log();
          output.info('Enter your current TOTP code to auto-configure, or provide the secret directly.');
          console.log();
          const input = await promptInput('TOTP code or secret');
          if (!input) {
            output.error('No input provided');
            process.exit(1);
          }

          // Check if it's a 6-digit code
          if (/^\d{6}$/.test(input)) {
            // It's a TOTP code - retrieve secret from server
            const spinner = output.spinner('Retrieving TOTP secret from server...').start();
            try {
              const result = await client.post<{ secret: string; message: string }>(
                '/auth/2fa/reveal-secret',
                { totpCode: input }
              );
              secret = result.secret;
              spinner.succeed('TOTP secret retrieved from server');
            } catch (err) {
              spinner.fail('Failed to retrieve secret');
              throw err;
            }
          } else if (input.startsWith('otpauth://')) {
            // It's an otpauth URI
            secret = parseOTPAuthURI(input);
          } else {
            // Assume it's the secret directly
            secret = input;
          }
        }

        // Store the secret
        storeAutoUnsealSecret(secret);

        const profileName = getActiveProfileName();
        console.log();
        output.success(`Auto-unseal configured for profile "${profileName}"`);
        output.info('You can now use "znvault unseal --auto" or just "znvault unseal"');
        console.log();

        // Show a test code to verify it works
        const testCode = generateTOTPCode();
        output.info(`Current TOTP code: ${testCode}`);
        output.info('Verify this matches your authenticator app to confirm setup is correct.');
      } catch (err) {
        output.error(err instanceof Error ? err.message : String(err));
        process.exit(1);
      }
    });

  // Clear auto-unseal subcommand
  unsealCmd
    .command('clear-auto')
    .description('Remove auto-unseal configuration')
    .action(() => {
      try {
        if (!hasAutoUnsealSecret()) {
          output.info('No auto-unseal secret configured for this profile.');
          return;
        }

        clearAutoUnsealSecret();
        output.success('Auto-unseal configuration removed.');
      } catch (err) {
        output.error(err instanceof Error ? err.message : String(err));
        process.exit(1);
      }
    });

  // Show auto-unseal status subcommand
  unsealCmd
    .command('auto-status')
    .description('Check if auto-unseal is configured')
    .action(() => {
      const profileName = getActiveProfileName();
      const configured = hasAutoUnsealSecret();

      if (configured) {
        output.success(`Auto-unseal is configured for profile "${profileName}"`);
        output.info('Use "znvault unseal --auto" or just "znvault unseal" to auto-unseal.');
      } else {
        output.info(`Auto-unseal is not configured for profile "${profileName}"`);
        output.info('Use "znvault unseal setup-auto" to configure.');
      }
    });
}

async function unsealWithOTP(options: UnsealOptions): Promise<void> {
  // Prompt for TOTP code
  const code = await promptInput('Enter your TOTP code');

  if (!code || !/^\d{6}$/.test(code)) {
    output.error('TOTP code must be 6 digits');
    process.exit(1);
  }

  const spinner = output.spinner('Unsealing with OTP...').start();

  try {
    const result = await client.post<UnsealStatusResponse>('/v1/auth/unseal', {
      totpCode: code,
      ...(options.scope ? {scope: options.scope} : {}),
    });

    spinner.succeed('Vault unsealed');

    if (options.json) {
      output.json(result);
      return;
    }

    console.log();
    output.success(`Crypto access granted for ${formatDuration(result.remainingSeconds)}`);
    console.log();
  } catch (err) {
    spinner.fail('Unseal failed');
    throw err;
  }
}

async function unsealWithAutoOTP(options: UnsealOptions): Promise<void> {
  if (!hasAutoUnsealSecret()) {
    output.error('No auto-unseal secret configured.');
    output.info('Run "znvault unseal setup-auto" to configure.');
    process.exit(1);
  }

  const spinner = output.spinner('Generating TOTP code and unsealing...').start();

  try {
    // Generate TOTP code from stored secret
    const code = generateTOTPCode();

    const result = await client.post<UnsealStatusResponse>('/v1/auth/unseal', {
      totpCode: code,
      ...(options.scope ? {scope: options.scope} : {}),
    });

    spinner.succeed('Vault unsealed (auto)');

    if (options.json) {
      output.json(result);
      return;
    }

    console.log();
    output.success(`Crypto access granted for ${formatDuration(result.remainingSeconds)}`);
    console.log();
  } catch (err) {
    spinner.fail('Auto-unseal failed');
    throw err;
  }
}

async function unsealWithDevice(options: UnsealOptions): Promise<void> {
  // Check platform
  if (os.platform() !== 'darwin') {
    output.error('Device unseal via Secure Enclave is only available on macOS.');
    output.info('On other platforms, use --otp or the dashboard for WebAuthn.');
    process.exit(1);
  }

  // Check if Secure Enclave helper exists
  const helperPath = getSecureEnclaveHelperPath();
  if (!helperPath) {
    output.error('Secure Enclave helper not found.');
    output.info('Please build it first:');
    console.log('  cd znvault-cli/secure-enclave && swift build -c release');
    process.exit(1);
  }

  // Detect key type (software or Secure Enclave)
  const checkSpinner = output.spinner('Checking for enrolled device...').start();
  const keyType = detectKeyType();

  if (keyType === 'none') {
    checkSpinner.fail('No device key found');
    output.info('This device is not enrolled. Use "znvault device enroll" first.');
    process.exit(1);
  }

  useSoftwareKey = keyType === 'software';
  checkSpinner.succeed(`Device key found (${keyType === 'software' ? 'software' : 'Secure Enclave'})`)

  // Get challenge from server
  const challengeSpinner = output.spinner('Getting challenge from server...').start();
  let challenge: string;
  try {
    const result = await client.post<ChallengeResponse>('/v1/auth/unseal/challenge', options.scope ? {scope: options.scope} : {});
    challenge = result.challenge;
    challengeSpinner.succeed('Challenge received');
  } catch (err) {
    challengeSpinner.fail('Failed to get challenge');
    throw err;
  }

  // Sign challenge with Secure Enclave (Touch ID required)
  console.log();
  output.info('Touch ID required to sign challenge...');
  console.log();

  const signSpinner = output.spinner('Signing challenge with Secure Enclave...').start();
  let signature: string;
  try {
    const signResult = execSecureEnclaveHelper<SecureEnclaveSignOutput>(['sign', challenge]);
    if (!signResult.success || !signResult.signature) {
      throw new Error(signResult.error ?? 'Failed to sign challenge');
    }
    signature = signResult.signature;
    signSpinner.succeed('Challenge signed');
  } catch (err) {
    signSpinner.fail('Failed to sign challenge');
    output.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }

  // Verify signature with server
  const verifySpinner = output.spinner('Verifying signature...').start();
  try {
    const result = await client.post<UnsealStatusResponse>('/v1/auth/unseal/verify', {
      challenge,
      signature,
    });

    verifySpinner.succeed('Vault unsealed');

    if (options.json) {
      output.json(result);
      return;
    }

    console.log();
    output.success(`Crypto access granted for ${formatDuration(result.remainingSeconds)}`);
    output.info('Method: Secure Enclave');
    console.log();
  } catch (err) {
    verifySpinner.fail('Signature verification failed');
    throw err;
  }
}

