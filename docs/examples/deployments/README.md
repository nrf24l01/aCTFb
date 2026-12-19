# Deployment examples

Ready-to-adapt configurations for the supported deployment shapes. Each
directory is a complete operator bundle: copy it to a private `0700`
directory on the host, fill the `CHANGE_ME` values, then run:

```bash
docker compose pull
docker compose up -d          # add --profile flags per the scenario README
```

| Directory | Shape |
| --- | --- |
| `minimal` | Core platform only: backend, frontend, PostgreSQL, Redis, NATS, retention, events-dispatcher. No file uploads, no S3, no instances, no A+D. |
| `bundled-s3` | Minimal + bundled RustFS object storage (`s3` profile) + file uploads (`files` profile) + ClamAV. |
| `external-s3` | File uploads against your own S3-compatible store (MinIO/Garage/AWS) — no bundled RustFS, presigned URLs through your public host. |
| `full` | Everything: bundled S3, files, runtime instances (docker runner), A+D workers, personal repositories, runner machine for checkers. |

## Common rules (every scenario)

- The deployment directory is `0700`. `config.yaml` is `0644` (the backend
  runs as UID/GID 10001; group-`10001` `0640` is the hardened variant and
  needs root to chown). `.env` is `0600` — it holds datasource secrets.
- `config.yaml` owns application settings (JWT, cookies/origins, feature
  flags, worker limits). `.env` owns datasource connections and Docker
  publishes only. Never swap them.
- `web_app.allowed_origins` must contain the exact browser origin. For the
  local HTTP demo that is `http://localhost:8080` with
  `secure_cookies: false`; public HTTPS uses the real origin with
  `secure_cookies: true`.
- The frontend is the only host-published service, on `127.0.0.1:$HOST_PORT`.
  Your main nginx terminates TLS and proxies to it; S3 presigned URLs are
  proxied the same way (see `nginx/`).
- First admin: `docker compose exec -T backend /app/backend admin create
  --username admin --email admin@example.com --password-stdin` (password on
  stdin, never argv).

## Scenarios not covered by a directory


- **External SMTP**: set `SMTP_HOST`/`SMTP_PORT`/`SMTP_FROM` in `.env`, enable
  `email.enabled` + `security.email_verify` in `config.yaml`, start the
  `email` profile (notification worker), and open `S3`-style TLS on your
  proxy for nothing — SMTP is worker→server outbound only. With email
  verification on, registration auto-sends a confirmation code and the
  account has no session until the code is entered (see the auth flow).
- **Kubernetes / Proxmox / KubeVirt runners**: same shape as the `full`
  scenario — the placement profiles in `config.yaml` reference the compute
  integration IDs you register in Integrations; the instance-worker is
  configured with each provider's socket/credential requirements.

## Validation status

Every `.env.example` here was validated against `deploy/compose.yaml` with
its scenario's exact profile set (`docker compose ... config --quiet`), and
every `config.yaml` parses with the backend's YAML loader shape. Replace
only the `CHANGE_ME_*` values.
