# LifeLine - Deployment Guide

This guide covers deploying LifeLine on shared hosting with SSH support.

> **Note:** Deployment can be done **manually** (SSH, documented here)
> or **automatically** via GitHub Actions with tags (see section 8).

---

## 1. Prerequisites

- PHP 8.3+
- Composer
- Node.js 20+ (CI uses Node 24)
- pnpm
- MariaDB/MySQL (provided by hosting)
- Apache with mod_rewrite
- SSH access

---

## 2. SSO Authentication

LifeLine uses an external SSO server for authentication
([source code](https://github.com/dowardev/lifeline)).
You must set up the SSO server first, then configure the app.

### Configure the SSO Server

1. Log into the SSO admin panel
2. Register LifeLine as a new application:
   - **Client ID:** pick a name (e.g. `lifeline`)
   - **Redirect URIs:** `https://app.yourdomain.com/callback`
   - **Client Secret:** auto-generated

### Auth Flow

1. Frontend redirects the user to the SSO login page
2. SSO returns a signed JWT after successful login
3. Backend verifies the JWT via the `dowardev/sso-server` package
4. Protected routes use the `sso.auth` / `sso.user` middleware

---

## 3. Backend Deployment

### 1. Build Backend Assets

The backend has its own Vite build (Laravel Vite) that compiles
`back/resources/` into `back/public/build/`:

```bash
cd back
pnpm install --frozen-lockfile
pnpm exec vite build
```

### 2. Install Dependencies

```bash
cd back
composer install --no-dev --optimize-autoloader
```

> `--no-dev` skips dev packages (tests, linters).
> `--optimize-autoloader` generates an optimized class map
> for better performance.

> **The SSO package comes from Packagist, not from the sibling monorepo.**
> `back/composer.json` depends on `dowardev/sso-server` through a composer
> *path* repository that points to the sibling `sso` monorepo
> (`../../sso/packages/sso-server`). That monorepo is not part of this
> repository, so it does not exist on a server (nor inside the build
> directory the deploy script creates) and composer fails with
> *"Source path ... is not found for package dowardev/sso-server"*.
> The package is published on Packagist, so the deploy resolves it from
> there — the same thing the CI does through
> `scripts/ci/backend-install.sh`. The deploy script runs that helper
> against the build directory, so the working tree is never touched and the
> artifact ships a real copy of the package (a path repository would be
> installed as a symlink, and the symlink would be broken on the server).

### 3. Configure Environment

Create `back/.env` from the example:

```bash
cp .env.example .env
php artisan key:generate
```

> **Automated first-run:** instead of doing this (and steps 4–5) by hand,
> run [`setup.sh`](setup.sh) on the server. `scripts/deploy/deploy.sh` uploads
> it to the
> app root when `SETUP_SCRIPT="setup.sh"` is configured in
> `scripts/deploy/deploy.conf` (it never runs it automatically):
>
> ```bash
> cd <app-root>   # dir containing back/
> LIFELINE_APP_URL=https://api.yourdomain.com ./setup.sh --non-interactive
> ```
>
> Idempotent — safe to re-run after any deploy (previous answers become
> defaults, so re-runs are Enter-through). It configures the full backend
> `.env` (APP_URL, CORS, DB, MAIL, SSO), proves the DB connection, links
> `public/storage`, runs migrations + caches, and ends with health checks.
> All values accept `LIFELINE_*` env-var overrides in `--non-interactive`
> mode (see `./setup.sh --help`). Note that `APP_URL` must be the public
> backend URL: the guest-invitation email logo is a public image served
> from `{APP_URL}/assets/lifeline_v1.png` (the health check fails if it is
> `localhost`/placeholder).
>
> `CORS_ALLOWED_ORIGINS` is validated: the setup rejects an empty value, a
> placeholder domain (`yourdomain`, `example.com`), an entry carrying a path,
> and a list that names no real origin. A list mixing a real origin with
> `localhost` ones is accepted with a warning. It defaults to
> `FRONTEND_PUBLIC_URL` from `scripts/deploy/deploy.conf`, so the setup
> script and the deploy script share one source of truth for the frontend
> origin. In `--non-interactive` mode it comes from
> `LIFELINE_FRONTEND_ORIGIN` (or `LIFELINE_CORS_ALLOWED_ORIGINS`).

Edit the following variables in `.env`:

<!-- markdownlint-disable MD013 -->
| Variable               | Description              | Example                          |
| ---------------------- | ------------------------ | -------------------------------- |
| `APP_ENV`              | Environment              | `production`                     |
| `APP_DEBUG`            | Debug mode               | `false`                          |
| `APP_URL`              | Backend URL              | `https://api.yourdomain.com`     |
| `DB_HOST`              | MySQL host               | `[provider_host]`                |
| `DB_PORT`              | MySQL port               | `3306`                           |
| `DB_DATABASE`          | Database name            | `[db_name]`                      |
| `DB_USERNAME`          | Database user            | `[db_user]`                      |
| `DB_PASSWORD`          | Database password        | `[db_password]`                  |
| `SESSION_DRIVER`       | Session driver           | `database`                       |
| `CORS_ALLOWED_ORIGINS` | Frontend origins (CORS)  | `https://app.yourdomain.com`     |
| `SSO_URL`              | SSO Server API URL       | `https://auth.yourdomain.com/api`|
| `SSO_JWT_ISSUER`       | JWT issuer               | `https://auth.yourdomain.com`    |
| `SSO_CLIENT_ID`        | Your SSO client ID       | `lifeline`                       |
| `SSO_CLIENT_SECRET`    | Your SSO client secret   | `[your_client_secret]`           |
| `JWKS_CACHE_TTL`       | JWKS cache TTL (seconds) | `3600`                           |
| `MAIL_MAILER`          | Mail driver              | `smtp`                           |
| `MAIL_HOST`            | SMTP server              | `smtp.yourdomain.com`            |
| `MAIL_PORT`            | SMTP port                | `587`                            |
| `MAIL_USERNAME`        | SMTP user                | `[email]`                        |
| `MAIL_PASSWORD`        | SMTP password            | `[password]`                     |
| `MAIL_FROM_ADDRESS`    | Sender email             | `noreply@yourdomain.com`         |
| `QUEUE_CONNECTION`     | Queue driver             | `sync`                           |
<!-- markdownlint-enable MD013 -->

> See [section 2](#2-sso-authentication) to obtain SSO credentials.
>
> **JWT keys:** if your deployment validates JWTs with local RSA keys,
> generate them once with `php artisan jwt:generate-keys` (creates
> `back/keys/`). The test pipeline does the same.

### 4. Upload Files

Upload the `back/` folder to your hosting. Typical path:

- `/home/[user]/lifeline/back/`

### 5. Run Migrations & Cache

```bash
php artisan migrate --force
php artisan config:cache
php artisan route:cache
php artisan storage:link
```

> `--force` disables the interactive prompt.
> Required for automated / CI deployments.

---

## 4. Frontend Deployment

### 1. Configure Environment

Create `front/.env.production` from the example:

```bash
cp .env.production.example .env.production
```

<!-- markdownlint-disable MD013 -->
| Variable                | Description            | Example                          |
| ----------------------- | ---------------------- | -------------------------------- |
| `VITE_API_URL`          | Laravel backend URL    | `https://yourdomain.com/api/v1`  |
| `VITE_SSO_URL`          | SSO Server API URL     | `https://auth.yourdomain.com/api`|
| `VITE_SSO_FRONTEND_URL` | SSO frontend URL       | `https://auth.yourdomain.com`    |
| `VITE_SSO_CLIENT_ID`    | Your SSO client ID     | `lifeline`                       |
<!-- markdownlint-enable MD013 -->

> See [section 2](#2-sso-authentication) to obtain SSO credentials.
>
> The API base path is `/api/v1` (e.g. `https://yourdomain.com/api/v1`).
> The backend must be reachable at that path from the browser.

### 2. Build for Production

```bash
cd front
pnpm install --frozen-lockfile
pnpm exec vite build
```

### 3. Upload Frontend Files

Upload `front/dist/` to the hosting public directory:

- `/home/[user]/public_html/`

---

## 5. Apache Configuration

### .htaccess (SPA fallback)

Make sure `.htaccess` in `public_html/` contains:

```apache
RewriteEngine On
RewriteCond %{REQUEST_FILENAME} !-f
RewriteCond %{REQUEST_FILENAME} !-d
RewriteRule . /index.html [L]
```

**Note:** In shared hosting, configure subdomains (`app.yourdomain.com`, `api.yourdomain.com`) through your hosting panel. The provider sets up the corresponding VirtualHost automatically.

---

## 6. SSL

Enable HTTPS through your hosting control panel
(most providers offer free Let's Encrypt certificates)
or configure your SSL certificate manually.

After enabling SSL, update `.env` files to use `https://`.

---

## 7. Deployment Checklist

- [ ] Backend files uploaded to hosting
- [ ] Backend Vite assets built (`back/public/build/`)
- [ ] Frontend built and uploaded to public directory
- [ ] Database created and migrations executed
- [ ] Environment variables configured for production
- [ ] SSO server set up and credentials obtained
- [ ] SSO URLs updated to production
- [ ] SSL/HTTPS enabled
- [ ] Rewrite rules working (SPA + API)
- [ ] Authentication flow tested
- [ ] Application logs verified

---

## 8. GitHub Actions

See `.github/workflows/ci.yml` in the project root.

> **The release workflow runs on tags.** Pull requests run the validation jobs
> only. The tag regex is
> `vX.Y.Z`, `vX.Y.Z-alpha.N`, `vX.Y.Z-beta.N`, `vX.Y.Z-rc.N`, and
> `vX.Y.Z-dryrun.N`.

### Required CI/CD Variables

Configure these in GitHub → Settings → Secrets and variables → Actions. The
exact name and type of each one is documented in
[`CI_TEMPLATE.md`](CI_TEMPLATE.md).

<!-- markdownlint-disable MD013 -->
| Variable               | Description              | Example                        |
| ---------------------- | ------------------------ | ------------------------------ |
| `SSH_PRIVATE_KEY`      | Server SSH private key   | `[ssh_private_key]`            |
| `SSH_KNOWN_HOSTS`      | Server SSH known hosts   | `[ssh_known_hosts]`            |
| `SSH_HOST`             | Server host              | `yourdomain.com`               |
| `SSH_PORT`             | SSH port                 | `[ssh_port]`                   |
| `SSH_USER`             | SSH user                 | `your-user`                    |
| `DEPLOY_PATH_BACKEND`  | Backend path on server   | `/home/user/lifeline/back`     |
| `DEPLOY_PATH_FRONTEND` | Frontend path on server  | `/home/user/public_html`       |
<!-- markdownlint-enable MD013 -->

The frontend build reads its `VITE_*` values from `front/.env.production`
during the `frontend_build` job, so commit that file (or a default example)
if the build needs production values.

### Trigger

```bash
git tag -a v1.0.0 -m "Release 1.0.0"
git push origin v1.0.0
```

The workflow jobs run in order: `lint` → `test` → `build` → `deploy` → `rollback`.
The run appears in GitHub → **Actions**.

### Validate CI without a release (dryrun)

To exercise the pipeline against the real server without releasing, push a
tag with the `-dryrun.N` suffix:

```bash
git tag -a v0.0.0-dryrun.1 -m "dryrun: validate CI changes against server"
git push origin v0.0.0-dryrun.1
# ... watch pipeline, verify behaviour ...
git tag -d v0.0.0-dryrun.1
git push origin :refs/tags/v0.0.0-dryrun.1
```

> ⚠️ `dryrun` tags trigger the **full pipeline including deploy**, so the
> target server receives a build. Only use this to validate CI changes.
> They never publish to npm: the publication is gated on a stable release tag.

---

## 9. Rollback

The workflow includes two **manual** rollback jobs (GitHub → Actions →
Run workflow → `rollback_backend` / `rollback_frontend`). Each job:

1. Finds the previous release tag (2nd highest `v*` tag)
2. Checks out that tag's `back/` or `front/` sources
3. Rebuilds (frontend only) and deploys the same way as the regular jobs

> Rollback runs migrations with `--force`, so ensure the previous release
> is compatible with the current database schema.

---

## 10. Domain Summary

| Service     | Development (default)      | Production                   |
| ----------- | -------------------------- | ---------------------------- |
| Frontend    | `http://localhost:5173`    | `https://app.yourdomain.com` |
| Backend API | `http://localhost:8004`    | `https://api.yourdomain.com` |
| SSO Server  | `http://localhost:8001`    | `https://auth.yourdomain.com`|

## 11. Deploy Script Guards

`scripts/deploy/deploy.sh` refuses to ship a release that the browser cannot
use, or that the server does not actually serve.

| Guard | What it stops |
| ----- | -------------- |
| **CORS preflight** (before the build) | Reads `CORS_ALLOWED_ORIGINS` from `back/.env` **on the server** and **warns** when it is empty, a placeholder, an origin with a path, or names no real origin, and when it does not include `FRONTEND_PUBLIC_URL`. A deploy delivers code, it does not administer the runtime configuration of the server, so this never stops a deploy by itself — export `DEPLOY_STRICT_CORS=true` to turn the warning into a failure. Without this warning the API answers and the browser refuses to read the response: the user is logged into the SSO but not into the app. |
| **Route parity** (after the backend deploy) | Compares the routes of the artifact just built with the routes the deployed backend answers (`php artisan route:list --json`) and prints the difference with the fix. A deploy that only replaces the frontend leaves an older API behind, and the UI starts asking for routes the server never had: every call answers `404`. The deploy also clears the compiled route cache before regenerating it, so a stale cache never survives an extraction. **It reports, it does not fail**: the code was delivered, and the state of the hosting is not the deploy's to guarantee. |
| **Public API probe** (after the backend deploy) | Requests a known route through the public API URL (`PUBLIC_API_URL`). A `404` means the server is not serving the code that was just deployed: wrong document root, a tree the web server cannot read, or a stale cache. Reports only, with the three checks to run. |
| **Permissions normalization** (during the extraction) | The extraction inherits the umask of the shell. On a host with a restrictive umask the tree lands as `700`/`600` and the web server cannot read it: every request answers `404` while the app is perfect when booted by hand. The deploy sets `u+rwX,go+rX` on the extracted tree. |
| **`--diag`** (any time) | Read-only inspection of the server: the resolved deploy path, the vhost, the files on disk, the route cache, the opcache settings, the environment sanity (without printing values) and the last errors of `laravel.log`. Deploys nothing. |

`FRONTEND_PUBLIC_URL` in `scripts/deploy/deploy.conf` is the origin that
serves the frontend (`scheme://host`, no path). It is also the default for
the `CORS_ALLOWED_ORIGINS` prompt of `setup.sh`.

`PUBLIC_API_URL` in the same file is the origin that serves the API
(`scheme://host`, no path). With it, the deploy can probe the API the users
actually hit, instead of only the artifact on disk.

## 12. What the Deploy Fails On

The deploy fails only on **its own work**: the checks (tests, lint), the
build, the upload, the extraction and the artisan steps it runs on the
server. Everything about the state of the hosting — the CORS allowlist, the
compiled route cache, the vhost pointing somewhere else — is **reported**,
never turned into a failed deploy: the code was delivered, and the operator
owns the server.

| Variable | Effect |
| -------- | ------ |
| `DEPLOY_STRICT_CORS=true` | Turns the CORS preflight warning into a failure. |
| `DEPLOY_STRICT_VERIFY=true` | Turns the route parity warning into a failure. |
