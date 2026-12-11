// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2021-2026 Gonzalo Ponce <gonzalo@dowar.xyz>

import { mount, flushPromises } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { describe, expect, test, vi, beforeEach } from 'vitest'
import es from '@/plugins/i18n/languages/es'
import en from '@/plugins/i18n/languages/en'
import type { SourceDataItem, SourceDataKind } from '@/controllers/sourceDataController'

const state = vi.hoisted(() => ({
  items: [] as SourceDataItem[],
  fail: false,
  lastKind: '' as SourceDataKind | '',
}))

vi.mock('@/controllers/sourceDataController', () => ({
  SourceDataController: class {
    async loadSourceData(params: { kind: SourceDataKind }): Promise<SourceDataItem[]> {
      state.lastKind = params.kind
      if (state.fail) throw new Error('boom')
      return state.items
    }
  },
}))

import SourceDataList from '@/components/settings/SourceDataList.vue'

const i18n = createI18n({
  legacy: false,
  locale: 'es',
  fallbackLocale: 'en',
  messages: { es, en },
})

function mountList(params: { sourceId?: number | null; kind?: SourceDataKind } = {}): ReturnType<typeof mount> {
  return mount(SourceDataList, {
    props: { sourceId: params.sourceId ?? 7, kind: params.kind ?? 'tasks' },
    global: { plugins: [i18n] },
  })
}

beforeEach(() => {
  state.items = []
  state.fail = false
  state.lastKind = ''
})

describe('SourceDataList', () => {
  test('mounts without errors', () => {
    const wrapper = mountList()
    expect(wrapper.exists()).toBe(true)
  })

  test('asks the controller for the kind it was given', async () => {
    mountList({ kind: 'contacts' })
    await flushPromises()
    expect(state.lastKind).toBe('contacts')
  })

  test('shows the empty state when the source contributed nothing', async () => {
    const wrapper = mountList()
    await flushPromises()
    expect(wrapper.find('[data-testid="source-data-empty"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="source-data-items"]').exists()).toBe(false)
  })

  test('lists the items of the requested kind', async () => {
    state.items = [
      { key: 'ext-task-2', title: 'Entregar informe', meta: '2026-12-02T10:00:00.000Z' },
    ]

    const wrapper = mountList({ kind: 'tasks' })
    await flushPromises()

    expect(wrapper.find('[data-testid="source-data-items"]').exists()).toBe(true)
    expect(wrapper.text()).toContain('Entregar informe')
    expect(wrapper.text()).toContain('Tareas importadas')
    expect(wrapper.text()).toContain('Vence:')
  })

  test('shows the email of a contact without a due date', async () => {
    state.items = [
      { key: 'ext-contact-3', title: 'Ana Pérez', meta: 'ana@example.com' },
    ]

    const wrapper = mountList({ kind: 'contacts' })
    await flushPromises()

    expect(wrapper.text()).toContain('Ana Pérez')
    expect(wrapper.text()).toContain('ana@example.com')
    expect(wrapper.text()).toContain('Contactos importados')
    expect(wrapper.text()).not.toContain('Vence:')
  })

  test('shows the load-error state when the controller throws', async () => {
    state.fail = true
    const wrapper = mountList()
    await flushPromises()
    expect(wrapper.find('[data-testid="source-data-error"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="source-data-items"]').exists()).toBe(false)
  })
})
