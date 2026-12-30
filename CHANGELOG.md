# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

- Fixed the deploy leaving the published tree unreadable for the web server:
  the extraction inherits the umask of the shell, so on a host with a
  restrictive umask the app landed as `700`/`600` and every request answered
  `404` — the app itself was perfect when booted by hand, and the route
  table on disk was correct. The deploy now normalizes the permissions of
  the extracted tree, probes the public API (`PUBLIC_API_URL`) so this kind
  of failure is caught by the deploy instead of by the user, and prints the
  three checks to run when the probe fails. `--diag` inspects the server
  read-only (document root, files, route cache, opcache, environment sanity,
  last errors of `laravel.log`) without deploying anything

- Restored the way to create a calendar published as an ICS URL: the "Agregar"
  button of the Google Calendar section only started the OAuth flow, so a new
  ICS subscription could not be created anymore (the form only rendered for
  the sources created before that change). An ICS feed belongs to no
  provider, so it now has its own section, "Calendario por URL (ICS)",
  beside "Google Calendar" and "CalDAV", with its own provider-neutral form —
  LBDS-269

- Fixed the timezone of the due date of an external task being lost on the way
  in: `external_tasks` stored only a wall clock, so two tasks due at "09:00"
  in different zones were the same value. The zone now travels with the due
  date, and `GET /api/v1/external-tasks` returns `due_at` with the offset of
  the task's own zone plus a `time_zone` field — LBDS-269
- Fixed the unique key of the external tables not fitting MySQL 8: the
  identity `(calendar_source_id, collection_href, external_uid)` needed about
  6144 bytes in a `utf8mb4` index, above the 3072-byte InnoDB limit, so the
  schema only worked on MariaDB. The identity is now indexed through a
  derived `uid_hash` column (264 bytes), and existing databases are migrated
  without losing a row — LBDS-269
- Fixed the browser blocking every call to the API in production: the CORS
  allowlist defaulted to `http://localhost:8100`, so no production origin was
  ever allowed and the frontend could not read a single API response (the API
  answered, the browser discarded it: "logged into the SSO but not into the
  app"). The allowlist now fails closed — no configured origin means no
  cross-origin caller is accepted — and `setup.sh` validates the value it
  writes (no placeholder domain, no origin with a path, and a list that
  names no real origin)
- The deploy now warns before shipping a release the browser cannot use: it
  reads `CORS_ALLOWED_ORIGINS` from the backend `.env` **on the server** and
  reports a value that is missing, a placeholder, an origin with a path, or
  one that names no real origin (and one that does not include
  `FRONTEND_PUBLIC_URL`). It never stops the deploy by itself — a deploy
  delivers code, not runtime configuration — unless `DEPLOY_STRICT_CORS=true`
- The deploy now reports that the server is not serving the routes of the
  artifact it just built, printing the difference and the fix, and it clears
  the compiled route cache before regenerating it so a stale cache never
  survives an extraction. A deploy that only replaces the frontend used to
  leave an older API behind, and the UI started asking for routes the server
  never had (every call answered `404`). The deploy does not fail over it:
  the code was delivered, and the state of the hosting is not the deploy's
  to guarantee (`DEPLOY_STRICT_VERIFY=true` turns the report into a failure)

- Fixed the broken frontend type check: `front/` had 65 `vue-tsc` errors in 16
  files, so `pnpm run build` failed on a clean checkout and the release job
  (`frontend_build`) shipped whatever `vite build` produced without ever
  type-checking it. The errors are fixed and the gate is real now: the release
  build runs `pnpm run build` (type check + bundle) and a new
  `frontend_typecheck` job runs on pull requests and branches — GL-16
- Fixed the WakaTime widget reading the wrong shape from the endpoint: the
  backend proxies the upstream payload, so the total is read from
  `total_seconds` and the widget works in seconds instead of formatting the
  whole payload as a number — GL-16
- Fixed the document page losing the edited title and the new elements: the
  update was calling the controller with a `document` payload the controller
  never read, so the write was a no-op — GL-16
- Fixed the task edit modal opening empty: the tasks page fed the store row
  (`TaskItem`) into a form that expected the legacy `Task` shape, so the
  fields (name, reminders, timezone) came back undefined — GL-16

- Fixed the calendar-less events being silently filed under the first
  calendar: the calendar views coerced a missing `calendar_id` to `1`
  (`(source.calendar_id as number) || 1` and `event.calendar_id ?? 1`),
  which also turned a real `0` into a valid-looking calendar id. Both paths
  now share one helper with an explicit contract — a positive integer is the
  calendar the event belongs to, anything else means "no calendar" (`null`)
  until the server provisions the default one (LBDS-292) — GitLab #2
- Fixed the optimistic event row carrying an `undefined` `calendar_id` (and
  the same for `dateEnd`, `notifications`, `repeat`, `guests`, `description`
  and `id_reminders`): the wire was correct only by accident (`JSON.stringify`
  drops `undefined`), but the local mirror row kept the key and broke the
  event DTO contract. The repository now drops every `undefined` key before
  persisting (and before queueing the mutation), so the local row of any
  domain stays free of them — GitLab #3

- Fixed the offline edit being dropped when there is no cloud session: the event
  update was treated as local-only (`authStore.isAnonymous`) and never queued,
  so the change stayed in the UI and never reached the server. The id now
  decides (`isServerOwnedId`), so a row the server owns keeps its mutation
  queued until the session is back.
- Fixed the outbox dropping a mutation for good when the replay answered 401:
  the row was parked in `failed` and nothing revived it. A 401 now goes back to
  the queue with a backoff, and restoring the session brings the parked rows
  back (`reviveAllFailed`).

### Added
- **back/front:** Every account now owns a protected default calendar ("Personal"), provisioned automatically when the account row is created and lazily the first time it lists its calendars; an event always belongs to a calendar (`events.calendar_id` is NOT NULL, and the rows that were stored without one are moved under their user's default). A request without a calendar resolves to that default instead of persisting `NULL`. The default calendar is a protected element: it can neither be renamed nor deleted, and the new "Calendarios locales" section in Settings → Cuentas manages the calendars the user created — deleting one offers exactly two ways out (destroy it together with its events, or move its events to another local calendar) and never leaves an event without a calendar — LBDS-292
- **back/front:** Mirror `calendar_sources` into `calendars` so the event modal's "Calendario" picker lists external sources (Google / CalDAV / `.ics`) alongside local calendars in one unified list. A new `calendars.source_id` (nullable FK, `ON DELETE SET NULL`, unique) plus an `archived_at` ghost flag back the bridge; an Eloquent observer (`CalendarSourceMirrorObserver`) keeps the mirror in sync on source create / rename / delete, and the `calendars` API now embeds the source block (kind, color, account) and `selectable: false` for archived rows. The picker is an `ion-select` (popover interface on desktop, like the form's availability select) that lists the local calendars and the mirrored sources in the same options, each mirrored option carrying its kind and account so two accounts with the same calendar name are told apart. Disconnecting a source keeps the mirror row so existing `events.calendar_id` still resolve, but the picker hides it. The "one active default calendar per user" invariant is now enforced at the database level (a generated column plus a unique index) and the source type set is centralized on the `CalendarSource` model. LBDS-293 (bidirectional event push) and LBDS-292 (auto-provision default) stay out of scope and are not affected. — LBDS-305
- **front:** Dedicated Contacts page (`/contacts`) for Google People / CardDAV contacts synced from external calendars, with search and a read-only detail view — LBDS-271
- **front:** External tasks (Google Tasks / CalDAV VTODO) now surface in `/tasks` as a clearly separated read-only section next to the local editable tasks — LBDS-271
- **front:** Both new surfaces refresh automatically when entering, matching the calendar page — LBDS-271
- **front/back:** Contacts and task lists sync for CalDAV (CardDAV address books, VTODO task lists) and Google (People API, Tasks API), with subscribe/hidden toggles and the same destructive-prune guards as events — LBDS-266
- **front:** Calendar account management moved to its own place in Settings (Ajustes, Cuentas) with the panel for linking Google and CalDAV accounts — LBDS-266
- **front:** External calendar data refreshes automatically when the app opens, returns to the foreground, or you enter the calendar page (at most every 10 minutes) — LBDS-266
- **front/back:** Add external calendar support — Google Calendar (OAuth + ICS), generic CalDAV and plain `.ics` subscriptions — with discoverable collections, per-calendar subscribe/hidden toggles, guest-mode (no login) and read-only agenda overlay with source color and lock badge — LBDS-224
- **root:** Server first-run `setup.sh` — idempotent backend provisioning (env from `.env.production.example`, APP_URL/DB/MAIL/SSO config, DB check, storage link, migrate + caches, health checks; `LIFELINE_*` non-interactive overrides) uploaded by `deploy.sh` via `SETUP_SCRIPT`; documented in README + DEPLOY

- **back:** Remodel local identity on the SSO `sub` claim (`sso_sub` unique key, nullable profile fields): advanced-encryption accounts without email auto-provision on first call instead of 404; pre-remodel rows adopted by verified email only — LBDS-230
- **back/front:** HMAC-signed guest token (`{uuid}.{hmac}`): the `X-Guest-Id` header is honored only when signed, raw UUIDs are ignored, and the token is delivered via the `X-Guest-Token` response header plus a `GET calendar-sources/guest-token` body endpoint (the SSO HttpClient wrapper strips headers) — LBDS-230
### Changed
- **root:** CI now runs the backend, frontend unit and e2e suites on branches and merge requests (they only ran on release tags), and the frontend e2e suite enters the pipeline as its own job — LBDS-13
- **back:** Redesign the guest-invitation email as a branded HTML template — LifeLine logo served publicly as PNG (`back/public/assets/lifeline_v1.png`) for wide email-client support, accent event card with title/date/inviter, footer linking to https://lifeline.dowar.xyz — with the original content kept as a plain-text fallback — LBDS-219

### Fixed
- **front:** Edits made while a row was still being created offline were lost, and a row deleted in that window was never deleted on the server: the outbox reconciler drained the mutations pending against the tempId with an undefined id, so the replay was re-enqueued without the server id (`PUT /events` instead of `PUT /events/{id}`), and the drain only ran while the optimistic row was still in the store. Events, tasks, documents and notes now drain those mutations against the real server id, deletes included — issue #1
- **front:** The event, task, document and note lists were never read from the server: the backend answers with a Laravel resource collection (`{ data: [...] }`) and the data layer only understood a bare array, so every online load mirrored zero rows and emptied the store of that domain — the edit modal opened empty because it reads the store. The `data` envelope is now unwrapped (the legacy per-domain envelope keeps working)
- Reminders created right before their fire time now arrive on Android instead of being silently dropped — the Capacitor `@capacitor/local-notifications` plugin's id (Java int) and past-time (silent `at < now`) checks no longer reject near-future fires, and `USE_EXACT_ALARM` removes the seconds-to-minute OS-batching drift — LBDS-268
- **back:** Google OAuth sources could never refresh (SSRF guard rejected the `google-oauth` sentinel URL before any API call) — LBDS-266
- **back:** Google Tasks and People API requests lacked their scopes and used the wrong contacts endpoint, so tasks and contacts never synced — LBDS-266
- **back:** Hide the start-date line in the guest-invitation email when the event has no start date — LBDS-219
- **back:** Guard CalDAV prune against unreadable responses: unparseable REPORT bodies throw instead of pruning everything, each collection syncs in isolation, and unconfirmed collections are never pruned (genuinely-empty calendars still prune) — LBDS-264
- **front:** Refresh on Google ICS-URL connections skips undiscoverable collections and syncs directly (no more 422), with a re-entrancy guard — LBDS-264

### Security
- **back:** Guest identity can no longer be assumed by sending another guest's raw UUID in `X-Guest-Id` (unsigned values resolve to a fresh guest; login-time source adoption requires the signed token or the encrypted cookie) — LBDS-230
- **root:** The known advisories of the dependencies are now watched every day: a scheduled job reads the committed lockfiles — the npm tree of the frontend, the npm tree of the backend and the Composer tree of the backend — and fails when one of them carries an advisory or when the audit cannot complete, so the notification arrives before a vulnerable package reaches a release. It opens no pull request and changes no version. The advisories that are already known are still open, so the first runs fail until they are drained.

### Added
- **front/back:** Contacts and task lists sync for CalDAV (CardDAV address books, VTODO task lists) and Google (People API, Tasks API), with subscribe/hidden toggles and the same destructive-prune guards as events — LBDS-266
- **front:** Calendar account management moved to its own place in Settings (Ajustes, Cuentas) with the panel for linking Google and CalDAV accounts — LBDS-266
- **front:** External calendar data refreshes automatically when the app opens, returns to the foreground, or you enter the calendar page (at most every 10 minutes) — LBDS-266
- **front:** Centralize reminder scheduling/cancellation in a single `ReminderController` with one source-of-truth offset vocabulary (`utils/reminders.ts`); persist `id_reminders` through store/Dexie/API for cross-device cancellation; wire scheduling into calendar + task flows — LBDS-211
- **front:** Guest invitation emails on event create/update (authenticated flow) with the inviter email — LBDS-211
- **back:** Persist `id_reminders`/`notifications` on events/tasks/notes (reversible migration, casts, resources) and add `Support/ReminderOffsets` (canonical vocabulary + normalize) — LBDS-211
- **back:** Guest invitation emails from `EventController::store/update` via `EventInvitations` + `EventInvitation` mailable (inviter email included) — LBDS-211
- **front:** Unit tests for the reminder controller + offset utils (vitest) — LBDS-211

### Changed
- **front:** Rewrite reminders to `schedule*Reminders`/`cancel*Reminders` with bounded repeat expansion, weekly day selection + frequency honored, cancel-then-schedule, batch-unique ids; replace legacy offset codes with a canonical vocabulary (migrate-on-touch) — LBDS-211
- **front:** Keep create/edit/delete working in anonymous offline-first mode (local Dexie) while authenticated flows persist to the server — LBDS-211
- **back:** Normalize legacy offset codes on write and accept both string and `{ email }` guests — LBDS-211

### Fixed
- **back:** Google OAuth sources could never refresh (SSRF guard rejected the `google-oauth` sentinel URL before any API call) — LBDS-266
- **back:** Google Tasks and People API requests lacked their scopes and used the wrong contacts endpoint, so tasks and contacts never synced — LBDS-266
- **front:** Event form save button never enabling (Vuelidate `timeZone`/`timezone` mismatch); Ionic inputs binding via `$event.detail.value`; editing restoring reminders/repeat; anonymous task edits no longer duplicating; notification permission requested within the user gesture — LBDS-211
- **front:** HomePage calendar widget loads events on first mount; guests add on event edit; weekly repeat `frecuency` honored; notification-id collision prevention — LBDS-211
- **front/back:** Event create/update flows work authenticated and anonymous (no 401, no dropped fields on edit) — LBDS-211

### Added
- **front/back:** Contacts and task lists sync for CalDAV (CardDAV address books, VTODO task lists) and Google (People API, Tasks API), with subscribe/hidden toggles and the same destructive-prune guards as events — LBDS-266
- **front:** Calendar account management moved to its own place in Settings (Ajustes, Cuentas) with the panel for linking Google and CalDAV accounts — LBDS-266
- **front:** External calendar data refreshes automatically when the app opens, returns to the foreground, or you enter the calendar page (at most every 10 minutes) — LBDS-266
- **front:** Make authentication optional — the app boots to a usable anonymous mode with no SSO, backed by a persisted local profile (`lifeline_local_user`) anchored to a real `user_id` in IndexedDB (LBDS-199)
- **front:** Soft router guard with opt-in `requiresAuth` meta; app-shell routes (home, calendar, tasks, documents, notes) are reachable anonymously
- **front:** `AuthController` façade splitting always-available `LocalAuthController` from optional `SsoAuthController`; `apiClient` degrades to local Dexie when no SSO is available
- **root:** Add DEPLOY.md deployment guide (manual SSH setup, tag-based GitLab CI/CD, rollback, dryrun tags)
- **front:** Widget system on the home page: desktop GridStack grid (drag/resize) and a mobile horizontal pager (scroll-snap, one full-width page per widget) with an active-pill page indicator, persisted per breakpoint in localStorage (LBDS-102)
- **front:** Add `gridstack` dependency and extract `CalendarWidget` / `WakaTimeWidget` from the home page

### Changed
- **front:** Harden + centralize the timezone list (feature guard + fallback for `Intl.supportedValuesOf`) and group the timezone picker by region in collapsible `ion-accordion`s with lazy/cached UTC offsets (non-regional zones reachable via search) — LBDS-206
- **front:** Remove redundant type cast in `useAppVersion` composable (`chipClass` return type already declares the union).
- **front:** Refactor: extract `useCalendarModals` composable from `CalendarPage.vue` (no user-facing change).
- **front:** Remove dead `requiresAuth` meta from router and use static SSO client import
- **front:** HomePage mounts only the active layout (grid on desktop/tablet, pager on mobile) instead of both
- **front:** Persist events created from the home calendar widget via `EventController.addLocalEvent()` (store + IndexedDB)
- **front:** Simplify the widget layout model to `lg`/`md` breakpoints only (`sm` slot removed); mobile order follows desktop drag order

### Fixed
- **back:** Google OAuth sources could never refresh (SSRF guard rejected the `google-oauth` sentinel URL before any API call) — LBDS-266
- **back:** Google Tasks and People API requests lacked their scopes and used the wrong contacts endpoint, so tasks and contacts never synced — LBDS-266
- **front:** Fix event reminder popover crashing on open (Temporal Dead Zone on `startDate`/`endDate` in `RemindersComponent`) — LBDS-206
- **front:** Split the shared event reminders popover into dedicated popovers (Tiempo/Notificaciones/Repetir) and replace the `<ion-textarea>` read-only display with `ion-item`/`ion-label` rows — LBDS-206
- **front:** Clear the timezone search on popover close so it reopens showing the full grouped list — LBDS-206
- **front:** Persist widget drag/resize positions after grid drags (GridStack events previously carried empty payloads)
- **front:** Hydrate the WakaTime API key from IndexedDB and restore a functional "Configurar API Key" modal on the home widget

- **front:** Add vuelidate client-side validation aligned with the Laravel backend `$request->validate` rules for Task, Event, WakaTime and Document forms; submit is blocked when input is invalid (LBDS-70)

### Added
- **front:** Global offline-first data layer — every domain (events, tasks, documents, notes) reads through one repository and queues writes to a persistent outbox that drains on reconnect, with a per-store `lastSyncedAt` clock so views can subscribe to sync events — LBDS-231

### Fixed
- **front:** Outbox entries with temporary ids no longer silently update the wrong local row; a `pendingMutations` map stashes the update/delete against the tempId and the reconciler drains and re-enqueues with the server id — LBDS-231

## [0.15.0] - 2026-08-10

### Added
- **front:** SPA `.htaccess` in `front/public/` so history-mode routing works on page reload
- **root:** CI copies the `FRONTEND_ENV_FILE` File variable into `front/.env.production` before `frontend_build` and `rollback_frontend`, so the pipeline compiles the frontend with the configured production URLs

### Fixed
- **root:** Deploy script glob expansion disabled while building tarball excludes, preventing local `.env` files from reaching the server
- **root:** Remote deploy creates `storage/framework/{views,cache/data,sessions}` before `artisan`, fixing "Please provide a valid cache path"

## [0.14.0] - 2026-08-09

### Added
- **root:** Unified hardened deploy script with safety checks, dry-run, and npm/composer version checks (`scripts/deploy/deploy.sh` + `deploy.conf`)
- **root:** Optional setup script upload to the server (`SETUP_SCRIPT`)

## [0.13.0] - 2026-07-01

### Added
- **front:** Migrate authentication to tu-org/sso-server and fix OAuth redirect loop
- **front:** Add dev-only form fill button with Faker-generated random data
- **front:** New data flow architecture for LBDS-105
- **front:** SSO-style environment configuration

### Changed
- **front:** Upgrade to OAuth2-based authentication via SSO server
- **front:** Replace GraphQL with REST API (LBDS-62)
- **front:** Improve overall UI/UX (LBDS-74)
- **front:** Refactor architecture and data layer (LBDS-52)
- **front:** Improve SQLite sync logic (LBDS-61)
- **front:** Clean up and improve post-migration SSO integration

### Fixed
- **front:** Fix login flow and authentication (LBDS-71)
- **front:** Fix SQLite data synchronization issues (LBDS-61)
- **front:** Fix event creation and calendar selection

### Removed
- **front:** Remove GraphQL dependency and related code

### Security
- **front:** Replace direct auth with SSO-based OAuth2 authentication flow

## [0.12.0] - 2026-06-12

### Added
- **front:** Add oneSpend UI/UX theme system with 4 themes: light, dark, catppuccin-latte-maroon, catppuccin-macchiato-maroon
- **front:** Add component utility classes (card shadows, ion-item variants, ion-list styling, border color utilities)
- **front:** Add body-class-based theme switching with `auto` mode and system dark mode listener
- **front:** Add old theme migration (gruvbox, nord, cherry → new catppuccin equivalents)

### Changed
- **front:** Replace old 4-theme system (gruvbox, nord, cherry, light) with oneSpend design system
- **front:** Update ThemeController to use `document.body` theme classes with oneSpend naming convention
- **front:** Update TemplatePage.vue structure to match oneSpend template with content/modals/popovers/alerts sections
- **front:** Update theme selector UI to reflect new theme names

### Removed
- **front:** Remove old theme files: gruvbox.css, nord.css, cherry.css, light.css

## [0.11.1] - 2026-06-11

### Fixed
- **back:** Prevent null pointer crash on login and eliminate user enumeration via uniform 401 response
- **back:** Remove `$guarded` from User model (Eloquent ignores it when `$fillable` is set)
- **back:** Remove `user_id` from `$fillable` on all 5 models; set explicitly in controllers for defense-in-depth
- **back:** Change `unsignedInteger` to `unsignedBigInteger` for `user_id` foreign keys to match `id()` PK type
- **back:** Validate dates as `date` type and JSON fields as `array` to prevent 500 on bad input and double-encoding
- **front:** Assign string page titles instead of boolean comparisons in MainPage
- **front:** Await `storage.create()` before bootstrap and remove unnecessary `DOMContentLoaded` wrapper
- **front:** Fix `apiClient` 401 redirect from `window.location.href` to `router.push` with concurrent 401 storm guard
- **front:** Convert store `setLoading`/`setError` to named parameters pattern per project convention
- **front:** Replace template method calls with computed property in DocumentsPage; fix `useDocument` direct store mutations and `any` types
- **front:** Apply named parameters pattern to `presentToast` in LoginPage

### Changed
- **back:** Move resource routes out of `/v1/auth/` prefix to `/v1/` for proper REST semantics
- **back:** Rename CalendarController methods to standard resource names (store, update, destroy)
- **front:** Convert `calendarController.ts` to lazy store getter with typed `getViewDates` return

### Added
- **root:** Add `.eslintcache` to `.gitignore`

## [0.11.0] - 2026-06-09

### Added
- **front:** Migrate from SQLite (Capacitor SQLite) to Dexie.js (IndexedDB) for offline persistence with schema versioning and automatic recovery
- **front:** Add Pinia stores for auth, events, tasks, documents, tags, theme, and WakaTime
- **front:** Add remaining controllers (calendar, event, note, reminder, schedule, system, tag, theme, wakaTime)
- **front:** Add diagnostic logging for userId mismatch in event loading
- **back:** Add CRUD endpoints for tasks, documents, and notes

### Changed
- **front:** Refactor from legacy js/ controllers to services/controllers/stores layered architecture
- **front:** Load events from IndexedDB first (instant), sync with server in background
- **front:** Replace OAuth token flow with new AuthController pattern
- **front:** Migrate Dexie config primary key from auto-increment id to name (schema v2)
- **front:** Add defensive guards for null/invalid dates, empty month names, and null user in router
- **front:** Initialize viewDates with current date in calendar store

### Removed
- **front:** Remove @capacitor-community/sqlite dependency and all SQLite-related code
- **front:** Remove old js/ controller files and legacy stores
- **front:** Remove dead getViewDates/setCurrentDates call from MainPage

### Fixed
- **front:** Resolve 38 codebase quality issues across all phases — critical sync loop, data loss, token management, notification collisions, backend validation, store logic, rate limiting, and code cleanup
- **front:** Resolve 13 TypeScript and runtime issues across CalendarComponent, HomePage, LoginPage, controllers, stores, and components
- **front:** Resolve 10 functional issues in Dexie migration — schema upgrade, event validation, userId resolution, database corruption recovery
- **front:** Fix resolveUserId fallback and data migration for events with missing user_id
- **front:** Fix AddTaskComponent — send title field instead of name, add null guard on taskData.id
- **front:** Fix unit tests — correct HomePage import path, stub WakaTimeController, use forks pool
- **front:** Validate events before saving to IndexedDB, preserve local events on server sync

## [0.10.0] - 2026-05-27

### ⚠ BREAKING CHANGES

- **back:** Upgrade Laravel 9 → 13 with Passport-only auth and Vite. PHP min version raised to ^8.3. Removes Sanctum, fruitcake/laravel-cors, graphql-playground, and Laravel Mix (webpack). Migrates to L13 bootstrap/app.php + providers.php architecture.
- **front:** Upgrade Capacitor 6 → 8 (Android SDK 36, AGP 8.13, Kotlin 2.2, minSdk 24). Upgrade Vite 5 → 8 with Rolldown bundler (replaces esbuild/Rollup). Upgrade Vue Router 4 → 5, Pinia 2 → 3, vue-i18n 10 → 11, vue-tsc 2 → 3.

### Added

- **front:** Update all Vue ecosystem packages to latest stable - Vue 3.5.35, Vue Router 5.0.7, Pinia 3.0.4, vue-i18n 11.4.4, vue-tsc 3.3.2
- **front:** Update Ionic 8.3.1 → 8.8.8 and ionicons 7 → 8 with pnpm patch for Rolldown exports compatibility
- **front:** Update build toolchain - Vite 5.4.8 → 8.0.14, @vitejs/plugin-vue 5 → 6, vite-plugin-pwa 0.20 → 1.3, vitest 2 → 4, TypeScript 5.6 → 5.9
- **front:** Update Capacitor plugins to 8.x with pnpm-workspace.yaml configuration
- **front:** Add Vite plugin for ionicons resolution compatibility with Rolldown
- **front:** Add pnpm-workspace.yaml for monorepo package management
- **back:** Upgrade Laravel framework ^9.0 → ^13.0 (PHP ^8.0 → ^8.3)
- **back:** Implement Passport-only authentication (removed Sanctum)
- **back:** Migrate build system from Laravel Mix to Vite
- **back:** Update PHPUnit configuration for PHPUnit 12

### Fixed

- **back:** Fix migration bugs - rename password_resets to password_reset_tokens, fix column mismatches
- **back:** Sync Event/Calendar models with actual migration schemas
- **front:** Fix CalendarComponent.vue - remove defineProps import (compiler macro in Vue 3.5+)
- **front:** Remove erroneous `core: link:@apollo/client/core` dependency that blocked pnpm install
- **front:** Fix Android config for Capacitor 8 - add `navigation` and `density` to configChanges, update namespace syntax
- **front:** Fix PWA build - set maximumFileSizeToCacheInBytes for large JS bundles (2.27 MB)

### Changed

- **front:** Remove unused `bundledWebRuntime` config from capacitor.config.ts
- **front:** Multiple auto-fixes from oxlint - shorthand object properties, correct Ionic event naming
- **front:** Apply Java 21 compileOptions and Kotlin 2.x compilerOptions in Android build

### Changed

- Update AGENTS.md with flattened monorepo structure, developer commands, and code conventions

## [0.9.4] - 2026-05-26

### Added

- Original Ionic 8 / Capacitor 6 / Laravel 9 stack
