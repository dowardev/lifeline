<?php

// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2021-2026 Gonzalo Ponce <gonzalo@dowar.xyz>

namespace Tests\Feature;

use App\Http\Controllers\CalendarSourceTestController;
use App\Http\Middleware\ResolveCalendarOwner;
use App\Models\CalendarSource;
use App\Models\ExternalEvent;
use App\Models\ExternalTask;
use App\Services\CalendarSyncService;
use GuzzleHttp\Client;
use GuzzleHttp\Exception\RequestException;
use GuzzleHttp\Handler\MockHandler;
use GuzzleHttp\Psr7\Request;
use GuzzleHttp\Psr7\Response;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

/**
 * Issue #19: an ICS feed imports its VTODO components as external tasks,
 * with the VALARM reminders of both VEVENT and VTODO.
 */
class IcsTasksImportTest extends TestCase
{
    use RefreshDatabase;

    private const OWNER = 'test:sub';

    private function makeIcsSource(): CalendarSource
    {
        $source = new CalendarSource;
        $source->forceFill([
            'sso_sub' => self::OWNER,
            'type' => 'ics',
            'name' => 'Feed',
            'url' => encrypt('https://cal.example.com/feed.ics'),
        ])->save();

        return $source;
    }

    /**
     * A CalendarSyncService whose HTTP layer replays canned ICS bodies, one
     * per sync, in order.
     */
    private function serviceWithIcs(string ...$bodies): CalendarSyncService
    {
        $queue = array_map(
            fn (string $body) => new Response(200, [], $body),
            $bodies
        );

        return $this->serviceWithQueue($queue);
    }

    private function serviceWithQueue(array $queue): CalendarSyncService
    {
        $client = new Client(['handler' => new MockHandler($queue)]);

        return new class($client) extends CalendarSyncService
        {
            public function __construct(private readonly Client $forcedClient) {}

            protected function httpClient(): Client
            {
                return $this->forcedClient;
            }
        };
    }

    private function feed(string $body): string
    {
        return "BEGIN:VCALENDAR\r\nVERSION:2.0\r\n".$body."END:VCALENDAR\r\n";
    }

    private function todo(string $uid, string $extra = '', string $alarms = ''): string
    {
        return "BEGIN:VTODO\r\nUID:{$uid}\r\n".$extra.$alarms."END:VTODO\r\n";
    }

    public function test_ics_sync_imports_vtodo_as_external_task_with_due_and_timezone(): void
    {
        $source = $this->makeIcsSource();
        $ics = $this->feed($this->todo(
            'todo-ics-1@example.com',
            "DUE;TZID=America/New_York:20260920T170000\r\nSUMMARY:Enviar informe\r\n"
        ));

        $result = $this->serviceWithIcs($ics)->syncSource($source);

        $this->assertTrue($result['ok'], (string) json_encode($result));
        $task = ExternalTask::where('external_uid', 'todo-ics-1@example.com')->firstOrFail();
        $this->assertSame('Enviar informe', $task->title);
        $this->assertSame('2026-09-20 17:00:00', $task->due_at->format('Y-m-d H:i:s'));
        $this->assertSame('America/New_York', $task->time_zone);
        $this->assertNull($task->collection_href);
    }

    public function test_ics_vtodo_valarm_is_measured_against_due(): void
    {
        $source = $this->makeIcsSource();
        $ics = $this->feed($this->todo(
            'todo-ics-2@example.com',
            "DTSTART:20260920T090000Z\r\nDUE:20260920T170000Z\r\nSUMMARY:Task\r\n",
            "BEGIN:VALARM\r\nACTION:DISPLAY\r\nTRIGGER:-PT30M\r\nEND:VALARM\r\n"
        ));

        $result = $this->serviceWithIcs($ics)->syncSource($source);

        $this->assertTrue($result['ok'], (string) json_encode($result));
        $task = ExternalTask::where('external_uid', 'todo-ics-2@example.com')->firstOrFail();
        // The alarm fires 30 minutes before the 09:00 DTSTART, which is
        // 30600 seconds before the 17:00 DUE.
        $this->assertSame([30600], $task->reminder_offsets_seconds);
    }

    public function test_ics_feed_with_events_and_tasks_imports_both(): void
    {
        $source = $this->makeIcsSource();
        $ics = $this->feed(
            "BEGIN:VEVENT\r\nUID:evt-ics-1@example.com\r\n"
            ."DTSTART:20260920T120000Z\r\nDTEND:20260920T130000Z\r\nSUMMARY:Standup\r\n"
            ."BEGIN:VALARM\r\nACTION:DISPLAY\r\nTRIGGER:-PT15M\r\nEND:VALARM\r\n"
            ."END:VEVENT\r\n"
            .$this->todo('todo-ics-3@example.com', "DUE:20260921T170000Z\r\nSUMMARY:Task\r\n")
        );

        $result = $this->serviceWithIcs($ics)->syncSource($source);

        $this->assertTrue($result['ok'], (string) json_encode($result));
        $this->assertSame(1, ExternalEvent::count());
        $this->assertSame(1, ExternalTask::count());
        $this->assertSame([900], ExternalEvent::firstOrFail()->reminder_offsets_seconds);
        $this->assertSame([], ExternalTask::firstOrFail()->reminder_offsets_seconds);
    }

    public function test_second_sync_of_the_same_feed_does_not_duplicate_tasks(): void
    {
        $source = $this->makeIcsSource();
        $ics = $this->feed($this->todo('todo-ics-4@example.com', "DUE:20260920T170000Z\r\nSUMMARY:Task\r\n"));
        $service = $this->serviceWithIcs($ics, $ics);

        $first = $service->syncSource($source);
        $second = $service->syncSource($source);

        $this->assertTrue($first['ok'], (string) json_encode($first));
        $this->assertTrue($second['ok'], (string) json_encode($second));
        $this->assertSame(1, ExternalTask::count());
        $this->assertSame(0, $second['stats']['pruned']);
    }

    public function test_tasks_removed_from_the_feed_are_pruned_when_the_feed_is_confirmed(): void
    {
        $source = $this->makeIcsSource();
        $both = $this->feed(
            $this->todo('todo-ics-5@example.com', "DUE:20260920T170000Z\r\nSUMMARY:Kept\r\n")
            .$this->todo('todo-ics-6@example.com', "DUE:20260921T170000Z\r\nSUMMARY:Dropped\r\n")
        );
        $one = $this->feed($this->todo('todo-ics-5@example.com', "DUE:20260920T170000Z\r\nSUMMARY:Kept\r\n"));
        $service = $this->serviceWithIcs($both, $one);

        $this->assertTrue($service->syncSource($source)['ok']);
        $second = $service->syncSource($source);

        $this->assertTrue($second['ok'], (string) json_encode($second));
        $this->assertSame(['todo-ics-5@example.com'], ExternalTask::pluck('external_uid')->all());
    }

    public function test_a_failed_fetch_does_not_prune_stored_tasks(): void
    {
        $source = $this->makeIcsSource();
        $ics = $this->feed($this->todo('todo-ics-7@example.com', "DUE:20260920T170000Z\r\nSUMMARY:Task\r\n"));
        $service = $this->serviceWithQueue([
            new Response(200, [], $ics),
            new RequestException('boom', new Request('GET', 'https://cal.example.com/feed.ics')),
        ]);

        $this->assertTrue($service->syncSource($source)['ok']);
        $failed = $service->syncSource($source);

        $this->assertFalse($failed['ok']);
        $this->assertSame(1, ExternalTask::count());
    }

    public function test_ics_connection_test_reports_event_and_task_counts_separately(): void
    {
        $this->bindTestController($this->feed(
            "BEGIN:VEVENT\r\nUID:evt-ics-2@example.com\r\n"
            ."DTSTART:20260920T120000Z\r\nDTEND:20260920T130000Z\r\nSUMMARY:Standup\r\nEND:VEVENT\r\n"
            .$this->todo('todo-ics-8@example.com', "DUE:20260921T170000Z\r\nSUMMARY:Task\r\n")
        ));

        $response = $this->withoutMiddleware(ResolveCalendarOwner::class)
            ->postJson('/api/v1/calendar-sources/test', [
                'type' => 'ics',
                'url' => 'https://cal.example.com/feed.ics',
            ]);

        $response->assertOk()
            ->assertJsonPath('ok', true)
            ->assertJsonPath('event_count', 1)
            ->assertJsonPath('task_count', 1);
    }

    public function test_ics_connection_test_accepts_a_feed_that_carries_only_tasks(): void
    {
        $this->bindTestController($this->feed(
            $this->todo('todo-ics-9@example.com', "DUE:20260921T170000Z\r\nSUMMARY:Task\r\n")
        ));

        $response = $this->withoutMiddleware(ResolveCalendarOwner::class)
            ->postJson('/api/v1/calendar-sources/test', [
                'type' => 'ics',
                'url' => 'https://cal.example.com/feed.ics',
            ]);

        $response->assertOk()
            ->assertJsonPath('event_count', 0)
            ->assertJsonPath('task_count', 1);
    }

    private function bindTestController(string $ics): void
    {
        $client = new Client(['handler' => new MockHandler([new Response(200, [], $ics)])]);

        $this->app->instance(CalendarSourceTestController::class, new class($client) extends CalendarSourceTestController
        {
            public function __construct(private readonly Client $forcedClient) {}

            protected function httpClient(): Client
            {
                return $this->forcedClient;
            }
        });
    }
}
