<?php

return [
    'paths' => ['api/*'],
    'allowed_methods' => ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    // Fail closed: without an explicit allowlist no cross-origin caller is
    // accepted. A placeholder default (a localhost origin, an example domain)
    // survives every deployment and silently blocks the real frontend: the API
    // answers, the browser refuses to read the response.
    // Origins are normalized (trimmed, trailing slash removed): the browser
    // sends "https://app.example.com" without the slash, so an allowlist
    // written as "https://app.example.com/" has to match it.
    'allowed_origins' => array_values(array_filter(array_map(
        fn (string $origin): string => rtrim(trim($origin), '/'),
        explode(',', (string) env('CORS_ALLOWED_ORIGINS', ''))
    ))),
    'allowed_origins_patterns' => [],
    'allowed_headers' => ['Content-Type', 'X-Requested-With', 'Authorization', 'Accept', 'dpop', 'x-guest-id'],
    'exposed_headers' => ['X-Guest-Token'],
    'max_age' => 86400,
    'supports_credentials' => true,
];
