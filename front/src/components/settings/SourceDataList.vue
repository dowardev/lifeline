<!--
  SPDX-License-Identifier: AGPL-3.0-only
  Copyright (C) 2021-2026 Gonzalo Ponce <gonzalo@dowar.xyz>
-->

<template>
  <div class="source-data">
    <ion-list class="transparent">
      <ion-list-header>
        <ion-label>{{ titleLabel }}</ion-label>

        <ion-button fill="clear" size="small" :disabled="loading" @click="load({})">
          <ion-spinner v-if="loading" name="crescent"></ion-spinner>
          <ion-icon v-else :icon="refreshOutline"></ion-icon>
        </ion-button>
      </ion-list-header>

      <ion-item
        v-if="loadError"
        lines="none"
        class="transparent"
        data-testid="source-data-error"
      >
        <ion-label>{{ $t('message.sourceData.loadError') }}</ion-label>
      </ion-item>

      <ion-item
        v-else-if="loading && items.length === 0"
        lines="none"
        class="transparent"
        data-testid="source-data-loading"
      >
        <ion-label>{{ $t('message.sourceData.loading') }}</ion-label>
      </ion-item>

      <ion-item
        v-else-if="items.length === 0"
        lines="none"
        class="transparent"
        data-testid="source-data-empty"
      >
        <ion-label>{{ $t('message.sourceData.empty') }}</ion-label>
      </ion-item>
    </ion-list>

    <ion-list v-if="items.length" class="transparent" data-testid="source-data-items">
      <ion-item v-for="item in items" :key="item.key" lines="full">
        <ion-label>
          <h2>{{ item.title }}</h2>
          <p v-if="detailLabel({ item })">{{ detailLabel({ item }) }}</p>
        </ion-label>
      </ion-item>
    </ion-list>
  </div>
</template>

<script setup lang="ts">
// 1. Imports (ionic/vue/ionicons)
import {
  IonButton,
  IonIcon,
  IonItem,
  IonLabel,
  IonList,
  IonListHeader,
  IonSpinner,
} from '@ionic/vue';
import { computed, onMounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { refreshOutline } from 'ionicons/icons';
import { format } from 'date-fns';
import { enUS, es } from 'date-fns/locale';

// 2. Controllers / Composables
import { SourceDataController } from '@/controllers/sourceDataController';
const sourceDataController = new SourceDataController();

// 3. Components
// (none)

// 4. Interface and types imports
import type { SourceDataItem, SourceDataKind } from '@/controllers/sourceDataController';

// 5. Main (props, emits, etc.)
const props = defineProps<{
  sourceId: number | null;
  kind: SourceDataKind;
}>();

// 6. Vars and const
const items = ref<SourceDataItem[]>([]);
const loading = ref(false);
const loadError = ref(false);

const { locale, t } = useI18n();

// 7. Watch
watch(
  () => [props.sourceId, props.kind],
  () => {
    void load();
  },
);

// 8. Computed
const titleLabel = computed(() => {
  if (props.kind === 'events') return t('message.sourceData.eventsTitle');
  if (props.kind === 'tasks') return t('message.sourceData.tasksTitle');
  return t('message.sourceData.contactsTitle');
});

// 9. OnMounted
onMounted(() => {
  void load();
});

// 10. Functions (named parameters pattern)
async function load(params: { force?: boolean } = {}): Promise<void> {
  const { force } = params;
  if (loading.value && !force) return;

  loading.value = true;
  loadError.value = false;
  try {
    items.value = await sourceDataController.loadSourceData({
      sourceId: props.sourceId,
      kind: props.kind,
    });
  } catch (error) {
    console.warn('[SourceDataList] no se pudieron cargar los datos de la fuente', error);
    items.value = [];
    loadError.value = true;
  } finally {
    loading.value = false;
  }
}

function detailLabel(params: { item: SourceDataItem }): string {
  const { item } = params;
  if (item.meta === null || item.meta === '') return '';

  if (props.kind === 'contacts') return item.meta;

  const date = formatDate({ value: item.meta });
  if (date === '') return item.meta;

  if (props.kind === 'tasks') return `${t('message.sourceData.dueOn')}: ${date}`;
  return date;
}

function formatDate(params: { value: string }): string {
  const { value } = params;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return format(date, 'PP', { locale: locale.value === 'es' ? es : enUS });
}
</script>

<style scoped>
.source-data {
  padding-bottom: 8px;
}
</style>
