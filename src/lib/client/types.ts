// Path: src/lib/client/types.ts

/**
 * Internal types for HTTP client module
 */

export interface RequestOptions {
  /** Internal native POST SSE response; bypasses JSON buffering and automatic recovery. */
  _eventStream?: boolean;
  /** Explicit endpoint guarantee; never inferred from method/body/headers. */
  recoveryReplaySafe?: boolean;
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined>;
  skipAuth?: boolean;
  /** Single-use approvals must never be replayed after a 401. */
  skipAuthRefresh?: boolean;
  /** A multi-step approval bound to a specific JTI cannot proactively rotate it. */
  fixedAccessToken?: boolean;
  signal?: AbortSignal;
  /** Check the initiating named profile/family before transport and refresh writes. */
  sessionGuard?: (candidateAccessToken?: string) => void;
  /**
   * Internal access-token proof attached only to /auth/refresh. It lets the
   * server continue an eligible User-Sealed password or linked-passkey
   * capability, including an expired access proof within server policy, without
   * ever placing that capability in the refresh token itself.
   */
  _refreshAccessToken?: string;
  /** One-use initiator proof, allowed only on password/iPhone request status, events and cancel. */
  mobileLoginClaimant?: string;
  /**
   * Additional application headers for endpoints with a header-level
   * contract (currently Recovery Fence v1's Idempotency-Key). Authentication
   * and transport headers are protected and cannot be overridden here.
   */
  headers?: Readonly<Record<string, string>>;
  // Internal: set by the http client when retrying once after a 401
  // refresh. Prevents infinite recursion when the refresh succeeds
  // but the next request still 401s (which would mean the refresh
  // token itself is rejected — surface that to the user as a hard
  // re-login).
  _retriedAfter401Refresh?: boolean;
  // Internal: permit at most one exact tenant-management namespace redirect.
  _followedTenantRedirect?: boolean;
}

export interface MessageResponse {
  message: string;
}

export interface PermissionItem {
  permission: string;
  description: string;
  category: string;
}

export interface PermissionsResponse {
  permissions: PermissionItem[];
  categories: string[];
  total: number;
}

export interface ValidatePermissionsResponse {
  valid: string[];
  invalid: string[];
  allValid: boolean;
}

export interface ValidatePolicyResponse {
  valid: boolean;
  errors?: string[];
}

export interface PolicyAttachmentsResponse {
  users: Array<import('../../types/index.js').PolicyAttachment>;
  roles: Array<import('../../types/index.js').PolicyAttachment>;
}

/**
 * HTTP client configuration
 */
/** Recovery-only frozen native authentication. No refresh, login or global fallback. */
export interface InvocationContext {
  readonly authorization: Readonly<{accessToken?: string; apiKey?: string}>;
  readonly assertCurrent: () => void;
}
export interface ClientConfig {
  invocationContext?: InvocationContext;
  baseUrl: string;
  insecure: boolean;
  timeout: number;
  tlsSpkiSha256?: string;
}
