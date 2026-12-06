import { config, flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { describe, expect, test, vi, beforeEach } from 'vitest'
import { defineComponent, h } from 'vue'
import type { DefineComponent, VNode } from 'vue'
import AccountsPage from '@/views/settings/AccountsPage.vue'
import ConnectionModal from '@/components/settings/ConnectionModal.vue'

const { controllerMock } = vi.hoisted(() => ({
  controllerMock: {
    startGoogleOAuth: vi.fn(),
    listSources: vi.fn(),
    testConnection: vi.fn(),
    saveSource: vi.fn(),
    discoverCollections: vi.fn(),
    syncSource: vi.fn(),
    saveCollections: vi.fn(),
    removeSource: vi.fn(),
  },
}))

function ionicStub(name: string): DefineComponent {
  return defineComponent({
    name,
    setup(_props, { slots }): () => VNode {
      return () => h('div', { class: name }, slots.default?.())
    },
  })
}

vi.mock(
  '@ionic/vue',
  (): Record<string, unknown> => ({
    IonBackButton: ionicStub('IonBackButton'),
    IonButton: ionicStub('IonButton'),
    IonButtons: ionicStub('IonButtons'),
    IonCol: ionicStub('IonCol'),
    IonContent: ionicStub('IonContent'),
    IonGrid: ionicStub('IonGrid'),
    IonHeader: ionicStub('IonHeader'),
    IonIcon: ionicStub('IonIcon'),
    IonItem: ionicStub('IonItem'),
    IonLabel: ionicStub('IonLabel'),
    IonList: ionicStub('IonList'),
    IonListHeader: ionicStub('IonListHeader'),
    IonModal: ionicStub('IonModal'),
    IonPage: ionicStub('IonPage'),
    IonRow: ionicStub('IonRow'),
    IonTitle: ionicStub('IonTitle'),
    IonToolbar: ionicStub('IonToolbar'),
    toastController: { create: vi.fn().mockResolvedValue({ present: vi.fn() }) },
    alertController: { create: vi.fn().mockResolvedValue({ present: vi.fn() }) },
  }),
)

vi.mock(
  '@/controllers/calendarSourceController',
  (): Record<string, unknown> => ({
    CalendarSourceController: vi.fn(function (): unknown {
      return controllerMock
    }),
  }),
)

vi.mock('vue-router', async (importOriginal): Promise<Record<string, unknown>> => {
  const actual = await importOriginal<typeof import('vue-router')>()
  return {
    ...actual,
    useRoute: (): unknown => ({ query: {}, path: '/', params: {}, matched: [] }),
    useRouter: (): unknown => ({
      push: vi.fn(),
      replace: vi.fn(),
      back: vi.fn(),
      resolve: (to: unknown): unknown => ({ href: to, path: '/' }),
      currentRoute: { value: { path: '/' } },
    }),
  }
})

config.global.stubs = {
  ConnectionModal: true,
  LocalCalendarsSection: true,
}

describe('AccountsPage.vue - the ICS connection card', () => {
  beforeEach((): void => {
    vi.clearAllMocks()
    controllerMock.listSources.mockResolvedValue([])
    controllerMock.syncSource.mockResolvedValue({
      ok: true,
      kind: 'connection',
      message: 'Sincronizados 3 elementos (0 eliminados)',
    })
    controllerMock.saveSource.mockResolvedValue({
      ok: true,
      kind: 'connection',
      message: 'Conexión guardada',
      source: { id: 9 },
    })
  })

  function icsSectionText(wrapper: VueWrapper): string {
    const header = wrapper
      .findAllComponents({ name: 'IonListHeader' })
      .find((item) => item.text().includes('Calendario por URL (ICS)'))
    expect(header).toBeTruthy()
    const list = header!.element.closest('.IonList')
    return list?.textContent ?? ''
  }

  test('a saved feed shows the events and the tasks the test found, apart', async (): Promise<void> => {
    controllerMock.testConnection.mockResolvedValue({
      ok: true,
      kind: 'connection',
      message: 'Conexión verificada — 2 eventos · 1 tareas',
      eventCount: 2,
      taskCount: 1,
    })

    const wrapper = mount(AccountsPage)
    await flushPromises()

    const agregar = wrapper
      .findAllComponents({ name: 'IonListHeader' })
      .find((item) => item.text().includes('Calendario por URL (ICS)'))!
      .findComponent({ name: 'IonButton' })
    await agregar.trigger('click')
    await flushPromises()

    const modal = wrapper.findComponent(ConnectionModal)
    const connection = modal.props('connection') as Record<string, unknown>
    modal.vm.$emit('update:connection', {
      ...connection,
      name: 'Feed del equipo',
      icsUrl: 'https://cal.example.com/team.ics',
    })
    await flushPromises()
    modal.vm.$emit('save')
    await flushPromises()

    expect(controllerMock.testConnection).toHaveBeenCalledTimes(1)
    const text = icsSectionText(wrapper)
    expect(text).toContain('Feed del equipo')
    expect(text).toContain('2 eventos')
    expect(text).toContain('1 tareas')
  })

  test('a feed that was never tested shows no counts', async (): Promise<void> => {
    controllerMock.listSources.mockResolvedValue([
      {
        id: 7,
        type: 'ics',
        name: 'Feed del equipo',
        url: 'https://cal.example.com/team.ics',
        color: '#3880ff',
      },
    ])

    const wrapper = mount(AccountsPage)
    await flushPromises()

    const text = icsSectionText(wrapper)
    expect(text).toContain('Feed del equipo')
    expect(text).not.toContain('eventos')
    expect(text).not.toContain('tareas')
  })
})
