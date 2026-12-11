// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2021-2026 Gonzalo Ponce <gonzalo@dowar.xyz>

import { externalContactService } from '@/services/externalContactService';
import { externalEventService } from '@/services/externalEventService';
import { externalTaskService } from '@/services/externalTaskService';
import type { ExternalCalendarEvent } from '@/services/externalEventService';
import type { ExternalContact } from '@/services/externalContactService';
import type { ExternalTask } from '@/services/externalTaskService';

/**
 * The three kinds of item a calendar source can contribute. Each one lives
 * in its own tab of the connection modal, so the modal asks for one kind at
 * a time instead of loading everything.
 */
export type SourceDataKind = 'events' | 'tasks' | 'contacts';

export interface SourceDataItem {
  key: string;
  title: string;
  /** Raw value to show as detail: a date for events and tasks, an email for contacts. */
  meta: string | null;
}

/**
 * What ONE calendar source contributed of ONE kind: the events, the tasks or
 * the contacts imported from it. Every external listing carries `source_id`,
 * so the items can be attributed to the source that brought them in.
 *
 * A source that has not been synced yet (or that contributed nothing) has
 * an empty list — not an error.
 */
export class SourceDataController {
  async loadSourceData(params: {
    sourceId: number | null;
    kind: SourceDataKind;
  }): Promise<SourceDataItem[]> {
    const { sourceId, kind } = params;
    if (sourceId === null) return [];

    if (kind === 'events') {
      const events = await externalEventService.listExternalEvents();
      return events
        .filter((item) => item.sourceId === sourceId)
        .map((item) => toEventItem({ item }));
    }

    if (kind === 'tasks') {
      const tasks = await externalTaskService.listExternalTasks();
      return tasks
        .filter((item) => item.sourceId === sourceId)
        .map((item) => toTaskItem({ item }));
    }

    const contacts = await externalContactService.listExternalContacts();
    return contacts
      .filter((item) => item.sourceId === sourceId)
      .map((item) => toContactItem({ item }));
  }
}

function toEventItem(params: { item: ExternalCalendarEvent }): SourceDataItem {
  const { item } = params;
  return { key: item.key, title: item.title, meta: item.date_start ?? null };
}

function toTaskItem(params: { item: ExternalTask }): SourceDataItem {
  const { item } = params;
  return { key: item.key, title: item.title, meta: item.due_at ?? null };
}

function toContactItem(params: { item: ExternalContact }): SourceDataItem {
  const { item } = params;
  return { key: item.key, title: item.displayName, meta: item.email ?? null };
}
