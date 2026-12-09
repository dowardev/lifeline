// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2021-2026 Gonzalo Ponce <gonzalo@dowar.xyz>

import { config, mount } from '@vue/test-utils'
import { IonicVue, IonSegment } from '@ionic/vue'
import { createI18n } from 'vue-i18n'
import { describe, expect, test, vi } from 'vitest'
import es from '@/plugins/i18n/languages/es'
import en from '@/plugins/i18n/languages/en'
import type { SourceDataItem, SourceDataKind } from '@/controllers/sourceDataController'

const state = vi.hoisted(() => ({
  items: [] as SourceDataItem[],
  lastKind: '' as SourceDataKind | '',
}))

vi.mock('@/controllers/sourceDataController', () => ({
  SourceDataController: class {
    async loadSourceData(params: { kind: SourceDataKind }): Promise<SourceDataItem[]> {
      state.lastKind = params.kind
      return state.items
    }
  },
}))

import ConnectionModal from '@/components/settings/ConnectionModal.vue'
import SourceDataList from '@/components/settings/SourceDataList.vue'

const i18n = createI18n({
  legacy: false,
  locale: 'es',
  fallbackLocale: 'en',
  messages: { es, en },
})

config.global.plugins = [IonicVue]

const connection = {
  id: 'modal-id-1',
  serverId: 42,
  isOAuth: false,
  name: 'Feed ICS',
  icsUrl: 'https://example.com/calendar.ics',
  color: '#ff0000',
  testing: false,
  saving: false,
  syncing: false,
  discovering: false,
  collections: [],
  testOk: null,
  testResult: null,
  errorDetail: null,
}

function mountModal(): ReturnType<typeof mount> {
  return mount(ConnectionModal, {
    props: {
      title: 'Feed ICS',
      connection,
      connectionType: 'google',
      formDisabled: false,
      isNew: false,
    },
    global: { plugins: [IonicVue, i18n] },
  })
}

async function switchTo(wrapper: ReturnType<typeof mount>, segment: string): Promise<void> {
  wrapper.findComponent(IonSegment).vm.$emit('ion-change', { detail: { value: segment } })
  await wrapper.vm.$nextTick()
}

describe('ConnectionModal.vue source data', () => {
  test('has no separate "Datos" tab: the data lives in its own tab', () => {
    const wrapper = mountModal()
    const values = wrapper.findAllComponents({ name: 'IonSegmentButton' }).map((button) => button.props('value'))
    expect(values).toEqual(['config', 'calendarios', 'tareas', 'contactos'])
    expect(values).not.toContain('datos')
  })

  test('shows the imported events in the calendars tab', async () => {
    const wrapper = mountModal()
    await switchTo(wrapper, 'calendarios')
    const list = wrapper.findComponent(SourceDataList)
    expect(list.exists()).toBe(true)
    expect(list.props('kind')).toBe('events')
    expect(list.props('sourceId')).toBe(42)
  })

  test('shows the imported tasks in the tasks tab', async () => {
    const wrapper = mountModal()
    await switchTo(wrapper, 'tareas')
    const list = wrapper.findComponent(SourceDataList)
    expect(list.exists()).toBe(true)
    expect(list.props('kind')).toBe('tasks')
  })

  test('shows the imported contacts in the contacts tab', async () => {
    const wrapper = mountModal()
    await switchTo(wrapper, 'contactos')
    const list = wrapper.findComponent(SourceDataList)
    expect(list.exists()).toBe(true)
    expect(list.props('kind')).toBe('contacts')
  })

  test('does not show the imported data in the config tab', () => {
    const wrapper = mountModal()
    expect(wrapper.findComponent(SourceDataList).exists()).toBe(false)
  })
})
