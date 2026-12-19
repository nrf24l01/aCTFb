# Minimal deployment — core platform only
#
# Starts: backend, frontend, PostgreSQL, Redis, NATS, retention,
# events-dispatcher. No file uploads, no S3, no instances, no A+D, no email.
#
# Copy this whole directory to a private 0700 directory on the host, copy
# ../../../../../deploy/compose.yaml next to these files, replace every
# CHANGE_ME value, then:
#
#   docker compose pull && docker compose up -d
#
# First admin:
#   docker compose exec -T backend /app/backend admin create \
#     --username admin --email admin@example.com --password-stdin
#
# This config registers users with no confirmation round-trip (email disabled)
# and grants immediate sessions. Add the email block later without changing
# the data volume.

HOST_PORT: see .env (frontend loopback publish)
