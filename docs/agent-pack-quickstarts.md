# Agent pack operator and instructor quickstarts

Complements `deploy/README.md`. All three journeys use harmless fixtures from
the implementation pack (`examples/pack/`) and require no real student data,
production credentials or live third-party targets.

## 1. Minimal container task (single Docker worker)

Prerequisites: operator bundle running with `runtime` profile, one Docker
integration registered and allowlisted, S3-compatible storage reachable.

1. **Library** → *New project* → slug `welcome`, kind `Task`.
2. **Import archive** with `examples/pack/task/` packaged as TAR or ZIP. The
   review shows root `Task`, learner files `attachments/guide.txt` only, staff
   files (solution, hints, environment) and build files.
3. **Save changes** → **Commit draft** (note e.g. `initial import`).
4. Add an environment: import `examples/pack/container-source/` as component
   sources, pick the Dockerfile, then build the image (BuildKit worker).
5. Validate, start an author trial, then **Publish** the tested commit — the
   release lock records the tree digest, built image digest and compiler
   version.
6. Bind the release to a board task (INSTANCE answer mode). Participants see
   the modal-first task runtime with Start/Reset/Stop and their own flag.

## 2. Mixed cluster lab (Kubernetes + KubeVirt)

Prerequisites: the site operator installed KubeVirt, CDI, a default
StorageClass and the selected CNI (see `deploy/README.md`); two integrations
(`kubernetes`, `kubevirt`) registered against the same cluster; a placement
profile `lab-cluster` in `config.yaml` mapping CONTAINER/VM to them with one
fabric identity.

1. Verify readiness in **Integrations**: *Check compatibility* (versions,
   CRDs, RBAC, storage classes, namespace capacity), then *Run disposable
   smoke test* (creates and deletes nothing outside its own namespace).
2. Author an environment with two named networks (e.g. `front 10.10.1.0/24`,
   `data 10.10.2.0/24`), one CONTAINER node with two attachments and one VM
   node with two attachments — the mixed-kind template is accepted because
   every node attaches to declared networks.
3. Import a VM disk (QCOW2 or via the CDI http source). The artifact records
   digest, physical/virtual sizes and provider materialization.
4. Publish, bind to a Pentest or Task module with the `lab-cluster` profile.
5. Live acceptance: run `scripts/acceptance/cluster-fabric.sh` on the target
   cluster. It proves Pod service + finite Job (A11), CDI import + VM boot
   (A12) and Pod↔VM connectivity, clone independence and teardown (A13).
   The same script names every failing gate and exits nonzero.

## 3. Manual personal-repository course (A+D)

Prerequisites: `attack_defense.enabled` with `git_repo_root` on a persistent
volume, the AD worker profile enabled, and a runner image allowlist.

1. Create an ATTACK_DEFENSE module. New individual modules default to
   `PERSONAL_SINGLE` with a MANUAL trigger.
2. Author the course project: import `examples/pack/ad/`, publish it, and
   select the release as the module assignment.
3. Each enrolled participant gets one private repository at first authorized
   open. Above the fold they see repo id, branch, last push, last tested SHA
   and **Run tests**; copy clone command is token-free, tokens are issued
   once and revocable.
4. The learner clones, edits, pushes (zero builds and zero checks are
   scheduled), then presses **Run tests**. The run is bound to the exact
   commit they saw; a stale click returns a conflict with the new head.
5. Instructors publish corrected suites and queue regrades: dry-run shows
   per-subject deltas before Apply; Apply is exactly-once and reversible
   with an audited compensating revision.

## Operational notes

- Feature flags: `projects.enabled` + `projects.repo_root` (authoring),
  `attack_defense.git_repo_root` (personal Git). All default to disabled;
  validation only requires their storage when enabled. Disabled features
  never advertise routes.
- Workers: author builds run in the `instance-worker` trust domain via
  BuildKit; A+D checks keep the existing checker isolation (no network, no
  host socket, read-only checkouts).
- Rollback: stop admissions, finish or reconcile jobs, keep referenced
  artifacts, rebind affected boards to an allowed previous release version.
  Migration 024's down refuses while fabric-scoped leases exist; never
  downgrade a populated schema destructively.
