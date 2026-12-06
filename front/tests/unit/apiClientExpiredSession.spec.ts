import { beforeEach, describe, expect, test, vi } from 'vitest'

const { ssoClientMock, fetchMock } = vi.hoisted(() => ({
  ssoClientMock: { refreshToken: vi.fn() },
  fetchMock: vi.fn(),
}))

vi.mock('@/ssoClientAccessor', (): Record<string, unknown> => ({
  getSSOClientOrNull: (): unknown => ssoClientMock,
  getSSOClient: (): unknown => ssoClientMock,
}))

import { apiClient } from '@/services/apiClient'

const ACCESS_TOKEN_KEY = '@dowardev/sso-client:token'
const REFRESH_TOKEN_KEY = '@dowardev/sso-client:refresh-token'

/** A JWT whose payload carries the given `exp` (seconds since the epoch). */
function jwtWithExpiry(exp: number): string {
  const payload = btoa(JSON.stringify({ exp })).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')
  return `header.${payload}.signature`
}

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (): string => 'application/json' },
    json: async (): Promise<unknown> => body,
    text: async (): Promise<string> => JSON.stringify(body),
  } as unknown as Response
}

describe('apiClient - a session that expired', () => {
  beforeEach((): void => {
    vi.clearAllMocks()
    localStorage.clear()
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
  })

  test('an expired access token is refreshed before the call goes out', async (): Promise<void> => {
    localStorage.setItem(ACCESS_TOKEN_KEY, jwtWithExpiry(Math.floor(Date.now() / 1000) - 60))
    localStorage.setItem(REFRESH_TOKEN_KEY, 'refresh-me')
    ssoClientMock.refreshToken.mockResolvedValue({ token: jwtWithExpiry(Math.floor(Date.now() / 1000) + 3600) })
    fetchMock.mockResolvedValue(jsonResponse({ ok: true }))

    await apiClient.executeQuery({ url: '/events' })

    expect(ssoClientMock.refreshToken).toHaveBeenCalledWith('refresh-me')
    const headers = fetchMock.mock.calls[0][1].headers as Record<string, string>
    expect(headers.Authorization).toMatch(/^Bearer /)
    expect(headers.Authorization).not.toContain(jwtWithExpiry(Math.floor(Date.now() / 1000) - 60))
  })

  test('a 401 refreshes the session once and retries the request', async (): Promise<void> => {
    const valid = jwtWithExpiry(Math.floor(Date.now() / 1000) + 3600)
    localStorage.setItem(ACCESS_TOKEN_KEY, valid)
    localStorage.setItem(REFRESH_TOKEN_KEY, 'refresh-me')
    ssoClientMock.refreshToken.mockResolvedValue({ token: jwtWithExpiry(Math.floor(Date.now() / 1000) + 7200) })
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ message: 'Token inválido' }, 401))
      .mockResolvedValueOnce(jsonResponse({ ok: true }))

    const result = await apiClient.executeQuery({ url: '/events' })

    expect(result).toEqual({ ok: true })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(ssoClientMock.refreshToken).toHaveBeenCalledTimes(1)
  })

  test('a failed refresh drops the stale token instead of replaying it', async (): Promise<void> => {
    localStorage.setItem(ACCESS_TOKEN_KEY, jwtWithExpiry(Math.floor(Date.now() / 1000) - 60))
    localStorage.setItem(REFRESH_TOKEN_KEY, 'refresh-me')
    ssoClientMock.refreshToken.mockRejectedValue(new Error('refresh token revoked'))
    fetchMock.mockResolvedValue(jsonResponse({ ok: true }))

    await apiClient.executeQuery({ url: '/events' })

    expect(localStorage.getItem(ACCESS_TOKEN_KEY)).toBeNull()
    const headers = fetchMock.mock.calls[0][1].headers as Record<string, string>
    expect(headers.Authorization).toBeUndefined()
  })
})
