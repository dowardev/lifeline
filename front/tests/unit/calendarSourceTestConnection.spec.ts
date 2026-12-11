import { describe, expect, test, vi, beforeEach } from 'vitest'

const { serviceMock } = vi.hoisted(() => ({
  serviceMock: { testConnection: vi.fn() },
}))

vi.mock('@/services/calendarSourceService', (): Record<string, unknown> => ({
  calendarSourceService: serviceMock,
}))

import { CalendarSourceController } from '@/controllers/calendarSourceController'

describe('CalendarSourceController.testConnection - what a feed carries', () => {
  beforeEach((): void => {
    vi.clearAllMocks()
  })

  test('an ICS feed reports its events and its tasks separately', async (): Promise<void> => {
    serviceMock.testConnection.mockResolvedValue({ ok: true, event_count: 27, task_count: 3 })

    const outcome = await new CalendarSourceController().testConnection({
      type: 'google',
      url: 'https://cal.example.com/feed.ics',
    })

    expect(outcome.ok).toBe(true)
    expect(outcome.eventCount).toBe(27)
    expect(outcome.taskCount).toBe(3)
    expect(outcome.message).toContain('27 eventos')
    expect(outcome.message).toContain('3 tareas')
  })

  test('a feed that carries only tasks still reports both counts', async (): Promise<void> => {
    serviceMock.testConnection.mockResolvedValue({ ok: true, event_count: 0, task_count: 4 })

    const outcome = await new CalendarSourceController().testConnection({
      type: 'google',
      url: 'https://cal.example.com/feed.ics',
    })

    expect(outcome.eventCount).toBe(0)
    expect(outcome.taskCount).toBe(4)
  })

  test('a server that reports no counts keeps the plain message', async (): Promise<void> => {
    serviceMock.testConnection.mockResolvedValue({ ok: true })

    const outcome = await new CalendarSourceController().testConnection({
      type: 'caldav',
      url: 'https://dav.example.com',
    })

    expect(outcome.message).toBe('Conexión verificada')
    expect(outcome.eventCount).toBeUndefined()
    expect(outcome.taskCount).toBeUndefined()
  })
})
