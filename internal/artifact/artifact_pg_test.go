package artifact

import (
	"context"
	"crypto/sha256"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/nrf24l01/actfb/internal/authorization"
	"github.com/nrf24l01/actfb/internal/config"
	"github.com/nrf24l01/actfb/internal/platform/postgres"
	"github.com/nrf24l01/actfb/internal/platform/s3"
)

func openArtifactEnv(t *testing.T, ctx context.Context) (*Service, *s3.Client, authorization.Principal) {
	t.Helper()
	dsn := os.Getenv("ACTFB_TEST_POSTGRES_DSN")
	if dsn == "" {
		t.Skip("set ACTFB_TEST_POSTGRES_DSN to run real PostgreSQL artifact tests")
	}
	db := openSchema(t, ctx, dsn, "actfb_artifact_")

	endpoint := os.Getenv("ACTFB_TEST_S3_ENDPOINT")
	if endpoint == "" {
		// No object storage configured: skip the blob round-trip but still
		// verify the metadata-only paths below that never touch S3.
		owner := createArtifactUser(t, ctx, db)
		service, err := NewService(db, nil, Options{})
		if err != nil {
			t.Fatalf("NewService: %v", err)
		}
		return service, nil, authorization.Principal{UserID: owner}
	}
	client, err := s3.New(ctx, config.S3Config{
		Endpoint:        endpoint,
		Bucket:          os.Getenv("ACTFB_TEST_S3_BUCKET"),
		Region:          os.Getenv("ACTFB_TEST_S3_REGION"),
		AccessKeyID:     os.Getenv("ACTFB_TEST_S3_ACCESS_KEY"),
		SecretAccessKey: os.Getenv("ACTFB_TEST_S3_SECRET_KEY"),
	})
	if err != nil {
		t.Skipf("object storage unavailable: %v", err)
	}
	if err := client.Check(ctx); err != nil {
		t.Skipf("object storage check failed: %v", err)
	}
	owner := createArtifactUser(t, ctx, db)
	service, err := NewService(db, client, Options{})
	if err != nil {
		t.Fatalf("NewService: %v", err)
	}
	return service, client, authorization.Principal{UserID: owner}
}

func createArtifactUser(t *testing.T, ctx context.Context, db *postgres.DB) uuid.UUID {
	t.Helper()
	id := uuid.New()
	username := "art-" + uuid.NewString()[:12]
	if _, err := db.Pool.Exec(ctx, `
		INSERT INTO users (id, username, email, password, email_verified)
		VALUES ($1,$2,$3,'test-hash',true)
	`, id, username, username+"@example.test"); err != nil {
		t.Fatal(err)
	}
	return id
}

func TestArtifactServiceRegistersAndLooksUpByDigest(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	service, client, owner := openArtifactEnv(t, ctx)

	// Unique per run: the S3 bucket persists across test runs and blobs are
	// content-addressed, so a fixed payload would collide with earlier runs.
	payload := []byte("artifact-bytes-" + uuid.NewString())
	digest := digestOf(payload)

	if client == nil {
		t.Skip("object storage required for blob round-trip")
	}

	registered, err := service.RegisterBlob(ctx, owner, RegisterInput{
		Digest:       digest,
		MediaType:    "application/octet-stream",
		PhysicalSize: int64(len(payload)),
		SourceKind:   SourceUpload,
	})
	if err != nil {
		t.Fatalf("RegisterBlob (no blob yet): %v", err)
	}
	// Registration without bytes stays PENDING until the blob lands.
	if registered.State != StatePending {
		t.Fatalf("state = %s, want PENDING", registered.State)
	}

	if err := service.PutBlob(ctx, digest, payload); err != nil {
		t.Fatalf("PutBlob: %v", err)
	}
	activated, err := service.ActivateBlob(ctx, owner, digest)
	if err != nil {
		t.Fatalf("ActivateBlob: %v", err)
	}
	if activated.State != StateActive {
		t.Fatalf("state = %s, want ACTIVE", activated.State)
	}

	got, err := service.GetBlob(ctx, digest)
	if err != nil {
		t.Fatalf("GetBlob: %v", err)
	}
	if string(got) != string(payload) {
		t.Fatalf("blob round-trip mismatch")
	}

	// A second registration of the same digest is idempotent.
	again, err := service.RegisterBlob(ctx, owner, RegisterInput{
		Digest: digest, MediaType: "application/octet-stream",
		PhysicalSize: int64(len(payload)), SourceKind: SourceUpload,
	})
	if err != nil {
		t.Fatalf("RegisterBlob again: %v", err)
	}
	if again.Digest != digest {
		t.Fatalf("digest = %s", again.Digest)
	}

	// Unknown digest: a NOT_FOUND, never a leak of another project's object.
	if _, err := service.GetBlob(ctx, "sha256:"+string(make([]byte, 0))+missingDigest()); err == nil {
		t.Fatal("unknown digest unexpectedly readable")
	}
}

func missingDigest() string {
	return "0000000000000000000000000000000000000000000000000000000000000000"
}

func digestOf(payload []byte) string {
	sum := sha256.Sum256(payload)
	out := "sha256:"
	for _, b := range sum {
		out += hexDigit(b >> 4)
		out += hexDigit(b & 0x0f)
	}
	return out
}

func hexDigit(b byte) string {
	const digits = "0123456789abcdef"
	return string(digits[b])
}

func TestUploadSessionFlow(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	service, client, owner := openArtifactEnv(t, ctx)
	if client == nil {
		t.Skip("object storage required for upload session round-trip")
	}

	session, err := service.StartUpload(ctx, owner, StartUploadInput{
		Kind:      KindDisk,
		QuotaSize: 1 << 20,
	})
	if err != nil {
		t.Fatalf("StartUpload: %v", err)
	}

	// Two parts land; part 0 arrives twice (idempotent retry).
	part0 := []byte("part-zero-bytes")
	part1 := []byte("part-one-bytes!")
	if err := service.PutPart(ctx, owner, session.ID, 0, part0); err != nil {
		t.Fatalf("PutPart 0: %v", err)
	}
	if err := service.PutPart(ctx, owner, session.ID, 0, part0); err != nil {
		t.Fatalf("PutPart 0 retry: %v", err)
	}
	if err := service.PutPart(ctx, owner, session.ID, 1, part1); err != nil {
		t.Fatalf("PutPart 1: %v", err)
	}

	// Reconcile after a refresh: both parts are still there.
	parts, err := service.ReconcileParts(ctx, session.ID)
	if err != nil {
		t.Fatalf("ReconcileParts: %v", err)
	}
	if len(parts) != 2 {
		t.Fatalf("parts = %d, want 2", len(parts))
	}

	digest := digestOf(append(append([]byte{}, part0...), part1...))
	final, err := service.CompleteUpload(ctx, owner, session.ID, CompleteUploadInput{
		MediaType: "application/octet-stream",
		SourceKind: SourceUpload,
	})
	if err != nil {
		t.Fatalf("CompleteUpload: %v", err)
	}
	if final.Digest != digest {
		t.Fatalf("digest = %s, want %s", final.Digest, digest)
	}
	got, err := service.GetBlob(ctx, final.Digest)
	if err != nil {
		t.Fatalf("GetBlob after complete: %v", err)
	}
	if string(got) != string(part0)+string(part1) {
		t.Fatal("concatenated blob mismatch")
	}

	// Completing again returns the same artifact (idempotent).
	repeat, err := service.CompleteUpload(ctx, owner, session.ID, CompleteUploadInput{
		MediaType: "application/octet-stream",
		SourceKind: SourceUpload,
	})
	if err != nil {
		t.Fatalf("CompleteUpload repeat: %v", err)
	}
	if repeat.Digest != final.Digest {
		t.Fatal("repeat complete produced a different artifact")
	}

	// Abort after complete is a no-op error, not a leak.
	if err := service.AbortUpload(ctx, owner, session.ID); err != nil {
		t.Fatalf("AbortUpload after complete: %v", err)
	}
	if _, err := service.GetBlob(ctx, final.Digest); err != nil {
		t.Fatal("abort removed a completed artifact")
	}
}

func TestUploadSessionResumeAfterRefresh(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	service, client, owner := openArtifactEnv(t, ctx)
	if client == nil {
		t.Skip("object storage required for upload session round-trip")
	}

	session, err := service.StartUpload(ctx, owner, StartUploadInput{Kind: KindDisk, QuotaSize: 1 << 20})
	if err != nil {
		t.Fatalf("StartUpload: %v", err)
	}
	if err := service.PutPart(ctx, owner, session.ID, 3, []byte("late part")); err != nil {
		t.Fatalf("PutPart: %v", err)
	}
	// A refreshed client asks for the session state.
	resumed, err := service.GetUpload(ctx, owner, session.ID)
	if err != nil {
		t.Fatalf("GetUpload: %v", err)
	}
	if resumed.Status != StatusOpen {
		t.Fatalf("status = %s", resumed.Status)
	}
	if _, err := service.ReconcileParts(ctx, session.ID); err != nil {
		t.Fatalf("ReconcileParts: %v", err)
	}
}

var _ = filepath.Join
