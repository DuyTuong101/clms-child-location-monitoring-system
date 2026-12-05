# SCRUM-18 hide developer details from the parent website

**Status** `implemented`

## Problem Statement

The parent website still shows the team's development scaffolding. Page headings carry screen codes such as `S04`, the footer names the course and assignment, and the pairing card lists the Arduino device ID and Thing ID. Labels and messages speak of the server, localhost, the demo team, GPS updates, and geofences. A parent cannot act on any of this, and it makes the product look unfinished. Nothing stops later UI tickets from adding such details back.

## Solution

The parent website shows only what a parent needs. Screen codes, the course name, Arduino identifiers, and placeholder scaffolding disappear. Labels and messages use plain parent language, and the parent website calls the **geofence** the allowed area. Behaviour stays the same. A unit test and a browser smoke stage fail when excluded details return, and the frontend agent instructions state the rule.

## User Stories

1. As a parent, I want page headings without screen codes so that the website reads like a finished product.
2. As a parent, I want no course or assignment name in the footer so that the website is about my children, not a class project.
3. As a parent, I want the pairing card to confirm that a device is paired and when, so that I know pairing worked.
4. As a parent, I want the pairing card free of device and Thing identifiers so that I am not shown codes I cannot use.
5. As a parent, I want pairing instructions that tell me what to enter, so that I do not wonder who the demo team is.
6. As a parent with no child profiles, I want a plain message saying my account has none yet, so that I understand the empty page.
7. As a parent, I want the permitted area called the allowed area everywhere, so that one plain name covers the editor, the map, the status, and the alert.
8. As a parent, I want the location status to read “Inside allowed area”, “Outside allowed area”, or “Unknown”, so that the status uses the same name as the editor.
9. As a parent, I want the out-of-area banner to say my child is outside the allowed area and where they were when the alert started, so that I can act on it.
10. As a parent, I want error messages that tell me what to do next without naming servers or localhost, so that I can recover on my own.
11. As a parent who cannot reach CLMS, I want a message telling me to check my connection, so that I know the problem may be on my side.
12. As a parent whose allowed area is rejected, I want to be told how to fix the shape in plain terms, so that I can save it on the next try.
13. As a parent, I want the unknown-position note to say CLMS cannot confirm where my child is, so that I never read it as my child being inside.
14. As a parent, I want no text that says my child is safe, so that the website never claims more than it knows.
15. As a parent who opens a wrong link, I want a plain “Page not found” page with a way back, so that I am not told a page is under development.
16. As a screen reader user, I want map overlays and controls named with the same plain words, so that what I hear matches what others see.
17. As a member of the CLMS team, I want a browser smoke stage that fails when excluded details appear on sign-in, registration, the dashboard, or a paired child profile, so that later UI tickets cannot reintroduce them unnoticed.
18. As a member of the CLMS team, I want a unit test that scans the frontend source for excluded details, so that rare messages the smoke stage never triggers are covered in CI.
19. As an agent working on the frontend, I want the agent instructions to name the excluded details and the checks that guard them, so that I keep the UI parent-facing.
20. As a member of the CLMS team, I want unrouted prototype screens and mock data removed, so that nobody copies their screen codes and demo text into live pages.

## Implementation Decisions

- **Parent-facing rule.** The parent website shows only parent-facing information. Excluded details: screen codes (`S` followed by two digits), the course name or code and assignment wording, the word Arduino, device and Thing IDs, `localhost`, the server, and demo or demo-team wording. On rendered pages the word geofence is excluded too; the parent website says allowed area. Code, the API, and the glossary keep **geofence**.
- **One excluded-details list.** A test-side module holds the excluded patterns. The unit scan and the smoke stage import it; the frontend agent instructions name the categories and point to it.
- **Page chrome.** The page header drops its screen-code eyebrow and its code input. The app footer goes. The not-found page becomes a plain heading “Page not found” above a card with “Back to overview”, without the `404` eyebrow or the “Page under development” pill.
- **Unrouted code removed.** Delete the two-step verification screen, the alerts, devices, geofences, and tracking placeholders, the placeholder component, the mock dashboard card and its view model, the mock dataset, and the mock-only domain types. Keep the location and monitoring status types. The auth building blocks still used by sign-in and registration move to a module named for the form, without demo controls. The README drops the screen-code layout and the mock data section and lists the routed pages.
- **Pairing card.** After pairing, the card lists “Status: Paired” and “Paired at” with the pairing time. Device and Thing IDs stay in the API response and are not rendered.
- **Wording.** Behaviour, state, and polling stay as they are. Text changes:

  | Where | New text |
  | --- | --- |
  | Location status badge | “Inside allowed area”, “Outside allowed area”, “Unknown”; monitoring badges unchanged |
  | Banner | “{name} is outside the allowed area”, “Location when the alert started: {lat}, {lon}” |
  | Unknown note | “CLMS cannot confirm where your child is right now.” |
  | Editor | “Create allowed area”, “Edit allowed area”, “No allowed area saved.”, “Saving replaces the saved allowed area. Positions on the boundary count as inside.”, “Four-point area”, “Save allowed area”, “Allowed area saved.” |
  | Monitoring blocked | “Save an allowed area before turning monitoring on.” |
  | Rejected shape | “This allowed area cannot be saved. Use a radius greater than 0 meters, or four different points whose edges do not cross or touch. Points at the North or South Pole and edges that span half the globe are not allowed.” |
  | Map | Overlays “Saved allowed area” and “Draft allowed area”; map name and instructions say allowed area; “Fit location and allowed area” |
  | Loading and refresh | “Loading allowed area…”, “The allowed area could not be loaded. Retrying…” |
  | Profile description | “Manage this profile, pair your child's device, see their location, and set up the allowed area and monitoring.” |
  | No pairing | “No device paired. Enter the single-use pairing code for the phone your child carries.” |
  | Invalid code format | “Enter the 12-character pairing code.” |
  | Not paired, map | “Pair a device to see your child's location.” |
  | Empty dashboard | “Your account has no child profiles yet.” |
  | Sign-in without kept session | “You signed in, but this browser did not keep you signed in. Allow cookies for this site and try again.” |
  | `400` | “Check the details you entered.” |
  | `403` | “This change was not allowed. Reload the page and try again.” |
  | Other status | “Something went wrong. Please try again.” |
  | No response | “Cannot connect to CLMS. Check your internet connection and try again.” |

- **Agent instructions.** Add an English `AGENTS.md` to CLMS-FE stating that the UI shows only parent-facing information, naming the excluded details and the allowed-area wording, and requiring the SCRUM-18 smoke stage with the other smoke suites. The README points agents to it.

## Testing Decisions

Observe red before green for each slice. A good test asserts what the parent sees and what the source contains, not how components are built.

- **Unit seam.** The frontend `node:test` suite reads every TypeScript source file and the HTML entry page, ignores import lines, and fails on any excluded pattern except geofence, which identifiers and API paths legitimately use. Prior art: the existing Demo 1 unit suite, which CI runs.
- **Browser seam.** Add a SCRUM-18 smoke script on the shared harness. It visits sign-in, registration, the empty dashboard, the dashboard with a profile, and a paired child profile with a fresh report, a saved circle, monitoring on, and an outside banner. On each page it collects the visible text, the document title, and every `aria-label`, `title`, and `alt` value, and fails on any excluded pattern, including geofence and the test's own device and Thing IDs. It also checks that the pairing card shows “Paired”. Prior art: the SCRUM-14 and SCRUM-16 smoke scripts.
- **Existing suites.** The SCRUM-13 to SCRUM-17 smoke scripts change only selectors and expected strings that this spec renames; every behavioural assertion stays. The SCRUM-14 assertions that the device and Thing IDs appear invert to assert their absence.

### Slices

| Slice | Observable completion criteria |
| --- | --- |
| 1. Guards | The unit scan and the SCRUM-18 smoke script exist and fail on the current website for screen codes, course wording, IDs, demo wording, server and localhost wording, and geofence. |
| 2. Chrome and unrouted code | No page header shows a screen code, no footer names the course, the not-found page is plain, and the unrouted screens and mock data are gone. Lint and build pass. |
| 3. Pairing card | A paired profile shows “Status: Paired” and the pairing time, and neither ID appears anywhere on the page. |
| 4. Wording | Every row of the wording table is in place. The unit scan and the SCRUM-18 smoke script pass, and the SCRUM-13 to SCRUM-17 scripts pass with renamed strings only. |
| 5. Instructions | CLMS-FE `AGENTS.md` and the README state the rule and list the SCRUM-18 smoke script with the other suites. |

After all slices are green, run the frontend lint, unit tests, build, and all smoke scripts, plus the backend lint, typecheck, unit tests, HTTP E2E tests, and build. Review against repository standards and this specification, fix findings, and rerun affected checks.

## Out of Scope

- Visual redesign, tokens, and layout, which belong to SCRUM-19.
- Backend, API, and database changes; the pairing response keeps both IDs.
- Renaming geofence in code, the API, the glossary, or backend documentation.
- New features or changed behaviour on any page.

## Further Notes

Deliver in order: this spec, a CLMS-FE pull request, then a CLMS pull request that pins the merged frontend revision. SCRUM-19 starts from the merged frontend. Frontend work landed in [CLMS-FE PR #15](https://github.com/giabao182/CLMS-FE/pull/15), merged at `ee2d7d3`, and CLMS pins that revision. The [SCRUM-18 issue](https://clms-ase.atlassian.net/browse/SCRUM-18) tracks acceptance.
