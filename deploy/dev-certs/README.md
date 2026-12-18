# Development TLS trust for remote checker runners

`runner-ca.pem` is the CA that signs the development runner's Engine API
server certificate (docker-in-docker `ad-runner1`). The trusted ad-worker
mounts it via SSL_CERT_FILE so HTTPS + mTLS validation succeeds against the
self-signed development CA. Production runners use operator-issued
certificates; the client keypair lives in the integration's sealed
credentials, never here.
