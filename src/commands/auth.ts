import { Option, type Command } from 'commander';
import { readFileSync, existsSync } from 'node:fs';

import React from 'react';
import { render } from 'ink';
import { client } from '../lib/client.js';
import { requirePhoneTerminal } from '../lib/phone-consent.js';
import {
  getCredentials,
  clearCredentials,
  setConfigValue,
  getAllConfig,
  getConfigPath,
  getActiveProfileName,
  listProfiles,
  createProfile,
  deleteProfile,
  switchProfile,
  renameProfile,
  getProfile,
  DEFAULT_PROFILE,
  CONFIG_DEFAULTS,
  authenticationFingerprint,
  getConfig,
  mutateProfileAuthentication,
  type Profile,
} from '../lib/config.js';
import {getRuntimeProfile, setRuntimeProfile} from '../lib/config/store.js';
import { promptUsername, promptPassword, promptTotp, promptSelect } from '../lib/prompts.js';
import * as output from '../lib/output.js';
import { webLogin, isWebLoginSupported } from '../lib/web-login.js';
import { terminalQrLogin, terminalCliRecovery } from '../lib/qr-login-presentation.js';
import {coordinateCliRecovery, retireStoredCliRecovery} from '../lib/cli-recovery.js';
import { registerProfileApiKeyCommands } from './profile-api-key.js';

/**
 * Read password from a file.
 * The file should contain the password on the first line.
 * Trailing newlines are stripped.
 */
function readPasswordFromFile(filePath: string): string {
  if (!existsSync(filePath)) {
    throw new Error(`Password file not found: ${filePath}`);
  }
  const content = readFileSync(filePath, 'utf-8');
  // Take first line only, strip trailing whitespace
  const password = content.split('\n')[0].trimEnd();
  if (!password) {
    throw new Error(`Password file is empty: ${filePath}`);
  }
  return password;
}

import { ProfileManager } from '../tui/ProfileManager.js';

// ============================================================================
// Option Interfaces
// ============================================================================

interface LoginOptions {
  username?: string;
  password?: string;
  passwordFile?: string;
  totp?: string;
  json?: boolean;
  web?: boolean;
  iphone?: boolean;
  qr?: boolean;
  recover?: boolean;
  rememberIphone?: boolean;
}

interface LogoutOptions {
  json?: boolean;
  all?: boolean;
}

interface JsonOutputOptions {
  json?: boolean;
  server?: boolean;
}

interface ServerWhoamiResponse {
  authMethod?: unknown;
  user?: {
    id?: unknown;
    username?: unknown;
    role?: unknown;
    tenantId?: unknown;
    tenant_id?: unknown;
  };
}

function requiredServerIdentityString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.length < 1 || /[\0\r\n]/.test(value)) {
    throw new Error(`Invalid ${field} in server identity response`);
  }
  return value;
}

function nullableServerTenantId(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  return requiredServerIdentityString(value, 'tenantId');
}

interface ConfigGetOptions {
  json?: boolean;
}

interface ProfileListOptions {
  json?: boolean;
}

interface ProfileCurrentOptions {
  json?: boolean;
}

interface ProfileCreateOptions {
  vaultUrl?: string;
  insecure?: boolean;
  copyFrom?: string;
  use?: boolean;
}

interface ProfileDeleteOptions {
  force?: boolean;
}

interface ProfileShowOptions {
  json?: boolean;
}

export function registerAuthCommands(program: Command): void {
  const rememberFlags = new Set<boolean>();
  // Login command
  program
    .command('login')
    .description('Authenticate with the vault server')
    .option('-u, --username <username>', 'Username')
    .option('-p, --password <password>', 'Password (WARNING: visible in process list - prefer --password-file)')
    .option('--password-file <path>', 'Read password from file (more secure than -p)')
    .option('-t, --totp <code>', 'TOTP code (if 2FA enabled)')
    .option('--web', 'Login via web browser (supports 2FA and passkeys)')
    .addOption(new Option('--iphone', 'Use password and send an approval to all eligible iPhones')
      .conflicts(['web', 'qr', 'recover', 'totp']))
    .addOption(new Option('--qr', 'Sign in by scanning a terminal QR with ZnVault Authenticator')
      .conflicts(['web', 'recover', 'username', 'password', 'passwordFile', 'totp', 'json']))
    .addOption(new Option('--remember-iphone', 'Allow this same iPhone to recover the CLI for 30 days (requires --qr)')
      .conflicts(['web', 'recover', 'username', 'password', 'passwordFile', 'totp', 'json']))
    .addOption(new Option('--no-remember-iphone', 'Disable remembered iPhone recovery for this profile (requires --qr)')
      .conflicts(['web', 'recover', 'username', 'password', 'passwordFile', 'totp', 'json']))
    .on('option:remember-iphone', () => {rememberFlags.add(true);})
    .on('option:no-remember-iphone', () => {rememberFlags.add(false);})
    .addOption(new Option('--recover', 'Recover a remembered CLI session with the original iPhone')
      .conflicts(['web', 'qr', 'rememberIphone', 'username', 'password', 'passwordFile', 'totp']))
    .option('--json', 'Output as JSON')
    .hook('preAction', command => {
      const options = command.opts<LoginOptions>();
      if (rememberFlags.size > 1) command.error('Conflicting --remember-iphone and --no-remember-iphone options.');
      if (options.rememberIphone !== undefined && !options.qr) command.error('--remember-iphone / --no-remember-iphone requires --qr.');
      if (options.qr || options.recover) {
        if (options.qr && command.optsWithGlobals().json === true) command.error('Device login requires terminal output; --json is incompatible.');
        if (options.qr && (!process.stdin.isTTY || !process.stdout.isTTY)) command.error('Device login requires an interactive terminal.');
        if (getProfile(getActiveProfileName())?.apiKey || process.env.ZNVAULT_API_KEY !== undefined) command.error('Device login requires a human profile without an API key.');
      }
      if ((options.rememberIphone || options.recover) && ['ZNVAULT_USERNAME', 'ZNVAULT_PASSWORD'].some(key => process.env[key] !== undefined)) {
        command.error('Remembered iPhone login cannot use environment credentials.');
      }
    })
    .action(async (options: LoginOptions, command: Command) => {
      const profileName = getActiveProfileName();
      const previous = getRuntimeProfile();setRuntimeProfile(profileName);

      try {
        const ambientAuth = ['ZNVAULT_API_KEY', 'ZNVAULT_USERNAME', 'ZNVAULT_PASSWORD'].some(key => process.env[key] !== undefined);
        if (!options.web && !options.iphone && !options.qr && !options.recover && options.username === undefined &&
            options.password === undefined && options.passwordFile === undefined && options.totp === undefined &&
            !options.json && command.optsWithGlobals().json !== true && !['true', '1'].includes(process.env.CI ?? '') &&
            process.stdin.isTTY && process.stdout.isTTY && !ambientAuth && !getProfile(profileName)?.apiKey) {
          const method = await promptSelect('How do you want to sign in?', [
            {name: 'iPhone (scan QR; remember this CLI when available)', value: 'qr'},
            {name: 'Web browser', value: 'web'}, {name: 'Username and password', value: 'password'},
            {name: 'Password and iPhone approval', value: 'iphone'},
          ]);
          options.qr = method === 'qr';options.web = method === 'web';options.iphone = method === 'iphone';
        }
        if (options.recover || options.iphone) {
          if (options.json) throw new Error('iPhone approval requires interactive confirmation without --json.');
          requirePhoneTerminal();
        }
        // Web-based login flow
        if (options.web || options.qr || options.recover) {
          if (!isWebLoginSupported()) {
            output.error('Web login requires Node.js 18+ with fetch API support');
            process.exit(1);
          }

          // QR admits the full profile/protocol before retirement or policy mutation.
          const preference = getProfile(profileName)?.cliRecoveryPreference;
          const rememberIphone = options.rememberIphone ?? (preference === 'off' ? false : 'auto');
          if (!options.recover && !options.qr) await retireStoredCliRecovery(profileName);
          if (options.qr && getProfile(profileName)?.cliRecoveryPreference !== preference) {
            throw new Error('CLI recovery preference changed. Start login again.');
          }
          const result = options.recover ? await (async () => {
            try {const receipt = await coordinateCliRecovery(client, terminalCliRecovery);
              const credentials = getCredentials();if (!credentials || getProfile(profileName)?.authGeneration !== receipt.authGeneration) throw new Error('CLI recovery session changed.');return {success: true as const, user: {id: credentials.userId, username: credentials.username, role: credentials.role, tenantId: credentials.tenantId, mfaVerified: true}};
            } catch (error) {return {success: false as const, error: error instanceof Error ? error.message : 'CLI recovery failed.'};}
          })() : options.qr ?
            await terminalQrLogin(client, {rememberIphone, expectedPreference: preference ?? null,beforeStart:async expected=>{
              let prepared = await retireStoredCliRecovery(profileName,expected);
              if (!prepared) throw new Error('CLI profile changed. Start login again.');
              if (options.rememberIphone !== undefined) {
                const snapshot = authenticationFingerprint(prepared);
                prepared = mutateProfileAuthentication(profileName,current=>{
                  if (authenticationFingerprint(current) !== snapshot) throw new Error('CLI profile changed. Start login again.');
                  return {...current,cliRecoveryPreference:options.rememberIphone ? 'auto' : 'off'};
                });
              }
              return prepared;
            }}) : await webLogin(client.getBaseUrl());

          if (!result.success) {
            if (options.json) {
              output.json({ success: false, error: result.error });
            } else {
              output.error(result.error ?? 'Web login failed');
            }
            process.exit(1);
          }

          if (options.json) {
            output.json({
              success: true,
              profile: profileName,
              user: result.user,
            });
          } else {
            output.success(`Login successful (profile: ${profileName})`);
            output.keyValue({
              'User ID': result.user?.id ?? 'N/A',
              'Username': result.user?.username ?? 'N/A',
              'Role': result.user?.role ?? 'N/A',
              'Tenant': result.user?.tenantId ?? 'None (superadmin)',
              'MFA Verified': result.user?.mfaVerified ? 'Yes' : 'No',
            });
            console.log('\nSession stored. Auto-refreshes when needed (valid for 7 days of inactivity).');
            const recovery = getProfile(profileName)?.cliRecovery;
            if (recovery?.state === 'active') console.log('Original iPhone recovery deadline: ' + new Date(recovery.expiresAtSec*1000).toLocaleString());
          }
          return;
        }

        // Standard interactive login
        if (!options.iphone) await retireStoredCliRecovery(profileName);
        let snapshot = authenticationFingerprint(getProfile(profileName) ?? {...CONFIG_DEFAULTS});
        const origin = client.getBaseUrl(), pin = client.getTlsSpkiSha256(), insecure = getConfig().insecure;
        const username = options.username ?? await promptUsername();

        // Password resolution: file > CLI arg > interactive prompt
        let password: string;
        if (options.passwordFile) {
          password = readPasswordFromFile(options.passwordFile);
        } else if (options.password) {
          // Warn about CLI password visibility (unless in CI)
          if (process.env.CI !== 'true') {
            output.warn('Password passed via -p is visible in process list. Consider using --password-file instead.');
          }
          password = options.password;
        } else {
          password = await promptPassword();
        }

        // Only prompt for TOTP if not running in CI mode and credentials weren't provided via CLI
        const hasPasswordOption = options.password != null || options.passwordFile != null;
        const isNonInteractive = process.env.CI === 'true' || (options.username != null && hasPasswordOption);
        const totp = options.totp ?? (isNonInteractive || options.iphone ? undefined : await promptTotp());

        const spinner = output.spinner('Authenticating...').start();

        const controller = new AbortController();
        const interrupt = (): void => {controller.abort(new Error('Login cancelled.'));};
        if (options.iphone) process.on('SIGINT',interrupt);
        try {
          const checkProfile = (current: Profile): void => {
            if (authenticationFingerprint(current) !== snapshot || client.getBaseUrl() !== origin ||
                client.getTlsSpkiSha256() !== pin || getConfig().insecure !== insecure) {
              throw new Error('CLI profile changed while entering credentials. Start login again.');
            }
          };
          const response = options.iphone
            ? await client.loginWithIPhone(username,password,{signal:controller.signal,onPending:pending => {
              spinner.stop();
              console.error(`Password login for ${JSON.stringify(username)} at ${new URL(origin).origin}.`);
              console.error(`Approve in ZnVault Authenticator using ${pending.comparisonNumber}.`);
              if (pending.pushStatus !== 'sent') console.error('Open Requests in Authenticator to find the pending approval.');
            },beforeStart:async current => {
              checkProfile(current);
              const prepared = await retireStoredCliRecovery(profileName,snapshot);
              if (!prepared) throw new Error('CLI profile changed. Start login again.');
              snapshot = authenticationFingerprint(prepared);
            }},checkProfile)
            : await client.login(username,password,totp,checkProfile);

          spinner.succeed(`Login successful (profile: ${profileName})`);

          if (options.json) {
            output.json({
              success: true,
              profile: profileName,
              user: {
                id: response.user.id,
                username: response.user.username,
                role: response.user.role,
                tenantId: response.user.tenantId ?? null,
              },
            });
          } else {
            output.keyValue({
              'User ID': response.user.id,
              'Username': response.user.username,
              'Role': response.user.role,
              'Tenant': response.user.tenantId ?? 'None (superadmin)',
            });

            // Session persists via refresh token (7 days) - auto-refreshes when needed
            console.log('\nSession stored. Auto-refreshes when needed (valid for 7 days of inactivity).');
          }
        } catch (err) {
          spinner.fail('Login failed');
          throw err;
        } finally {if (options.iphone) process.removeListener('SIGINT',interrupt);}
      } catch (err) {
        output.error(err instanceof Error ? err.message : String(err));
        process.exit(1);
      } finally {setRuntimeProfile(previous);}
    });

  // Logout command
  program
    .command('logout')
    .description('Revoke the server session and clear stored credentials')
    .option('--all', 'Revoke all sessions and refresh tokens for this user')
    .option('--json', 'Output as JSON')
    .action(async (options: LogoutOptions) => {
      const profileName = getActiveProfileName();
      const previous = getRuntimeProfile();setRuntimeProfile(profileName);
      const hadCredentials = getCredentials() !== undefined;
      const initial = getProfile(profileName), remembered = initial?.cliRecovery !== undefined;
      let remoteError: string | undefined;
      try {
        if (hadCredentials && (!remembered || options.all)) {
          await client.post(options.all ? '/auth/logout-all' : '/auth/logout', {});
        }
      } catch (error) {
        remoteError = error instanceof Error
          ? error.message
          : typeof error === 'string' ? error : 'Unknown server revocation error';
      } finally {
        try {
        if (remembered) {
          try {await retireStoredCliRecovery(profileName);} catch (error) {remoteError = error instanceof Error ? error.message : 'CLI recovery retirement remains pending.';}
        } else {clearCredentials({expectedGeneration: initial?.authGeneration});}
        } finally {setRuntimeProfile(previous);}
      }

      if (remoteError !== undefined) {
        const message = `Local credentials cleared, but server revocation failed: ${remoteError}`;
        if (options.json) output.json({success: false, profile: profileName, message});
        else output.error(message);
        process.exitCode = 1;
        return;
      }

      if (options.json) {
        output.json({ success: true, profile: profileName, message: options.all ? 'Logged out from all sessions' : 'Logged out successfully' });
      } else {
        output.success(`${options.all ? 'Logged out from all sessions' : 'Logged out successfully'} (profile: ${profileName})`);
      }
    });

  // Whoami command
  program
    .command('whoami')
    .description('Show current authenticated user')
    .option('--server', 'Verify the current identity with the configured vault server')
    .option('--json', 'Output as JSON')
    .action(async (options: JsonOutputOptions) => {
      const credentials = getCredentials();
      const profileName = getActiveProfileName();

      if (!credentials && !options.server) {
        output.error(`Not logged in (profile: ${profileName}). Run "znvault login" first.`);
        process.exit(1);
      }

      if (options.server) {
        const response = await client.get<ServerWhoamiResponse>('/auth/me');
        if (!response.user || (response.authMethod !== 'jwt' && response.authMethod !== 'api-key')) {
          throw new Error('Invalid server identity response');
        }
        const data = {
          authMethod: response.authMethod,
          profile: profileName,
          role: requiredServerIdentityString(response.user.role, 'role'),
          serverOrigin: new URL(client.getBaseUrl()).origin,
          serverVerified: true,
          tenantId: nullableServerTenantId(response.user.tenantId ?? response.user.tenant_id),
          tlsSpkiSha256: client.getTlsSpkiSha256(),
          userId: requiredServerIdentityString(response.user.id, 'userId'),
          username: requiredServerIdentityString(response.user.username, 'username'),
        };

        if (options.json) output.json(data);
        else output.keyValue(data);
        return;
      }

      if (!credentials) {
        throw new Error('Local credentials unexpectedly unavailable');
      }

      const data = {
        profile: profileName,
        userId: credentials.userId,
        username: credentials.username,
        role: credentials.role,
        tenantId: credentials.tenantId ?? 'None',
        accessTokenExpires: new Date(credentials.expiresAt).toLocaleString(),
        note: 'Access token auto-refreshes; your login session (refresh token) lasts ~7 days.',
      };

      if (options.json) {
        output.json(data);
      } else {
        output.keyValue(data);
      }
    });

  // Config command
  const configCmd = program
    .command('config')
    .description('Manage CLI configuration');

  configCmd
    .command('set <key> <value>')
    .description('Set a configuration value (url, insecure, timeout, defaultTenant)')
    .action(async (key: string, value: string) => {
      const profileName = getActiveProfileName(), previous = getRuntimeProfile();setRuntimeProfile(profileName);
      try {
      const validKeys = ['url', 'insecure', 'timeout', 'defaultTenant'];
      if (!validKeys.includes(key)) {
        output.error(`Invalid config key. Valid keys: ${validKeys.join(', ')}`);
        process.exit(1);
      }

      let parsedValue: string | boolean | number = value;
      if (key === 'insecure') {
        parsedValue = value === 'true';
      } else if (key === 'timeout') {
        parsedValue = parseInt(value, 10);
        if (isNaN(parsedValue)) {
          output.error('Timeout must be a number (milliseconds)');
          process.exit(1);
        }
      }

      if (key === 'url' && getProfile(profileName)?.url !== parsedValue) await retireStoredCliRecovery(profileName);
      setConfigValue(key as 'url' | 'insecure' | 'timeout', parsedValue as never);
      output.success(`Set ${key} = ${parsedValue} (profile: ${getActiveProfileName()})`);
      } finally {setRuntimeProfile(previous);}
    });

  configCmd
    .command('get [key]')
    .description('Get configuration value(s)')
    .option('--json', 'Output as JSON')
    .action((key: string | undefined, options: ConfigGetOptions) => {
      const config = getAllConfig();

      if (key) {
        if (!(key in config)) {
          output.error(`Unknown config key: ${key}`);
          process.exit(1);
        }
        console.log(config[key]);
      } else {
        if (options.json) {
          output.json(config);
        } else {
          output.keyValue(config);
        }
      }
    });

  configCmd
    .command('path')
    .description('Show config file path')
    .action(() => {
      console.log(getConfigPath());
    });

  // ============================================================================
  // Profile Management Commands
  // ============================================================================

  const profileCmd = program
    .command('profile')
    .description('Manage configuration profiles');

  registerProfileApiKeyCommands(profileCmd);

  // List profiles
  profileCmd
    .command('list')
    .alias('ls')
    .description('List all profiles')
    .option('--json', 'Output as JSON')
    .action((options: ProfileListOptions) => {
      const profiles = listProfiles();

      if (profiles.length === 0) {
        output.warn('No profiles configured');
        return;
      }

      if (options.json) {
        output.json(profiles);
      } else {
        console.log('\nProfiles:\n');
        for (const profile of profiles) {
          const activeMarker = profile.active ? ' (active)' : '';
          const authMarker = profile.hasApiKey ? ' [API key]' : profile.hasCredentials ? ' [JWT]' : '';
          console.log(`  ${profile.active ? '→' : ' '} ${profile.name}${activeMarker}${authMarker}`);
          console.log(`      URL: ${profile.url}`);
        }
        console.log('');
      }
    });

  // Show current profile
  profileCmd
    .command('current')
    .description('Show current active profile')
    .option('--json', 'Output as JSON')
    .action((options: ProfileCurrentOptions) => {
      const profileName = getActiveProfileName();
      const profile = getProfile(profileName);

      if (!profile) {
        output.warn(`Profile '${profileName}' not found`);
        return;
      }

      const data = {
        name: profileName,
        url: profile.url,
        insecure: profile.insecure,
        timeout: profile.timeout,
        defaultTenant: profile.defaultTenant,
        authMethod: profile.apiKey ? 'API Key' : profile.credentials ? 'JWT' : 'None',
        hasApiKey: !!profile.apiKey,
        apiKeyPrefix: profile.apiKey ? profile.apiKey.substring(0, 12) + '...' : undefined,
        hasCredentials: !!profile.credentials,
        loggedInAs: profile.credentials?.username,
      };

      if (options.json) {
        output.json(data);
      } else {
        output.keyValue(data);
      }
    });

  // Create profile
  profileCmd
    .command('create <name>')
    .description('Create a new profile')
    .option('--vault-url <url>', 'Vault server URL')
    .option('-k, --insecure', 'Skip TLS certificate verification')
    .option('--copy-from <profile>', 'Copy settings from existing profile')
    .option('--use', 'Switch to this profile after creating')
    .action((name: string, options: ProfileCreateOptions) => {
      try {
        createProfile(name, {
          url: options.vaultUrl,
          insecure: options.insecure,
          copyFrom: options.copyFrom,
        });
        output.success(`Created profile '${name}'`);

        if (options.use) {
          switchProfile(name);
          output.success(`Switched to profile '${name}'`);
        }
      } catch (err) {
        output.error(err instanceof Error ? err.message : String(err));
        process.exit(1);
      }
    });

  // Use/switch profile
  profileCmd
    .command('use <name>')
    .alias('switch')
    .description('Switch to a different profile')
    .action((name: string) => {
      try {
        switchProfile(name);
        const profile = getProfile(name);
        output.success(`Switched to profile '${name}'`);
        if (profile) {
          console.log(`  URL: ${profile.url}`);
          if (profile.credentials) {
            console.log(`  Logged in as: ${profile.credentials.username}`);
          }
        }
      } catch (err) {
        output.error(err instanceof Error ? err.message : String(err));
        process.exit(1);
      }
    });

  // Delete profile
  profileCmd
    .command('delete <name>')
    .alias('rm')
    .description('Delete a profile')
    .option('-f, --force', 'Skip confirmation')
    .action(async (name: string, options: ProfileDeleteOptions) => {
      try {
        if (name === DEFAULT_PROFILE) throw new Error(`Cannot delete the '${DEFAULT_PROFILE}' profile`);
        if (!getProfile(name)) throw new Error(`Profile '${name}' not found`);
        if (!options.force) {
          const profile = getProfile(name);
          if (profile?.credentials) {
            output.warn(`Profile '${name}' has stored credentials that will be deleted`);
          }
        }

        await retireStoredCliRecovery(name);
        deleteProfile(name);
        output.success(`Deleted profile '${name}'`);
      } catch (err) {
        output.error(err instanceof Error ? err.message : String(err));
        process.exit(1);
      }
    });

  // Rename profile
  profileCmd
    .command('rename <old-name> <new-name>')
    .description('Rename a profile')
    .action(async (oldName: string, newName: string) => {
      try {
        if (oldName === DEFAULT_PROFILE) throw new Error(`Cannot rename the '${DEFAULT_PROFILE}' profile`);
        if (!getProfile(oldName)) throw new Error(`Profile '${oldName}' not found`);
        if (getProfile(newName)) throw new Error(`Profile '${newName}' already exists`);
        await retireStoredCliRecovery(oldName);
        renameProfile(oldName, newName);
        output.success(`Renamed profile '${oldName}' to '${newName}'`);
      } catch (err) {
        output.error(err instanceof Error ? err.message : String(err));
        process.exit(1);
      }
    });

  // Show profile details
  profileCmd
    .command('show [name]')
    .description('Show profile details')
    .option('--json', 'Output as JSON')
    .action((name: string | undefined, options: ProfileShowOptions) => {
      const profileName = name ?? getActiveProfileName();
      const profile = getProfile(profileName);

      if (!profile) {
        output.error(`Profile '${profileName}' not found`);
        process.exit(1);
      }

      const data = {
        name: profileName,
        url: profile.url,
        insecure: profile.insecure,
        timeout: profile.timeout,
        defaultTenant: profile.defaultTenant ?? 'None',
        authMethod: profile.apiKey ? 'API Key' : profile.credentials ? 'JWT' : 'None',
        hasApiKey: !!profile.apiKey,
        apiKeyPrefix: profile.apiKey ? profile.apiKey.substring(0, 12) + '...' : undefined,
        hasCredentials: !!profile.credentials,
        loggedInAs: profile.credentials?.username ?? 'Not logged in',
        role: profile.credentials?.role,
        tenantId: profile.credentials?.tenantId ?? 'None',
      };

      if (options.json) {
        output.json(data);
      } else {
        output.keyValue(data);
      }
    });

  // Interactive profile selector
  profileCmd
    .command('select')
    .description('Interactively select a profile to switch to')
    .action(async () => {
      const profiles = listProfiles();

      if (profiles.length === 0) {
        output.warn('No profiles configured. Create one with "znvault profile create <name>"');
        return;
      }

      if (profiles.length === 1) {
        output.info(`Only one profile available: ${profiles[0].name}`);
        return;
      }

      // Build choices with profile info
      const choices = profiles.map((p) => {
        const activeMarker = p.active ? ' (current)' : '';
        const authMarker = p.hasApiKey ? ' [API key]' : p.hasCredentials ? ' [JWT]' : '';
        return {
          name: `${p.name}${activeMarker}${authMarker} - ${p.url}`,
          value: p.name,
        };
      });

      try {
        const selected = await promptSelect('Select profile', choices);

        if (profiles.find(p => p.name === selected)?.active) {
          output.info(`Already using profile '${selected}'`);
          return;
        }

        switchProfile(selected);
        const profile = getProfile(selected);
        output.success(`Switched to profile '${selected}'`);
        if (profile) {
          console.log(`  URL: ${profile.url}`);
          if (profile.apiKey) {
            console.log(`  Auth: API key (${profile.apiKey.substring(0, 12)}...)`);
          } else if (profile.credentials) {
            console.log(`  Logged in as: ${profile.credentials.username}`);
          }
        }
      } catch (err) {
        // User cancelled (Ctrl+C)
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- message may be undefined
        if ((err as Error).message?.includes('User force closed')) {
          return;
        }
        throw err;
      }
    });

  // TUI Profile Manager
  profileCmd
    .command('tui')
    .alias('ui')
    .description('Open interactive profile manager')
    .action(() => {
      const { waitUntilExit } = render(React.createElement(ProfileManager));
      void waitUntilExit();
    });
}
