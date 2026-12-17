# Personal A+D reference package (command-injection greeter)

A complete, verified-in-CI example of the personal A+D flow: a vulnerable
service, the instructor-declared vulnerability (hidden test selectors), a
learner exploit, a fixed service with a regression test, and a reference
checker image that speaks the platform checker contract.

All of this was executed end-to-end on a live stack (main @ 5920832):
assignment → one-time token → clone → exploit push → "Test attack" →
EXPLOIT award; fix push → "Test defense" → PATCH award.

## Contents

| Path | Role |
| --- | --- |
| `checker/checker.sh` + `checker/Dockerfile` | Reference checker image (see contract below) |
| `service/greeter` | VulnBox starter: intentionally vulnerable (unquoted expansion → command injection) |
| `service/greeter.fixed` | The fixed variant a learner converges toward |
| `exploits/vuln1.sh` | Learner-side attack test: proves the flaw triggers |
| `tests/vuln1_regression.sh` | Defense test: exploit must fail AND service still works |

## Checker image contract (enforced by the platform)

- Invoked with `--run-kind EXPLOIT|PATCH --source <dir> --exploit <dir>`
  plus one `--selector <key>=<exploitSel>|<patchSel>` per declared
  vulnerability. Selectors are instructor data and never shown to
  participants; logs are redacted server-side.
- `source` and `exploit` are read-only sanitized checkouts of the learner's
  pinned commit (one private repo per (module, user)).
- The container MUST exit 0 and print exactly one line:

  ```
  ACTFB_VERDICT:{"vulnerabilities":[{"key":"<key>","status":"PASSED","securityFixed":<bool>,"regressionPassed":<bool>}]}
  ```

  A nonzero exit is an infrastructure failure, not a learner failure:
  outcomes ride the verdict JSON alone.
- EXPLOIT semantics: the exploit test succeeds → `securityFixed:true` awards
  the vulnerability's exploit points.
- PATCH semantics: award requires `securityFixed:true && regressionPassed:true`
  (flaw fixed AND the service still passes regression).

## Operational notes learned during verification

- The checker mounts the checkout as an unprivileged user (65534); committed
  files keep their archive read/execute semantics (0644/0755), directories
  stay traversable.
- The regression test should invoke the service the way it is committed
  (`sh service/greeter ...` if the exec bit is not guaranteed, or commit the
  service with mode 755).
- Build and pin by digest, then allowlist it in the module A+D config:

  ```bash
  docker build -t actfb-ad-checker:1 checker/
  docker run -d -p 127.0.0.1:5555:5000 registry:2
  docker tag actfb-ad-checker:1 127.0.0.1:5555/actfb-ad-checker:1 && docker push 127.0.0.1:5555/actfb-ad-checker:1
  # fetch the manifest digest (sha256:...) and set it as the module's
  # runnerImage AND in ACTFB_AD_RUNNER_IMAGES (worker allowlist)
  ```

- Starter files for personal repositories are the module's
  `pentest_configs.submission_policy.personal.starter_files` map
  (`{path: content}`); the first authorized assignment open provisions the
  private bare repo with a `starter` commit.
