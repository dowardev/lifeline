# The external sync tables: identity key and due dates

> Contract of the tables that mirror Google, CalDAV and ICS data into
> LifeLine (`external_events`, `external_tasks`, `external_contacts`). This
> file is the durable record of the decisions below: the agent's task notes
> live in `odd/` (not versioned) and must not be the only place where a
> decision is written down.

## The identity key

**A row of an external table is identified by its source, its collection and
its external uid — indexed as `(calendar_source_id, uid_hash)`.**

| Rule | Where it lives |
|---|---|
| `uid_hash` is the SHA-256 of `collection_href` and `external_uid`, separated by a NUL byte | `back/app/Support/ExternalUidHash.php` |
| `uid_hash` is derived, never written by hand: the models recompute it on every save | `back/app/Models/Concerns/HashesExternalUid.php` |
| A row **without** a collection keeps a `NULL` hash | `ExternalUidHash::for()` |
| The unique index is `unique(calendar_source_id, uid_hash)` | the three `create_external_*_table` migrations and `2026_11_22_000002_add_uid_hash_to_external_tables.php` |

Why a hash and not the columns themselves: the identity is
`(calendar_source_id, collection_href(1024), external_uid(512))`, which needs
about 6144 bytes in a `utf8mb4` index — above the 3072-byte InnoDB limit of
MySQL 8. The MariaDB in use tolerates it, MySQL 8 does not, so the schema was
made portable instead of relying on the engine in production.

Why not a prefix index: a unique index over a prefix compares only the
prefix, so two different hrefs that share their first 191 characters would
collide, and a legitimate row could be rejected. A hash keeps the guarantee.

The key costs 264 bytes (an 8-byte bigint plus a 64-character hash), so it
fits every supported engine with room to spare.

### The NULL case

`collection_href` is nullable, and neither MySQL nor SQLite treats two NULLs
as equal inside a unique index. The old composite index therefore allowed
repeated rows for a source without a collection; the hash keeps that
behaviour (`uid_hash` stays `NULL` there, and NULLs never collide). Do not
"fix" this by hashing the NULL away: it would start rejecting rows that were
always allowed.

An ICS feed is exactly such a source: its rows — events **and tasks** — carry
no collection, so their `uid_hash` is `NULL` and the unique index does not
dedupe them. What keeps a second sync of the same feed from duplicating them
is the `updateOrCreate()` match on
`(calendar_source_id, collection_href IS NULL, external_uid)`, the same
columns the index would have covered. A feed whose task disappears is pruned
by `CalendarSyncService::pruneUnseenIcsTasks()`, and only when the fetch of
that feed succeeded: a failed fetch leaves the stored tasks untouched.

### Existing databases

The three `create_external_*_table` migrations are edited, so a **fresh**
install never creates the over-long index. A database that already exists is
brought to the same shape by `2026_11_22_000002_add_uid_hash_to_external_tables.php`:
add the column, backfill the hash, drop the old index, add the new one. The
migration deletes no row and rewrites no identity.

### Rolling back

`down()` of the fix-up migration drops the hash column and restores the
original wide index — an index that **does not fit MySQL 8**, so the rollback
itself fails there (with the engine's own message). That is deliberate: the
rollback returns the schema to a state the new code no longer supports.
`down()` of the timezone migration drops `time_zone`; the stored `due_at` wall
clock stays, but the zone it belonged to is gone, and a later sync cannot
recover it for a row that is no longer being written.

## Due dates of external tasks

**`external_tasks.due_at` is a wall clock, and `external_tasks.time_zone`
names the zone that wall clock belongs to.**

| Rule | Where it lives |
|---|---|
| The sync stores the local wall clock of the due date, never a shifted one | `CalendarSyncService::dueParts()` |
| `time_zone` holds the name of that zone (`UTC`, `America/New_York`, `-03:00`) | `external_tasks.time_zone` |
| The API returns `due_at` as an ISO 8601 string **with the offset of that zone**, plus `time_zone` | `back/app/Http/Controllers/ExternalEventController.php` |
| The model reads the pair back as an instant | `ExternalTask::dueAtInTimezone()` |

The `datetime` cast re-reads `due_at` in the application timezone, so the
cast alone cannot answer "when is this task due": it only knows the wall
clock. The pair (`due_at`, `time_zone`) is what describes the instant, and
`dueAtInTimezone()` is the only supported way to read it. A task due at 09:00
in New York and a task due at 09:00 in Madrid are different rows now, and
they stay different.

### Rows written before the change

`2026_11_22_000001_add_time_zone_to_external_tasks_table.php` fills
`time_zone` with the application timezone (`UTC`) for the rows that have
none. Their wall clock was written in the application timezone, so their
instant is preserved and **no stored `due_at` is rewritten**.

One exception, self-healing: a row that came from CalDAV was stored with the
**source's** local wall clock, so anchoring it to the application timezone
shifts its instant by the offset of that zone. The next sync of the
collection rewrites both fields from the source, and the row is correct
again.

## The three kinds of source

The account can hold three kinds of external source, and the frontend keeps
them apart because they are not the same thing:

| Kind | `calendar_sources.type` | Where it lives in the app |
|---|---|---|
| A Google account (OAuth) | `google` | Settings → Cuentas → **Google Calendar** |
| A calendar published as an ICS URL | `ics` | Settings → Cuentas → **Calendario por URL (ICS)** |
| A CalDAV server | `caldav` | Settings → Cuentas → **CalDAV** |

An ICS feed belongs to no provider (Google, Fastmail, Proton, iCloud or a
private server can all publish one), so it is a section of its own and not a
kind of Google account. The frontend classifies the sources by their `type`;
the backend stores the three types separately.

## Checking an ICS feed by hand

The URL of an ICS feed has to be **public**: the SSRF guard
(`back/app/Traits/ValidatesPublicUrl.php`) rejects `localhost` and every
private range, so a file served from your own machine will not work.

A feed that is public and needs no account:

```
https://www.calendarlabs.com/ical-calendar/ics/76/US_Holidays.ics
```

The path to check it, from the UI:

1. Settings → Cuentas → **Calendario por URL (ICS)** → *Agregar*.
2. Name it (`Días festivos`) and paste the URL → *Guardar*. The app tests
   the URL first, then creates the source and syncs it.
3. The connection appears under its own section as "URL ICS guardada", and
   the events of the feed show up in the calendar (27 events for the feed
   above).

The same thing from the API, with the owner of the sources:

```
GET /api/v1/calendar-sources?calendar_owner=<sub>   # the source, type "ics"
GET /api/v1/external-events?calendar_owner=<sub>     # the imported events
GET /api/v1/external-tasks?calendar_owner=<sub>      # the VTODOs of the feed
```

A feed with tasks is rare in the wild; the `VTODO` path of an ICS feed is
covered by the backend tests
(`back/tests/Feature/IcsTasksImportTest.php`).

A public feed that carries `VTODO` components, for a manual check of the
whole path:

```
https://gist.githubusercontent.com/n8henrie/d2288416b28dd90d3b1c/raw/Remindersapp_Export.ics
```

It is the export of the macOS Reminders app: six `VTODO` components, one of
them with a `DUE` in `America/Denver` and a `VALARM` of type `DISPLAY`, and
no `VEVENT` at all. The connection test answers `event_count: 0` and
`task_count: 6`, and the sync imports the six tasks. It is also the case that
proves the counts are separate: a feed with no events is still a valid
connection when it carries tasks.

## Tasks and reminders of an ICS feed

**An ICS feed imports its `VTODO` components as external tasks, and the
`VALARM` components of a `VEVENT` and of a `VTODO` as reminder offsets.**

| Rule | Where it lives |
|---|---|
| The tasks of a feed are read from the parsed calendar, before the events are expanded: `expand()` keeps only `VEVENT` | `CalendarSyncService::syncIcs()` |
| A `VTODO` is mapped by the same code the CalDAV branch uses | `CalendarSyncService::upsertTodo()` |
| A task stores the local wall clock of `DUE` and the zone it belongs to | `dueParts()`, `external_tasks.due_at` + `time_zone` |
| A `VALARM` becomes an offset in seconds **before** its anchor: `DTSTART` for a `VEVENT`, `DUE` for a `VTODO` | `ExternalReminderParser::forVEvent()` / `forVTodo()` |
| Events and tasks of a feed are pruned apart, each against the uids of its own kind | `pruneUnseen()` / `pruneUnseenIcsTasks()` |

`POST /api/v1/calendar-sources/test` with `type: "ics"` answers
`{ ok, event_count, task_count }`: the two counts are separate on purpose, so
the user sees what the feed carries. A feed that carries only tasks is a valid
connection; the 422 "no tiene eventos ni tareas" is for a feed with neither.
The frontend shows both counts in the connection test message and on the
connection card of the feed, after a test.

Contacts stay out of an ICS feed: they are vCard (RFC 6350), a different
format, and a feed that carries them keeps ignoring them.

## Client-visible API changes

- `GET /api/v1/external-tasks` returns `due_at` with the offset of the
  task's own zone (before: the offset of the application timezone) and adds a
  `time_zone` field.
- The frontend reads `due_at` as an ISO 8601 string
  (`front/src/composables/useExternalSync.ts`); the instant it denotes does
  not change, only the offset it is written with.
- `POST /api/v1/calendar-sources/test` adds `task_count` next to
  `event_count`, and answers `200` for a feed that carries tasks and no
  events (before: `422`).
- `GET /api/v1/external-events`, `GET /api/v1/external-tasks` and
  `GET /api/v1/external-contacts` add a `source_id` field to every item: the
  `calendar_sources.id` of the source that contributed it (before: only
  `source_name`, which cannot tell two sources apart).
  The settings modal shows what one calendar contributes
  (`front/src/components/settings/SourceDataList.vue`), so the frontend
  filters each listing by `source_id` and shows the items in the tab of
  their own kind: imported events in "Calendarios", imported tasks in
  "Tareas", imported contacts in "Contactos". There is no separate tab for
  the imported data. The field is additive: `source_name` stays, and no
  existing consumer changes behaviour.
