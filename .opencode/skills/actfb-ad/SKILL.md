---
name: actfb-ad
description: Set up and operate aCTFb Attack & Defense — personal Git repositories, digest-pinned checker images on runner machines, vulnerability/selector definitions, EXPLOIT and PATCH scoring, regrade flow. Use when the user wants to configure A+D modules, create checkers, define vulnerabilities, or debug A+D runs.
---

# aCTFb Attack & Defense (personal A+D)

Full guide: `docs/instances.md` § Checkers and
`docs/examples/ad-personal-package/README.md` (complete verified example with
checker image, vulnerable service, exploit, regression test).

## Model

- One private bare Git repository per (module, user), served at
  `/git/r/{repoId}.git` with a one-time token (`actfb-...`).
- Push never scores. The participant presses **Test attack** (EXPLOIT) or
  **Test defense** (PATCH) — the run is pinned to the exact commit shown.
- Instructor declares **vulnerabilities** (hidden): key, title, exploit
  points, patch points, and two selectors — repo-relative script paths.
- The checker runs on a **runner machine** (compute integration) with
  network none, read-only rootfs, CapDrop ALL, uid 65534; sanitized checkouts
  are delivered through per-attempt volumes, never host bind mounts.

## Checker contract (non-negotiable)

- Args: `--run-kind EXPLOIT|PATCH --source /source --exploit /exploit` plus
  `--selector key=exploitSel|patchSel` per vulnerability.
- **Always exit 0**; outcomes ride exactly one line:
  `ACTFB_VERDICT:{"vulnerabilities":[{"key":...,"status":"PASSED","securityFixed":bool,"regressionPassed":bool}]}`.
  Nonzero exit = infrastructure failure (CHECKER_FAILED), never a learner failure.
- EXPLOIT award: exploit script succeeds → exploit points.
- PATCH award: exploit fails (fixed) AND regression test passes → patch points.
  Both required, no partial credit.

## Setup order

1. Checker image: build, push to a registry reachable from the runner, get
   the manifest digest. Reference implementation:
   `docs/examples/ad-personal-package/checker/`.
2. Compute integration for the runner (Integrations → DOCKER, baseUrl
   `https://runner:2376`, settings: registryAllowlist, allowImagePull,
   dedicatedNode + dedicatedNodeVerified=true; mTLS clientCert/clientKey in
   sealed credentials). Worker allowlist must contain the same digest ref.
3. Module A+D config (admin): runnerImage = digest ref,
   runnerIntegrationUuid = the integration; seed starter files into
   `pentest_configs.submission_policy.personal.starter_files` (path→content map).
4. Create the vulnerability: key/title/points +
   exploitTestSelector/patchTestSelector (hidden from participants).

## Student flow

Issue token → `git clone http://student:<token>@host/git/r/<repoId>.git` →
write exploit under `exploits/` → push → Test attack → award EXPLOIT →
fix the flaw + add `tests/` regression script → push → Test defense →
award PATCH. Panel shows Score = found + patched totals.

## Debugging

- `ad.personal.run.infra` audit rows carry sanitized infra diagnostics.
- `ad_run_logs` holds the checker's sanitized output (selectors are redacted).
- Common failures: checker nonzero exit (contract violation), files not
  readable by uid 65534, wrong selector paths (empty `key=|` selectors),
  reset-email/signup-email subject collision when extracting tokens in tests
  (filter by subject).
