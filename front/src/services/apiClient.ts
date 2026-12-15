// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2021-2026 Gonzalo Ponce <gonzalo@dowar.xyz>

/**
 * LBDS-231 - the LBDS-231 outbox processor needs to talk to the LifeLine
 * backend (not the SSO). Before this refactor, every request went through
 * `ssoClient.http`, which is the HTTP client the SSO package configures
 * for the SSO's own `apiBaseUrl`. That ended up producing the wrong final
 * URL for some calls (the user's IndexedDB outbox captured a series of
 * 405s on both POST /events and PUT /events), and the SSO client has no
 * good way for a downstream consumer to override the base URL it picks.
 *
 * This module now talks to the LifeLine backend directly via `fetch`,
 * prepending `VITE_API_URL` to every call, and pulls the bearer token
 * straight from the SSO's token storage. The guest-token flow for the
 * anonymous path is preserved.
 *
 * The SSO access token lives an hour. This module does not let it expire
 * under the app's feet: a token that is already expired is refreshed
 * before it is sent, and a 401 refreshes the session and replays the
 * request once. Without that, every call of a session left open for more
 * than an hour answered 401 and the user saw nothing but errors.
 *
 * The SSO also binds the token to the browser's DPoP key (`cnf.jkt`). A
 * bound token that arrives without a proof is refused by the backend
 * ("DPoP proof requerido for this token"), so every authenticated request
 * carries a proof signed over that request.
 */

const API_BASE_URL =
  import.meta.env.VITE_API_URL ?? 'http://localhost:8004/api/v1'

const GUEST_ID_KEY = 'lifeline_guest_id'
const GUEST_TOKEN_KEY = 'lifeline_guest_token'

// The keys the SSO client writes into localStorage. The app reads the
// access token directly (it talks to the LifeLine backend, not to the
// SSO), so it has to know where the client keeps it.
const ACCESS_TOKEN_KEY = '@dowardev/sso-client:token'
const REFRESH_TOKEN_KEY = '@dowardev/sso-client:refresh-token'

/**
 * The part of the SSO client's DPoP service the app needs: a signer that
 * takes the HTTP method, the URI and the access token.
 */
type DpopSigner = {
  createDpopProof: (
    htm: string,
    htu: string,
    accessToken?: string,
  ) => Promise<string>
}

function getGuestId(): string {
  try {
    let id = localStorage.getItem(GUEST_ID_KEY)
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id ?? '')) {
      id = crypto.randomUUID()
      localStorage.setItem(GUEST_ID_KEY, id)
    }
    return id ?? ''
  } catch {
    return ''
  }
}

function guestHeaders(): Record<string, string> {
  try {
    const token = localStorage.getItem(GUEST_TOKEN_KEY)
    if (token) return { 'X-Guest-Id': token }
  } catch {
    // Storage unavailable: fall through to the bootstrap UUID.
  }
  const id = getGuestId()
  return id === '' ? {} : { 'X-Guest-Id': id }
}

let guestTokenRequest: Promise<string | null> | null = null

async function ensureGuestToken(): Promise<string | null> {
  try {
    const stored = localStorage.getItem(GUEST_TOKEN_KEY)
    if (stored) return stored
  } catch {
    // Storage unavailable: fall through to a fresh fetch.
  }
  if (!guestTokenRequest) {
    guestTokenRequest = fetch(
      `${API_BASE_URL}/calendar-sources/guest-token`,
      { method: 'GET', headers: guestHeaders() },
    )
      .then(async (r) => {
        // M-9 (pre-merge review): reset the in-flight promise on every
        // rejection (network or HTTP), not just on a network error. A
        // 401/403 from the guest-token endpoint otherwise leaves a
        // resolved-to-null Promise cached and every subsequent caller
        // gets null until a page reload.
        guestTokenRequest = null
        if (!r.ok) return null
        const data = (await r.json().catch(() => null)) as { token?: string } | null
        if (data && typeof data.token === 'string' && data.token !== '') {
          try {
            localStorage.setItem(GUEST_TOKEN_KEY, data.token)
          } catch {
            // Storage unavailable: use it for this page load only.
          }
          return data.token
        }
        return null
      })
      .catch(() => {
        guestTokenRequest = null
        return null
      })
  }
  return guestTokenRequest
}

/**
 * Reads the bearer token from the SSO client's storage. The SSO client
 * persists it at `@dowardev/sso-client:token` (raw JWT, not JSON-wrapped).
 * We do not need to round-trip through the SSO HTTP layer; we just read
 * the same key the SSO client wrote.
 */
function readAccessToken(): string | null {
  try {
    const raw = localStorage.getItem(ACCESS_TOKEN_KEY)
    if (raw && raw.length > 0) return raw
  } catch {
    // ignore
  }
  return null
}

/**
 * The `exp` claim of a JWT, in seconds since the epoch, or null when it
 * cannot be read. A JWT is signed, not encrypted: its payload is readable
 * (it just cannot be trusted — that is the server's job), which is enough
 * to know that the token is already dead.
 */
function tokenExpiresAt(token: string): number | null {
  try {
    const payload = token.split('.')[1]
    if (!payload) return null
    const normalized = payload.replace(/-/g, '+').replace(/_/g, '/')
    const padded = normalized.padEnd(normalized.length + ((4 - (normalized.length % 4)) % 4), '=')
    const claims = JSON.parse(atob(padded)) as { exp?: unknown }
    return typeof claims.exp === 'number' ? claims.exp : null
  } catch {
    return null
  }
}

/**
 * Whether the token is already past its expiry. A token without an `exp`
 * claim is left to the server to judge.
 */
function isExpired(token: string): boolean {
  const exp = tokenExpiresAt(token)
  if (exp === null) return false
  return exp * 1000 <= Date.now()
}

let refreshRequest: Promise<string | null> | null = null
let refreshBlockedUntil = 0

/**
 * Trade the refresh token for a new access token.
 *
 * The SSO client owns this dance — it signs the DPoP proof and stores the
 * rotated refresh token — so the app asks it instead of reimplementing
 * the protocol. Concurrent callers share one request, and a failed refresh
 * is not retried for a minute, so a revoked refresh token cannot turn
 * every call into a round trip to the SSO.
 */
function refreshAccessToken(): Promise<string | null> {
  if (!refreshRequest) {
    refreshRequest = doRefreshAccessToken().finally(() => {
      refreshRequest = null
    })
  }
  return refreshRequest
}

async function doRefreshAccessToken(): Promise<string | null> {
  if (Date.now() < refreshBlockedUntil) return null
  try {
    const refreshToken = localStorage.getItem(REFRESH_TOKEN_KEY)
    if (!refreshToken) return null
    const { getSSOClientOrNull } = await import('@/ssoClientAccessor')
    const client = getSSOClientOrNull()
    if (!client) return null
    const response = await client.refreshToken(refreshToken)
    const token = response?.token
    if (typeof token !== 'string' || token === '') {
      refreshBlockedUntil = Date.now() + 60_000
      return null
    }
    return token
  } catch {
    refreshBlockedUntil = Date.now() + 60_000
    return null
  }
}

/**
 * Drops the dead access token. The refresh token stays: a transient
 * failure must not cost the user a session that is still recoverable.
 */
function clearExpiredToken(): void {
  try {
    localStorage.removeItem(ACCESS_TOKEN_KEY)
  } catch {
    // Storage unavailable: the token cannot be used anyway.
  }
}

function buildUrl(path: string): string {
  if (path.startsWith('http')) return path
  return `${API_BASE_URL.replace(/\/$/, '')}/${path.replace(/^\//, '')}`
}

/**
 * The headers to send, plus the token they carry. The token comes back
 * because the DPoP proof has to be signed over the very same token that
 * travels in the `Authorization` header.
 */
async function authHeaders(): Promise<{
  headers: Record<string, string>
  token: string | null
}> {
  const token = readAccessToken()
  if (token && !isExpired(token)) {
    return { headers: { Authorization: `Bearer ${token}` }, token }
  }
  // The stored token is expired (or there is none): a refresh token can
  // still bring the session back, and the app must not send a token that
  // the server is going to reject.
  const refreshed = await refreshAccessToken()
  if (refreshed) {
    return { headers: { Authorization: `Bearer ${refreshed}` }, token: refreshed }
  }
  if (token) clearExpiredToken()
  await ensureGuestToken()
  return { headers: guestHeaders(), token: null }
}

/**
 * The `htu` the LifeLine backend recomputes is
 * `scheme://host + baseUrl + pathInfo`: the query string is not part of
 * it. The proof therefore has to be signed over the path alone, or the
 * backend compares it against a different URI and refuses the request.
 */
function proofUri(url: string): string {
  try {
    const parsed = new URL(url, 'http://localhost')
    return `${parsed.origin}${parsed.pathname}`
  } catch {
    return url.split('?')[0]
  }
}

/**
 * The SSO client owns the DPoP key pair and keeps the service private:
 * the package exposes no signer for a third-party origin, and the app
 * needs one because the SSO binds the token to that key. The cast is
 * narrow and it fails soft: if the package ever renames the field, the
 * app falls back to the previous behaviour (a request without a proof)
 * instead of breaking the session.
 */
function dpopSigner(client: unknown): DpopSigner | null {
  const service = (client as { dpopService?: unknown } | null)?.dpopService
  if (!service || typeof (service as DpopSigner).createDpopProof !== 'function') {
    return null
  }
  return service as DpopSigner
}

/**
 * Sign the proof for one request. A missing client, a missing key pair
 * or a signing failure yields no proof: the request then travels without
 * one and the backend answers 401, which is the behaviour the app had
 * before the proof was added.
 */
async function createDpopProof(params: {
  method: string
  url: string
  token: string | null
}): Promise<string | null> {
  if (!params.token) return null
  try {
    const { getSSOClientOrNull } = await import('@/ssoClientAccessor')
    const client = getSSOClientOrNull()
    if (!client) return null
    const signer = dpopSigner(client)
    if (!signer) return null
    return await signer.createDpopProof(
      params.method.toUpperCase(),
      proofUri(params.url),
      params.token,
    )
  } catch {
    return null
  }
}

async function doFetch(params: {
  url: string
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  data?: unknown
}, options: { retried?: boolean } = {}): Promise<unknown> {
  const url = buildUrl(params.url)
  const auth = await authHeaders()
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...auth.headers,
  }
  if (params.data !== undefined) headers['Content-Type'] = 'application/json'

  const proof = await createDpopProof({
    method: params.method,
    url,
    token: auth.token,
  })
  if (proof) headers['DPoP'] = proof

  const init: RequestInit = {
    method: params.method,
    headers,
  }
  if (params.data !== undefined && params.method !== 'GET') {
    init.body = JSON.stringify(params.data)
  }
  const res = await fetch(url, init)
  if (res.status === 401 && !options.retried) {
    // The token may have expired between building the headers and getting
    // the answer. Refresh once and replay the request; a second 401 is a
    // real rejection and is reported as such.
    //
    // Replaying is safe because the 401 comes from the auth middleware,
    // before the handler ran: the request never reached the write it was
    // carrying.
    const refreshed = await refreshAccessToken()
    if (refreshed) return doFetch(params, { retried: true })
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    // H-5 / H-8 (pre-merge review): surface a structured error so the
    // outbox processor can match on `cause.status` directly instead of
    // running a regex over a body slice (which produced false positives
    // like "unauthorized access to this resource" triggering the
    // auth-error path on a 5xx).
    const err = new Error(
      `Request failed with status code ${res.status}`,
    ) as Error & { cause?: { status: number; body: string } }
    err.cause = { status: res.status, body: text.slice(0, 200) }
    if (res.status === 401 || res.status === 403) {
      try {
        // H-6 (pre-merge review): tell the auth store the session is
        // gone so the UI can prompt for re-login instead of silently
        // parking every subsequent write as `failed`.
        const authMod = await import('@/store/authStore')
        const store = authMod.useAuthStore()
        store.markAuthExpired()
      } catch {
        // store not available yet (e.g., in tests) — no-op
      }
    }
    throw err
  }
  const contentType = res.headers.get('content-type') ?? ''
  if (contentType.includes('application/json')) {
    return res.json().catch(() => null)
  }
  return res.text().catch(() => null)
}

export const apiClient = {
  async executeQuery(params: {
    url: string
    params?: Record<string, unknown>
  }): Promise<unknown> {
    const { url, params: queryParams } = params
    if (queryParams && Object.keys(queryParams).length > 0) {
      const qs = new URLSearchParams(
        Object.entries(queryParams).map(([k, v]) => [k, String(v)]),
      ).toString()
      const sep = url.includes('?') ? '&' : '?'
      return doFetch({ url: `${url}${sep}${qs}`, method: 'GET' })
    }
    return doFetch({ url, method: 'GET' })
  },

  async executeMutation(params: {
    url: string
    data?: Record<string, unknown>
    method?: 'POST' | 'PUT'
  }): Promise<unknown> {
    const method = params.method ?? 'POST'
    return doFetch({ url: params.url, method, data: params.data })
  },

  async executeDelete(params: { url: string; data?: unknown }): Promise<unknown> {
    return doFetch({ url: params.url, method: 'DELETE', data: params.data })
  },
}
