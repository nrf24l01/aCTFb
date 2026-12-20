---
name: actfb-deploy
description: Deploy and operate the aCTFb production bundle (compose profiles, config/.env split, admin CLI, storage-init, nginx loopback pattern). Use when the user wants to deploy aCTFb, start/stop profiles, create the first admin, or debug a deployment.
---

# aCTFb deployment

The operator bundle is `deploy/compose.yaml` + `deploy/config.yaml` (template) +
`deploy/.env.example`. Copy all three to a private `0700` directory on the host.
Examples for every shape: `docs/examples/deployments/` (minimal, bundled-s3,
external-s3, full).

## Hard rules

- `config.yaml` = application settings (JWT, cookies/origins, feature flags,
  worker limits). `.env` = datasource secrets + Docker publishes only. Never
  swap them; never commit filled copies.
- `web_app.allowed_origins` must contain the exact browser origin. Local HTTP
  demo: `secure_cookies: false` + `http://localhost:8080`. Public HTTPS: real
  origin + `secure_cookies: true`.
- Frontend is the only host-published service: `127.0.0.1:$HOST_PORT`. Main
  nginx terminates TLS and proxies; S3 presigned URLs are proxied the same way
  (`S3_PRESIGN_ENDPOINT` must be the public address).
- The Postgres **volume wins over a fresh .env**: an existing data directory
  keeps its original password. Recover it from the old deployment's `.env`
  before recreating the backend.

## Profiles

`email` (notification worker) · `s3` (bundled RustFS) · `files` (storage-init +
file-scanner, needs `files.enabled` in config.yaml) · `plugins` · `ad` (A+D
workers, needs `attack_defense.enabled`) · `runtime` (instance-worker, needs
`deployment.enabled`).

## Steps

1. Fill `.env` (datasources, `ACTFB_DOCKER_GID=$(stat -c %g
   /var/run/docker.sock)`), fill `config.yaml` (secrets via
   `openssl rand -hex 48`, origins, feature flags).
2. `docker compose pull && docker compose up -d` (add profiles).
3. With files: `docker compose --profile s3 --profile files run --rm storage-init`
   once (creates the bucket, refuses empty S3 credentials).
4. First admin (never SQL):
   ```bash
   printf '%s' "$ADMINPW" | docker compose exec -T backend /app/backend admin \
     create --username admin --email admin@example.com --password-stdin
   ```
   Reset instead: `... admin reset-password --username admin --password-stdin`.
5. Verify: `curl -fsS http://127.0.0.1:8080/ready`, then login via API/UI.

## Debugging

- Backend won't start: read its log — config errors name the exact key
  (`config file parsing error: line N: key already defined` is a duplicated
  YAML key).
- `config.yaml: permission denied`: file mode must be readable by UID/GID
  10001 (`0644`, or `0640 group 10001` which needs root chown).
- Postgres auth failed: volume wins — restore the old password from the old
  `.env`.
- Full guide: `docs/production.md`; scenarios: `docs/examples/deployments/`.
