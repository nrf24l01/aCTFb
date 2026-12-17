FROM alpine:3.20@sha256:d9e853e87e55526f6b2917df91a2115c36dd7c696a35be12163d44e6e2a4b6bc
COPY checker.sh /usr/local/bin/checker
RUN chmod 0755 /usr/local/bin/checker && adduser -D -u 65534 -H checker 2>/dev/null || true
ENTRYPOINT ["/usr/local/bin/checker"]
