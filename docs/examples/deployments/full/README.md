# Full deployment — competitions, files, runners

Profiles: default + s3 + files + runtime + ad.

    docker compose pull
    docker compose --profile s3 --profile files --profile runtime --profile ad up -d

Enables: file submissions (RustFS), runtime instances (docker runner),
A+D workers (checkers on runner machines via compute integration),
personal Git repositories, projects Library.

Order of operations for labs/checkers:
1. Integrations -> register the runner's compute integration (DOCKER,
   baseUrl https://<runner>:2376, strict settings with
   dedicatedNodeVerified, mTLS keypair in sealed credentials).
2. Templates -> publish an immutable version, allowlist it for the
   board/module with that integration as target.
3. Bind to a pentest module (config) or INSTANCE task; participants start
   the environment; A+D personal runs execute on the runner.

Email is disabled in this example; add SMTP + the email profile when you
want registration confirmation codes.
