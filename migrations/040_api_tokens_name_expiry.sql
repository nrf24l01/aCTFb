-- A token name becomes reusable once its previous token is revoked OR
-- expired. PostgreSQL requires partial-index predicates to be IMMUTABLE, so a
-- predicate using clock_timestamp()/now() is rejected at migration time. Keep
-- the 039 partial unique index (revoked_at IS NULL) and retire an expired
-- predecessor row inside a BEFORE INSERT trigger so the insert passes the
-- existing unique index. Concurrent inserts still collide on the unique index.
-- +goose Up
-- +goose StatementBegin
CREATE OR REPLACE FUNCTION api_tokens_free_expired_name() RETURNS trigger AS $$
BEGIN
    UPDATE api_tokens
       SET revoked_at = clock_timestamp()
     WHERE user_id = NEW.user_id
       AND name = NEW.name
       AND revoked_at IS NULL
       AND expires_at IS NOT NULL
       AND expires_at <= clock_timestamp();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
-- +goose StatementEnd

DROP TRIGGER IF EXISTS api_tokens_free_expired_name_trg ON api_tokens;
CREATE TRIGGER api_tokens_free_expired_name_trg
    BEFORE INSERT ON api_tokens
    FOR EACH ROW
    EXECUTE FUNCTION api_tokens_free_expired_name();

-- +goose Down
DROP TRIGGER IF EXISTS api_tokens_free_expired_name_trg ON api_tokens;
DROP FUNCTION IF EXISTS api_tokens_free_expired_name();
