# SCRUM-37 backend dependency audit

**Status** `implemented`

## Problem Statement

Answer 3.2 of the [group document](https://docs.google.com/document/d/1fR5Dft2Mi4IBVCBlk1UNhuV0fO72YgRbQdSl4s_6qYc/edit?tab=t.0) asks CLMS to detect and remove faults before release with “dependency/security scanning”. The security requirements in Answer 16 rest on third-party packages: NestJS handles every parent request, Zod validates GPS reports and geofences, and `web-push` sends alerts. Nothing in Backend CI checks those packages against published advisories. A pull request can add or keep a package with a known high or critical vulnerability, and a new advisory for an unchanged lockfile goes unnoticed. Updates happen only when someone remembers to look.

## Solution

A dedicated GitHub Actions workflow audits the backend's production dependencies with `npm audit`. It fails when any advisory is high or critical. It runs on every pull request to `main`, on every push to `main`, once a week, and on demand. Dependabot opens weekly update pull requests for the backend npm packages and for the GitHub Actions the workflows use. The backend README gives the same audit command for local use and the rule for handling a finding. The acceptance checklist records the current audit result.

## User Stories

1. As a member of the CLMS team, I want CI to fail when a production dependency has a known high or critical vulnerability so that a vulnerable package cannot reach `main` unnoticed.
2. As a member of the CLMS team, I want moderate and low advisories reported without failing CI so that minor findings stay visible without blocking demo work.
3. As a member of the CLMS team, I want the audit to cover only the packages the running backend loads so that build and test tooling never blocks a merge.
4. As a member of the CLMS team, I want the audit to rerun every week on `main` so that an advisory published after a merge still turns CI red.
5. As a member of the CLMS team, I want to start the audit by hand from the Actions tab so that I can check `main` right after a security announcement.
6. As a reviewer, I want the audit to appear as its own check on a pull request so that I can tell a vulnerability failure from a test failure at a glance.
7. As a developer, I want to run the exact command CI runs from `backend/` so that I can reproduce a red audit before pushing.
8. As a developer, I want the audit to read only `package-lock.json` so that it gives the same answer whether or not `node_modules` is installed.
9. As a developer, I want the README to say what to do when the audit fails so that I upgrade or override the package instead of looking for a switch to silence the check.
10. As a member of the CLMS team, I want Dependabot to open weekly update pull requests for the backend npm packages so that patches arrive without anyone remembering to look.
11. As a member of the CLMS team, I want Dependabot to update the GitHub Actions our workflows use so that the CI tooling itself stays patched.
12. As a reviewer, I want minor and patch updates grouped into one pull request per ecosystem so that a two-day sprint is not flooded with update pull requests.
13. As a reviewer, I want each major update in its own pull request so that breaking changes get a focused review.
14. As a member of the CLMS team, I want Dependabot commits titled `chore(deps): …` or `chore(deps-dev): …` so that they follow the repository's Conventional Commits rule.
15. As a member of the CLMS team, I want Dependabot to leave the `frontend` submodule pin alone so that the team keeps choosing which CLMS-FE revision the backend is tested with.
16. As a reviewer of the Demo 1 traceability, I want a row for Answer 3.2 dependency scanning that names this ticket so that the requirement has a recorded verification.
17. As a reviewer, I want the current audit result, including the development-only findings outside the gate, recorded in the acceptance checklist so that the starting point is documented.
18. As the repository owner, I want to know which repository settings only I can enable so that Dependabot alerts and security updates can be turned on later.

## Implementation Decisions

### Audit command

- The audit is `npm audit --omit=dev --audit-level=high --package-lock-only`, run from `backend/`.
- `--omit=dev` limits the audit to production dependencies, the packages `npm run start:prod` and the watchdog load.
- `--audit-level=high` makes the command exit non-zero for high and critical advisories only. Moderate and low advisories still appear in the report.
- `--package-lock-only` makes the result depend on the lockfile alone, so CI needs no `npm ci` step and a local run ignores whatever `node_modules` holds.
- The advisory source is the GitHub Advisory Database through the npm registry's audit endpoint. No token, account, or extra package is involved.
- No `package.json` script is added. The command lives in the workflow and the README. This keeps this change out of `backend/package.json`, which parallel tickets edit.

### Workflow

- A new workflow, “Backend dependency audit”, separate from Backend CI. Its single job, “Audit production dependencies”, appears as its own check.
- Triggers: pull requests to `main`, pushes to `main`, a weekly schedule on Monday at 01:00 UTC (08:00 in Ho Chi Minh City), and `workflow_dispatch`.
- The job checks out the repository without persisting credentials, sets up the same Node.js version as Backend CI without an npm cache, and runs the audit command. It has read-only `contents` permission and a short timeout.
- A separate workflow keeps the weekly run from repeating the whole Backend CI suite and keeps this change out of the Backend CI file that parallel tickets edit.

### Findings policy

- The gate has no allowlist. A high or critical production finding is resolved by upgrading the affected package, or by forcing a fixed transitive version with npm `overrides`. Until then the audit stays red. The pull request or issue that tracks the fix records the reason it is not fixed yet.
- Findings in development dependencies are outside the gate. Dependabot proposes their updates like any other.
- At approval, the production audit reports no findings. The full audit reports seven findings in development tooling only: `minimatch` through `@nestjs/cli`, and `tmp`, `external-editor`, `inquirer`, and `undici` through `@nestjs/mau`. This change leaves the lockfile untouched. The acceptance checklist records the result.

### Dependabot

- Version updates for two ecosystems: `npm` in `backend/` and `github-actions` at the repository root.
- Both run weekly on Monday in the `Asia/Ho_Chi_Minh` time zone.
- Minor and patch updates are grouped into one pull request per ecosystem. Each major update gets its own pull request.
- Exception: `vitest` and every `@vitest/*` package form the `backend-vitest` group, which covers all update types, majors included. Each of these packages declares the others as peers at the exact same version, so an update to one alone fails `npm ci` with `ERESOLVE`. Dependabot puts a dependency in the first group that matches it, so `backend-vitest` comes before `backend-minor-and-patch`. The vitest 4 to 5 upgrade showed the problem, when Dependabot split it into two pull requests that each failed alone.
- Exception: `@types/node` follows the Node runtime major, which is 22, so Dependabot ignores its major updates. Its minor and patch updates still go through `backend-minor-and-patch`. Raise its major by hand, together with the `node-version` in `.github/workflows/backend-ci.yml` and `.github/workflows/backend-dependency-audit.yml`.
- Commit messages use the prefix `chore` with Dependabot's scope included, giving `chore(deps): …` for production packages and Actions and `chore(deps-dev): …` for development packages.
- The `gitsubmodule` ecosystem is not configured, so the `frontend` pin changes only by hand.
- Dependabot reads its configuration from the default branch, so update pull requests start only after this change is merged.

### Repository settings

Dependabot alerts and Dependabot security updates are repository settings that need admin access. The README asks the repository owner to enable them. They are not needed for the acceptance criteria.

### Traceability

The Demo 1 spec gains one Requirement Traceability row for Answer 3.2 dependency and security scanning, naming SCRUM-37 and linking to the acceptance results. It notes that the scanning supports SEC1 to SEC3 of Answer 16.

## Testing Decisions

The seam is the audit command itself: the one CI runs and the README documents. A good check observes only its exit status and report, never npm internals. No backend code changes, so there are no new Vitest suites. Prior art for recording command results: the [SCRUM-29 load results](../acceptance/clms-demo-1.md#scrum-29-gps-to-result-latency-under-load).

| Slice | Observable completion criteria |
| --- | --- |
| 1. Audit gate | Red: in a scratch project outside the repository whose lockfile resolves a production dependency with a known high advisory, the audit command exits non-zero. A moderate-only production finding exits zero. Green: the command exits zero from `backend/`, with and without `node_modules`. On this pull request, the “Audit production dependencies” check passes. |
| 2. Dependabot | The configuration lists exactly the two ecosystems, their directories, the weekly Monday schedule, the grouping, and the commit prefix. It parses as YAML. Update pull requests are observed only after merge. |

After both slices, run the backend lint, typecheck, unit tests, HTTP E2E tests, and build. Review against repository standards and this spec, fix findings, and rerun affected checks. Then update the backend README, add the Demo 1 traceability row and a SCRUM-37 section in the [acceptance checklist](../acceptance/clms-demo-1.md), and set this spec's status to `implemented`.

## Out of Scope

- Auditing the CLMS-FE frontend, which lives in its own repository.
- Failing CI on development dependency findings, and fixing the current development findings in this change.
- An allowlist or exception file for accepted production findings.
- Static analysis, secret scanning, container scanning, and licence checks.
- Making the audit a required status check, which needs branch protection and admin access.
- Enabling Dependabot alerts and security updates, which need the repository owner.

## Further Notes

- GitHub runs scheduled workflows only from the default branch, so the weekly audit starts after merge.
- In a public repository, GitHub disables a scheduled workflow after 60 days without repository activity. Re-enable it with **Enable workflow** on the Actions tab or `gh workflow enable`. A disabled workflow cannot be started by hand.
- `@nestjs/mau` supports the `deploy` script. `npm audit` suggests downgrading it to 0.0.6 as the fix for its findings. That is a breaking change for a development tool, so it is left to a Dependabot pull request or a later decision.
