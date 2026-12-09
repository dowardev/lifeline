<?php

// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2021-2026 Gonzalo Ponce <gonzalo@dowar.xyz>

namespace Tests\Feature;

use App\Http\Middleware\ResolveCalendarOwner;
use App\Models\CalendarSource;
use App\Models\ExternalContact;
use App\Models\ExternalEvent;
use App\Models\ExternalTask;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

/**
 * The external listings must say WHICH source contributed each item. The
 * settings modal shows what one calendar contributes, and a source name is
 * not enough to tell two sources apart.
 */
class ExternalSourceAttributionTest extends TestCase
{
    use RefreshDatabase;

    private const OWNER = 'test:sub';

    public function test_external_listings_expose_the_source_id_of_every_item(): void
    {
        $feed = $this->makeSource('Feed');
        $other = $this->makeSource('Other');

        ExternalEvent::create([
            'sso_sub' => self::OWNER,
            'calendar_source_id' => $feed->id,
            'collection_href' => null,
            'external_uid' => 'feed-event',
            'title' => 'Feed event',
            'date_start' => '2026-09-20 12:00:00',
        ]);
        ExternalEvent::create([
            'sso_sub' => self::OWNER,
            'calendar_source_id' => $other->id,
            'collection_href' => null,
            'external_uid' => 'other-event',
            'title' => 'Other event',
            'date_start' => '2026-09-21 12:00:00',
        ]);
        ExternalTask::create([
            'sso_sub' => self::OWNER,
            'calendar_source_id' => $feed->id,
            'collection_href' => null,
            'external_uid' => 'feed-task',
            'title' => 'Feed task',
            'due_at' => '2026-09-20 12:00:00',
        ]);
        ExternalTask::create([
            'sso_sub' => self::OWNER,
            'calendar_source_id' => $other->id,
            'collection_href' => null,
            'external_uid' => 'other-task',
            'title' => 'Other task',
            'due_at' => '2026-09-21 12:00:00',
        ]);
        ExternalContact::create([
            'sso_sub' => self::OWNER,
            'calendar_source_id' => $feed->id,
            'collection_href' => null,
            'external_uid' => 'feed-contact',
            'display_name' => 'Alpha',
            'email' => 'alpha@example.com',
        ]);
        ExternalContact::create([
            'sso_sub' => self::OWNER,
            'calendar_source_id' => $other->id,
            'collection_href' => null,
            'external_uid' => 'other-contact',
            'display_name' => 'Zeta',
            'email' => 'zeta@example.com',
        ]);

        // No test authenticates these routes with real SSO; the existing
        // pattern (ExternalReminderCaptureTest) bypasses the owner middleware
        // and passes the owner explicitly.
        $events = $this->withoutMiddleware(ResolveCalendarOwner::class)
            ->getJson('/api/v1/external-events?calendar_owner='.self::OWNER);
        $events->assertOk()
            ->assertJsonPath('events.0.source_id', $feed->id)
            ->assertJsonPath('events.1.source_id', $other->id)
            ->assertJsonPath('events.0.source_name', 'Feed');

        $tasks = $this->withoutMiddleware(ResolveCalendarOwner::class)
            ->getJson('/api/v1/external-tasks?calendar_owner='.self::OWNER);
        $tasks->assertOk()
            ->assertJsonPath('tasks.0.source_id', $feed->id)
            ->assertJsonPath('tasks.1.source_id', $other->id)
            ->assertJsonPath('tasks.0.source_name', 'Feed');

        $contacts = $this->withoutMiddleware(ResolveCalendarOwner::class)
            ->getJson('/api/v1/external-contacts?calendar_owner='.self::OWNER);
        $contacts->assertOk()
            ->assertJsonPath('contacts.0.source_id', $feed->id)
            ->assertJsonPath('contacts.1.source_id', $other->id)
            ->assertJsonPath('contacts.0.source_name', 'Feed');
    }

    private function makeSource(string $name): CalendarSource
    {
        $source = new CalendarSource;
        $source->forceFill([
            'sso_sub' => self::OWNER,
            'type' => 'ics',
            'name' => $name,
            'url' => encrypt('https://cal.example.com/'.$name.'.ics'),
        ])->save();

        return $source;
    }
}
