import { beforeEach, describe, expect, test, vi } from 'vitest'

const { ssoClientMock, fetchMock } = vi.hoisted(() => ({
  ssoClientMock: {
    refreshToken: vi.fn(),
    dpopService: { createDpopProof: vi.fn() },
  },
  fetchMock: vi.fn(),
}))

vi.mock('@/ssoClientAccessor', (): Record<string, unknown> => ({
  getSSOClientOrNull: (): unknown => ssoClientMock,
  getSSOClient: (): unknown => ssoClientMock,
}))

import { apiClient } from '@/services/apiClient'

const ACCESS_TOKEN_KEY = '@dowardev/sso-client:token'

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

describe('apiClient - the DPoP proof', () => {
  beforeEach((): void => {
    vi.clearAllMocks()
    localStorage.clear()
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
    ssoClientMock.dpopService.createDpopProof.mockResolvedValue('signed-proof')
  })

  test('a request with a session carries a proof signed for that request', async (): Promise<void> => {
    const token = jwtWithExpiry(Math.floor(Date.now() / 1000) + 3600)
    localStorage.setItem(ACCESS_TOKEN_KEY, token)
    fetchMock.mockResolvedValue(jsonResponse({ ok: true }))

    await apiClient.executeQuery({ url: '/events' })

    expect(ssoClientMock.dpopService.createDpopProof).toHaveBeenCalledTimes(1)
    const [htm, htu, accessToken] = ssoClientMock.dpopService.createDpopProof.mock.calls[0]
    expect(htm).toBe('GET')
    expect(htu).toMatch(/^https?:\/\/[^/]+\/api\/v1\/events$/)
    expect(accessToken).toBe(token)
    const headers = fetchMock.mock.calls[0][1].headers as Record<string, string>
    expect(headers.DPoP).toBe('signed-proof')
    expect(headers.Authorization).toBe(`Bearer ${token}`)
  })

  test('the query string is not part of the signed URI', async (): Promise<void> => {
    localStorage.setItem(
      ACCESS_TOKEN_KEY,
      jwtWithExpiry(Math.floor(Date.now() / 1000) + 3600),
    )
    fetchMock.mockResolvedValue(jsonResponse({ ok: true }))

    await apiClient.executeQuery({ url: '/events', params: { from: '2026-01-01' } })

    const [, htu] = ssoClientMock.dpopService.createDpopProof.mock.calls[0]
    expect(htu).not.toContain('?')
    expect(htu).toMatch(/^https?:\/\/[^/]+\/api\/v1\/events$/)
  })

  test('a write signs the method it uses', async (): Promise<void> => {
    localStorage.setItem(
      ACCESS_TOKEN_KEY,
      jwtWithExpiry(Math.floor(Date.now() / 1000) + 3600),
    )
    fetchMock.mockResolvedValue(jsonResponse({ ok: true }))

    await apiClient.executeMutation({ url: '/events', data: { title: 'one' } })

    const [htm] = ssoClientMock.dpopService.createDpopProof.mock.calls[0]
    expect(htm).toBe('POST')
    const headers = fetchMock.mock.calls[0][1].headers as Record<string, string>
    expect(headers.DPoP).toBe('signed-proof')
  })

  test('a request without a session travels without a proof', async (): Promise<void> => {
    fetchMock.mockResolvedValue(jsonResponse({ ok: true }))

    await apiClient.executeQuery({ url: '/events' })

    expect(ssoClientMock.dpopService.createDpopProof).not.toHaveBeenCalled()
    const headers = fetchMock.mock.calls[0][1].headers as Record<string, string>
    expect(headers.DPoP).toBeUndefined()
  })

  test('a signing failure does not break the request', async (): Promise<void> => {
    localStorage.setItem(
      ACCESS_TOKEN_KEY,
      jwtWithExpiry(Math.floor(Date.now() / 1000) + 3600),
    )
    ssoClientMock.dpopService.createDpopProof.mockRejectedValue(
      new Error('DPoP key pair not initialized'),
    )
    fetchMock.mockResolvedValue(jsonResponse({ ok: true }))

    const result = await apiClient.executeQuery({ url: '/events' })

    expect(result).toEqual({ ok: true })
    const headers = fetchMock.mock.calls[0][1].headers as Record<string, string>
    expect(headers.DPoP).toBeUndefined()
    expect(headers.Authorization).toMatch(/^Bearer /)
  })
})
