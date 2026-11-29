<?php

// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2021-2026 Gonzalo Ponce <gonzalo@dowar.xyz>

namespace Tests\Feature;

use PHPUnit\Framework\TestCase;

/**
 * The CORS allowlist must fail closed. A placeholder default (a localhost
 * origin, an example domain) survives every deployment and silently blocks
 * the real frontend: the API answers, the browser refuses to read it.
 *
 * The config file is read directly, without booting the application, so the
 * allowlist depends only on the environment this test sets.
 */
class CorsAllowedOriginsTest extends TestCase
{
    private string|false $originalEnv = false;

    private string|false $originalServer = false;

    protected function setUp(): void
    {
        parent::setUp();

        $this->originalEnv = $_ENV['CORS_ALLOWED_ORIGINS'] ?? false;
        $this->originalServer = $_SERVER['CORS_ALLOWED_ORIGINS'] ?? false;
    }

    protected function tearDown(): void
    {
        if ($this->originalEnv === false) {
            putenv('CORS_ALLOWED_ORIGINS');
            unset($_ENV['CORS_ALLOWED_ORIGINS']);
        } else {
            putenv('CORS_ALLOWED_ORIGINS='.$this->originalEnv);
            $_ENV['CORS_ALLOWED_ORIGINS'] = $this->originalEnv;
        }

        if ($this->originalServer === false) {
            unset($_SERVER['CORS_ALLOWED_ORIGINS']);
        } else {
            $_SERVER['CORS_ALLOWED_ORIGINS'] = $this->originalServer;
        }

        parent::tearDown();
    }

    public function test_it_allows_no_origin_when_the_env_var_is_missing(): void
    {
        $this->clearCorsEnv();

        $cors = require dirname(__DIR__, 2).'/config/cors.php';

        $this->assertSame([], $cors['allowed_origins']);
    }

    public function test_it_keeps_the_configured_origins_without_spaces(): void
    {
        putenv('CORS_ALLOWED_ORIGINS=https://lifeline.dowar.xyz , https://other.dowar.xyz');

        $cors = require dirname(__DIR__, 2).'/config/cors.php';

        $this->assertSame(
            ['https://lifeline.dowar.xyz', 'https://other.dowar.xyz'],
            $cors['allowed_origins']
        );
    }

    public function test_it_ignores_empty_entries(): void
    {
        putenv('CORS_ALLOWED_ORIGINS=,https://lifeline.dowar.xyz,');

        $cors = require dirname(__DIR__, 2).'/config/cors.php';

        $this->assertSame(['https://lifeline.dowar.xyz'], $cors['allowed_origins']);
    }

    public function test_it_drops_the_trailing_slash_of_an_origin(): void
    {
        // The browser sends "https://lifeline.dowar.xyz" without the slash:
        // an allowlist written with it has to match anyway.
        putenv('CORS_ALLOWED_ORIGINS=https://lifeline.dowar.xyz/');

        $cors = require dirname(__DIR__, 2).'/config/cors.php';

        $this->assertSame(['https://lifeline.dowar.xyz'], $cors['allowed_origins']);
    }

    private function clearCorsEnv(): void
    {
        putenv('CORS_ALLOWED_ORIGINS');
        unset($_ENV['CORS_ALLOWED_ORIGINS'], $_SERVER['CORS_ALLOWED_ORIGINS']);
    }
}
