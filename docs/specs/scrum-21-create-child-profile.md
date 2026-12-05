# SCRUM-21 create a child profile from the dashboard

**Status** `implemented`

## Problem Statement

A parent who registers on the CLMS website sees an empty dashboard and cannot do anything about it. **Child profiles** exist only when the team runs the demo seed command, which creates exactly one profile for each of two named parents. A real parent has no way to add their own child, so they cannot pair a device, set an allowed area, or monitor anyone.

## Solution

The dashboard gets an **Add child** action. It opens a page where the parent enters a display name and creates the profile. The parent then lands on the new child profile, ready for pairing, and the dashboard lists the child. The backend creates the profile for the signed-in parent only, with the same name rules as renaming. Every existing owner check applies to the new profile, so no other parent can see or change it. The demo seed command keeps working for tests and the Demo 1 rehearsal.

## User Stories

1. As a newly registered parent, I want to add my child from the dashboard so that I can start using CLMS without asking the team.
2. As a parent with an empty dashboard, I want the empty-state card to offer Add child so that the next step is obvious.
3. As a parent who already has children, I want Add child in the page header so that I can add another child at any time.
4. As a parent, I want to enter only a display name so that adding a child is quick.
5. As a parent, I want the same name rules as renaming (1–100 characters after trimming spaces) so that the rules never surprise me.
6. As a parent who submits a blank or too-long name, I want a clear message beside the field so that I can fix it without losing what I typed.
7. As a parent, I want to land on the new child profile after creating it so that I can pair the device straight away.
8. As a parent, I want the new profile to show that no device is paired yet so that I know pairing is the next step.
9. As a parent, I want the new child listed on the dashboard when I go back so that I can open the profile later.
10. As a parent, I want my children listed alphabetically so that I can find a child quickly.
11. As a parent with two children who share a nickname, I want both profiles to be allowed so that CLMS does not block me.
12. As a parent who changes their mind, I want a Cancel action that returns to the dashboard without creating anything.
13. As a parent who double-clicks Create, I want only one profile created so that I do not get duplicates.
14. As a parent whose connection drops while creating, I want an error message and my typed name kept so that I can try again.
15. As a parent whose session has ended, I want to be sent to sign in rather than shown a broken form.
16. As a parent, I want only my own account to see or change the profile I create so that my child's data stays private.
17. As a second parent who opens another parent's new profile link, I want the usual unavailable message so that nothing about that child is disclosed.
18. As a keyboard or screen reader user, I want the Add child page to have a labelled field, a visible focus, and an announced error so that I can create a profile without a mouse.
19. As a phone user, I want the Add child page to fit a 390 px screen so that I can add a child on my phone.
20. As a member of the demo team, I want the seed command to keep working so that the existing tests and the Demo 1 rehearsal do not change.
21. As an operator issuing a pairing code, I want to read a website-created child's ID from its profile URL so that I can issue the code without new tools.
22. As a member of the CLMS team, I want HTTP E2E tests for creation, validation, and owner isolation so that the owner rules stay enforced.
23. As a member of the CLMS team, I want a browser smoke stage for adding a child so that later UI tickets keep the flow working.

## Implementation Decisions

### Backend

- **Route.** `POST /children` with body `{"displayName":"<name>"}` creates a **child profile** owned by the signed-in parent and returns `201` with `{"id":"<child-id>","displayName":"<trimmed name>"}`. The ID is a random UUID. No migration: the existing child profile table already has the owner column.
- **Name rules.** The body uses the rename schema itself, so there is one rule: a strict object with only `displayName`, trimmed, 1–100 characters. Any other body is `400` with the generic error body, and nothing is created.
- **Protection.** The route is protected by default, so a request without a valid session is `401`. The existing CSRF Origin check returns `403` for cross-origin writes. The SCRUM-25 `parent` request limit applies automatically. No change to these mechanisms.
- **Owner isolation.** The new profile is an ordinary row in the child profile table, so every existing owner-scoped read and write returns `404` to any other parent, the same as an unknown ID.
- **List order.** `GET /children` sorts by display name, case-insensitively for ASCII letters (SQLite `NOCASE`), then by ID. The two seeded profiles keep their order A, B.
- **Duplicates and quotas.** Duplicate display names are allowed for one parent. There is no per-parent profile cap beyond the request limit.
- **Audit.** Creating a profile writes no audit record. SEC1 audits changes to geofences, pairings, and monitoring only, and the audit action list stays unchanged.
- **Seed.** The demo seed command and its fixed IDs stay as they are.

### Frontend (CLMS-FE)

- **API client.** `createChild(displayName)` posts to `/children` and returns the created profile.
- **Session list.** The session controller gains an operation that adds a created profile to the authenticated list at once and then reloads the list from the server, so the dashboard shows the child in server order. A failed reload keeps the added profile.
- **Route.** `/dashboard/add-child`, inside the signed-in layout, titled “Add child”. It sits outside `/dashboard/children/`, so only child profile links start with that prefix, which the existing smoke suites rely on.
- **Dashboard.** The page header shows **Add child** (a primary `ButtonLink`) next to **Refresh profiles**. The empty-state card adds the same link. Text stays parent-facing.
- **Add child page.** A `PageHeader` titled “Add child” with the description “Enter your child's name. You can pair their device on the next page.” and a “Back to overview” link. One card holds a form with the `Input` “Display name” and buttons **Create profile** (primary) and **Cancel** (secondary link to `/dashboard`).
  - The website trims the name and checks 1–100 characters before sending. A blank or too-long name, or a `400`, shows “Enter a display name with 1–100 characters.” on the field, matching the rename form.
  - While the request runs, the button reads “Creating…”, the field is read-only, and a second submit is ignored.
  - Other failures show `errorText` in a danger `Notice` and keep the typed name. A `401` follows the existing session-expired flow.
  - On success the website adds the profile to the session and replaces the history entry with the new child profile, so Back returns to the dashboard.
- **Design system.** Use the SCRUM-19 components and tokens only. No new tokens are expected.

### Documentation

- `docs/api/demo-1-parent-api.md` adds the `POST /children` row and the shared name rule. “Prepare demo profiles” notes that parents can also add children on the website, and “Prepare and pair the phone” says the child ID is the last segment of the profile URL.
- The Demo 1 spec SEC1 traceability row lists SCRUM-21 and its owner-isolation tests.
- The acceptance checklist gets a SCRUM-21 section with the observed results.

## Testing Decisions

Observe red before green for each slice. A good test checks what the HTTP API returns or what the parent sees in the browser, not how the module is built.

- **HTTP seam.** A new `children.e2e-spec.ts` in the backend covers creation, validation, list order, and owner isolation through Supertest against the real app and an isolated SQLite file. After every rejected request it reads `GET /children` back to prove nothing was created. Prior art: `parent-access.e2e-spec.ts` for sign-in helpers and cross-parent checks.
- **Unit seam (frontend).** The `node:test` suite checks that `createChild` posts only `displayName` to `/children`, and that the session controller shows a created profile immediately and then the server's list. Prior art: the existing API client and session controller tests.
- **Browser seam.** A new `tests/smoke-scrum-21.mjs` on the shared harness, with stages `add`, `isolation`, and `layout`. It also runs the parent-facing scan from `tests/parent-facing.mjs` on the Add child page. Prior art: `smoke-scrum-13.mjs` (account and profile stages) and `smoke-scrum-19.mjs` (390 px checks).
- **Existing suites.** All backend unit and E2E tests and the SCRUM-13 to SCRUM-19 smoke suites pass unchanged.

### Slices

| Slice | Observable completion criteria |
| --- | --- |
| 1. Create | `POST /children` by a signed-in parent returns `201` with a new ID and the trimmed name. `GET /children/<id>` and `GET /children` return it. |
| 2. Reject without creating | No session gives `401`. Blank, whitespace-only, 101-character, non-string, missing, or extra-key bodies give `400`. A foreign Origin gives `403`. The list is unchanged after each. |
| 3. Owner isolation | Parent B's list omits parent A's new profile, and parent B gets `404` on its read, rename, pairing, location, and geofence routes. Parent A can still read it. |
| 4. Order and duplicates | Profiles list by case-insensitive name, then ID. Two profiles with the same name both exist. Seeded profiles keep their IDs and order. |
| 5. Frontend client and session | Unit tests for `createChild` and the session add-then-reload pass. |
| 6. Add child flow | The `add` stage: from the empty dashboard, Add child opens the page; a blank name shows the field error; a valid name lands on the new profile with its name and the unpaired device card; Back reaches the dashboard, which lists the child; the header action adds a second child, listed in name order. |
| 7. Isolation in the browser | The `isolation` stage: parent B does not see parent A's child and gets “This child profile is unavailable for your account.” on its URL. |
| 8. Layout | The `layout` stage: the Add child page has no horizontal overflow at 390 px, the field and buttons have visible focus, and the parent-facing scan passes. |
| 9. Docs | The API handoff, Demo 1 SEC1 row, and acceptance checklist are updated, and this spec reads `implemented`. |

After all slices are green, run the backend lint, typecheck, unit tests, HTTP E2E tests, and build, plus the frontend lint, unit tests, build, and every smoke suite. Review against repository standards and this specification, fix findings, and rerun the affected checks.

## Out of Scope

- Deleting a child profile, or changing its owner.
- Sharing one child between several parents.
- Further child details such as a photo or birth date.
- A per-parent cap on profiles.
- Audit records for creating profiles.
- Parent self-pairing, which belongs to SCRUM-33. Pairing still needs an operator-issued code.
- Changing the SCRUM-16 rehearsal steps, which keep using the seed command.

## Further Notes

Deliver in order: this spec, a CLMS-FE pull request, then a CLMS pull request with the backend route, docs, and a pin of the merged frontend revision. Frontend work landed in [CLMS-FE PR #18](https://github.com/giabao182/CLMS-FE/pull/18), merged at `daa5749`, and CLMS pins that revision. SCRUM-20 and SCRUM-22 change CLMS-FE at the same time, so this frontend branch rebases on the latest CLMS-FE `main` before merge, and the CLMS pull request pins the latest merged `main`. The [SCRUM-21 issue](https://clms-ase.atlassian.net/browse/SCRUM-21) tracks acceptance.
