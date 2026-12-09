// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2021-2026 Gonzalo Ponce <gonzalo@dowar.xyz>

import { describe, expect, test, vi, beforeEach } from 'vitest'
import type { ExternalCalendarEvent } from '@/services/externalEventService'
import type { ExternalTask } from '@/services/externalTaskService'
import type { ExternalContact } from '@/services/externalContactService'

const state = vi.hoisted(() => ({
  events: [] as ExternalCalendarEvent[],
  tasks: [] as ExternalTask[],
  contacts: [] as ExternalContact[],
  calls: { events: 0, tasks: 0, contacts: 0 },
}))

vi.mock('@/services/externalEventService', () => ({
  externalEventService: {
    listExternalEvents: async (): Promise<ExternalCalendarEvent[]> => {
      state.calls.events += 1
      return state.events
    },
  },
}))

vi.mock('@/services/externalTaskService', () => ({
  externalTaskService: {
    listExternalTasks: async (): Promise<ExternalTask[]> => {
      state.calls.tasks += 1
      return state.tasks
    },
  },
}))

vi.mock('@/services/externalContactService', () => ({
  externalContactService: {
    listExternalContacts: async (): Promise<ExternalContact[]> => {
      state.calls.contacts += 1
      return state.contacts
    },
  },
}))

import { SourceDataController } from '@/controllers/sourceDataController'

function event(params: { id: number; sourceId: number | null }): ExternalCalendarEvent {
  return {
    key: `ext-${params.id}`,
    title: `Event ${params.id}`,
    date_start: '2026-12-01T10:00:00.000Z',
    sourceId: params.sourceId,
    sourceName: 'Feed',
    sourceColor: '#3880ff',
  }
}

function task(params: { id: number; sourceId: number | null }): ExternalTask {
  return {
    key: `ext-task-${params.id}`,
    title: `Task ${params.id}`,
    due_at: '2026-12-02T10:00:00.000Z',
    sourceId: params.sourceId,
    sourceName: 'Feed',
  }
}

function contact(params: { id: number; sourceId: number | null }): ExternalContact {
  return {
    key: `ext-contact-${params.id}`,
    id: params.id,
    displayName: `Contact ${params.id}`,
    email: `contact${params.id}@example.com`,
    phone: '',
    sourceId: params.sourceId,
    sourceName: 'Feed',
  }
}

beforeEach(() => {
  state.events = []
  state.tasks = []
  state.contacts = []
  state.calls = { events: 0, tasks: 0, contacts: 0 }
})

describe('SourceDataController', () => {
  test('returns only the events the given source contributed', async () => {
    state.events = [event({ id: 1, sourceId: 7 }), event({ id: 2, sourceId: 9 })]
    state.tasks = [task({ id: 3, sourceId: 7 })]
    state.contacts = [contact({ id: 5, sourceId: 7 })]

    const items = await new SourceDataController().loadSourceData({ sourceId: 7, kind: 'events' })

    expect(items.map((item) => item.key)).toEqual(['ext-1'])
    expect(items[0].title).toBe('Event 1')
    expect(items[0].meta).toBe('2026-12-01T10:00:00.000Z')
  })

  test('returns only the tasks the given source contributed', async () => {
    state.events = [event({ id: 1, sourceId: 7 })]
    state.tasks = [task({ id: 3, sourceId: 7 }), task({ id: 4, sourceId: 9 })]

    const items = await new SourceDataController().loadSourceData({ sourceId: 7, kind: 'tasks' })

    expect(items.map((item) => item.key)).toEqual(['ext-task-3'])
    expect(items[0].meta).toBe('2026-12-02T10:00:00.000Z')
  })

  test('returns only the contacts the given source contributed', async () => {
    state.contacts = [contact({ id: 5, sourceId: 9 }), contact({ id: 6, sourceId: 7 })]

    const items = await new SourceDataController().loadSourceData({ sourceId: 7, kind: 'contacts' })

    expect(items.map((item) => item.key)).toEqual(['ext-contact-6'])
    expect(items[0].title).toBe('Contact 6')
    expect(items[0].meta).toBe('contact6@example.com')
  })

  test('asks only for the listing of the requested kind', async () => {
    const controller = new SourceDataController()

    await controller.loadSourceData({ sourceId: 7, kind: 'tasks' })

    expect(state.calls.tasks).toBe(1)
    expect(state.calls.events).toBe(0)
    expect(state.calls.contacts).toBe(0)
  })

  test('returns an empty list when the source has no server id yet', async () => {
    state.events = [event({ id: 1, sourceId: 7 })]
    state.tasks = [task({ id: 3, sourceId: 7 })]
    state.contacts = [contact({ id: 5, sourceId: 7 })]

    const controller = new SourceDataController()

    expect(await controller.loadSourceData({ sourceId: null, kind: 'events' })).toEqual([])
    expect(await controller.loadSourceData({ sourceId: null, kind: 'tasks' })).toEqual([])
    expect(await controller.loadSourceData({ sourceId: null, kind: 'contacts' })).toEqual([])
    expect(state.calls).toEqual({ events: 0, tasks: 0, contacts: 0 })
  })

  test('returns an empty list when the source contributed nothing of that kind', async () => {
    state.events = [event({ id: 1, sourceId: 9 })]
    state.tasks = [task({ id: 3, sourceId: 9 })]
    state.contacts = [contact({ id: 5, sourceId: 9 })]

    const controller = new SourceDataController()

    expect(await controller.loadSourceData({ sourceId: 7, kind: 'events' })).toEqual([])
    expect(await controller.loadSourceData({ sourceId: 7, kind: 'tasks' })).toEqual([])
    expect(await controller.loadSourceData({ sourceId: 7, kind: 'contacts' })).toEqual([])
  })
})
