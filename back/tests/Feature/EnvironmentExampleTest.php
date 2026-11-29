<?php

// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2021-2026 Gonzalo Ponce <gonzalo@dowar.xyz>

namespace Tests\Feature;

use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

/**
 * The environment examples are the starting point of every server install:
 * the setup script copies one of them and fills the rest. A key missing from
 * the example breaks the install at the step that needs it: "key:generate"
 * only replaces an existing APP_KEY line, so an example without it aborts
 * with "No APP_KEY variable was found in the .env file".
 */
class EnvironmentExampleTest extends TestCase
{
    /**
     * @return array<string, array{0: string}>
     */
    public static function environmentExamples(): array
    {
        return [
            'production' => ['.env.production.example'],
            'development' => ['.env.development.example'],
        ];
    }

    #[DataProvider('environmentExamples')]
    public function test_the_example_declares_the_app_key_and_the_app_env(string $example): void
    {
        $path = dirname(__DIR__, 2).'/'.$example;
        $this->assertFileExists($path);

        $contents = (string) file_get_contents($path);

        $this->assertMatchesRegularExpression('/^APP_KEY=/m', $contents, "{$example} must declare APP_KEY=");
        $this->assertMatchesRegularExpression('/^APP_ENV=\S+/m', $contents, "{$example} must declare APP_ENV=");
    }
}
