# SCRUM-40 Demo 1 safety argument and production scope

**Status** `ready-for-agent`

Blocked by SCRUM-35, SCRUM-36, and SCRUM-38. Write the document only after all three are merged into `main`.

## Problem Statement

A reviewer of CLMS cannot trace the hazards and requirements in Answers 1–16 of the [group document](https://docs.google.com/document/d/1fR5Dft2Mi4IBVCBlk1UNhuV0fO72YgRbQdSl4s_6qYc/edit?tab=t.0) to the behavior that addresses them and the evidence that verifies it. The [Demo 1 requirement traceability](clms-demo-1.md#requirement-traceability) covers only the eight requirement rows from Answers 6, 11, and 16, and its statuses are free-form prose that mixes evidence, scope, and gaps. The measures in Answers 3, 4, 5, 7, 14, and 15 appear nowhere. Answer 12 names six pieces of evidence, E1 to E6, and no document says which Demo 1 results stand in for them. What Demo 1 leaves to a production architecture is scattered across individual specs, such as the [SCRUM-31 availability scope](scrum-31-service-health.md#availability-and-sr2e-scope), without one list or the reason for each item.

## Solution

One document, the **Demo 1 safety argument**, holds three parts:

1. The argument itself. It follows Answers 8, 11, and 12: hazards H1 and H2 lead to SR1 and SR2, which are claims C1 and C2, each supported by evidence E1 to E6. Each evidence item points to the Demo 1 results that stand in for it.
2. A coverage table. Every Answer from 1 to 16 appears with a status and evidence links, or a reason it does not apply.
3. The production scope. Each item Demo 1 leaves to a production architecture appears with its source Answer and the reason.

The document is the single place that records requirement status. The traceability table in the Demo 1 spec is replaced by a pointer to it. While writing, the author inspects the code paths that publish `INSIDE` or detect lost GPS, as E3 and E6 require, and records the result.

## User Stories

1. As a reviewer, I want one document that traces every Answer from 1 to 16 to CLMS behavior and evidence so that I can assess Demo 1 without reading every spec.
2. As a reviewer, I want hazards H1 and H2 linked to SR1 and SR2 and to claims C1 and C2 so that I can follow the safety argument in the order the group document builds it.
3. As a reviewer, I want each of E1 to E6 matched to the Demo 1 results that stand in for it so that I can see what was actually verified.
4. As a reviewer, I want each evidence item to state what it lacks against its Answer 12 acceptance criteria so that partial evidence is not presented as complete.
5. As a reviewer, I want each clause of SR1 and SR2 to carry its own status so that a clause that is met is not hidden behind one that is not.
6. As a reviewer, I want SEC1, SEC2, SEC3, AV-1, AV-2, REL-1, REL-2, and the performance requirement to carry their own statuses so that every requirement is judged on its own evidence.
7. As a reviewer, I want every status to be `Met`, `Partly met`, `Left to production`, or `Not applicable` so that statuses can be compared at a glance.
8. As a reviewer, I want every `Partly met` status to name the missing part and where it goes, either a production scope item or a ticket, so that no gap is left without an owner.
9. As a reviewer, I want every `Not applicable` status to state a reason, such as SR2(e) not applying because GPS arrives by webhook, so that I do not look for behavior that cannot exist.
10. As a reviewer, I want each `Met` status to link to recorded acceptance results so that the claim can be checked.
11. As a reviewer, I want analysis-only Answers, such as definitions, diagrams, risk tables, and fault trees, to appear with the reason they carry no status and where the argument uses them so that every Answer is accounted for.
12. As a reviewer, I want each measure in Answers 3, 4, 5, 7, 14.5, and 15.2 judged individually and linked to the requirement it supports so that the dependability and security measures are traced too.
13. As a reviewer, I want the assumptions in Answer 1.5 traced to the specs that resolved them so that I can see which open points were settled and how.
14. As a reviewer, I want SCRUM-35 email fallback, SCRUM-36 backup and restore, and SCRUM-38 audit retention results cited so that SR1(c), recovery, and SEC1 reflect the latest evidence.
15. As a reviewer, I want the document to name the `main` revision it was written against so that I know which results it reflects.
16. As a reviewer, I want work that is not merged at that revision marked as pending with its ticket so that in-flight work is visible without being counted.
17. As a reviewer, I want the production scope to list replicated deployment and availability measurement, service metrics and alarms, encryption at rest, a stable public ingress, an off-host watchdog, large-scale DDoS protection, TLS for the parent website, and a second location source with accuracy metadata so that I know what a production CLMS still needs.
18. As a reviewer, I want each production scope item to cite its source Answer, state why Demo 1 leaves it out, and state what Demo 1 does instead so that the gap is a decision rather than an omission.
19. As a reviewer, I want the code inspection of every path that publishes `INSIDE` or detects lost GPS recorded with its revision and findings so that E3 and E6 have the review they require.
20. As a member of the CLMS team, I want requirement status kept in one place so that updating a result is a one-place edit.
21. As a member of the CLMS team, I want the Demo 1 spec to point to the safety argument where the traceability table was so that existing links to that section still lead somewhere useful.
22. As a member of the CLMS team, I want a ticket that changes evidence to update its rows in the safety argument so that the document stays current after SCRUM-40.
23. As a member of the CLMS team, I want inspection findings raised as new Jira tickets rather than fixed in SCRUM-40 so that a documentation change does not carry untested code changes.
24. As a member of the CLMS team, I want to be asked before any new ticket is created so that the backlog only gains work the team agrees to.
25. As a member of the CLMS team, I want the SCRUM-40 review recorded in the acceptance checklist so that the document has evidence like every other ticket.
26. As a course assessor, I want the argument to state its limits, such as plausible GPS errors and a parent who does not act on a warning, so that the argument does not overclaim safety.

## Implementation Decisions

### Location and structure

- The document lives at `docs/safety/demo-1-safety-argument.md`, in a new `docs/safety/` folder. One file holds the argument, the coverage table, and the production scope, as the ticket asks for one document.
- The opening section names the `main` revision and the CLMS-FE revision it was written against, defines the four statuses, and states the update rule: a ticket that changes evidence updates its rows in this document.
- Sections, in order: status vocabulary and revision, requirement status, safety argument, coverage of Answers 1–16, production scope, code inspection.

### Status vocabulary

| Status | Meaning |
| --- | --- |
| `Met` | Verified under Demo 1 conditions, with results recorded in the [acceptance checklist](../acceptance/clms-demo-1.md). |
| `Partly met` | Some of it is verified. The row names the missing part and where it goes: a production scope item or a Jira ticket. |
| `Left to production` | Deliberately outside the prototype. The row links to the production scope item that gives the reason. |
| `Not applicable` | Does not apply to Demo 1 or is analysis rather than a measure. The row states the reason. |

### Requirement status: the single source

- One table holds one row per requirement clause: SR1(a)–(d), SR2(a)–(e), SEC1, SEC2, SEC3, AV-1, AV-2, REL-1, REL-2, and the less-than-one-second performance requirement from Answer 1.3.2. The T_FRESH and T_WARN parameters from Answer 11.1 are cited in the SR1 and SR2 rows rather than given their own status.
- Each row has the requirement, the tickets, the evidence links, and one status. Evidence links point to acceptance checklist sections and spec sections, never restating their results.
- Every other part of the document, including the claims and the coverage table, refers to these rows instead of repeating a status.
- Seed the rows from the current [Demo 1 requirement traceability](clms-demo-1.md#requirement-traceability). Then update them with the SCRUM-35, SCRUM-36, and SCRUM-38 results and anything else merged by the recorded revision.

### Safety argument

- Follow the chain in Answers 8, 11, and 12: H1 and H2, then SR1 and SR2, then claims C1 and C2, then evidence E1 to E6.
- For each evidence item, name the Demo 1 results that stand in for it, state which of its Answer 12 acceptance criteria they meet, and name what is missing. Examples: E1 maps to the SCRUM-12 and SCRUM-23 results. E2 maps to the SCRUM-23, SCRUM-24, and SCRUM-35 results. E5 maps to the SCRUM-10, SCRUM-11, SCRUM-27, and SCRUM-28 results. E3 and E6 map to the code inspection in this ticket.
- Each claim ends with a conclusion that refers to its clause rows and states the operating assumptions and limits, as the scope paragraph of Answer 11 and the argument of E6 do. Examples include plausible but wrong GPS, incorrect physical pairing, and a parent who does not act on a warning.

### Coverage of Answers 1–16

| Answer | Granularity |
| --- | --- |
| 1 | One row each for 1.3.1, 1.3.2, 1.3.3, and the 1.4 proposals. One row per 1.5 assumption, naming the spec that settled it. |
| 2 | One row: architecture analysis. Note the Demo 1 deviations, such as SQLite with no cache or broker. |
| 3 | One row per measure, 1 to 6. |
| 4 | One row per failure in 4.1, 4.2, and 4.3, naming its handling or production scope item. |
| 5 | 5.1 is a definition. One row per issue in 5.2 and 5.3. |
| 6 | Refers to the AV-1, AV-2, REL-1, and REL-2 rows. |
| 7 | One row per item, 1 to 5. |
| 8, 9, 10 | One row each: analysis used by the safety argument. |
| 11 | Refers to the SR1 and SR2 clause rows. |
| 12 | Refers to the safety argument section. |
| 13 | 13.1 is a definition. 13.2, 13.3, and 13.4 refer to the SEC rows. |
| 14 | 14.1 to 14.4 in one analysis row. One row per control, C1 to C3. |
| 15 | 15.1 in one analysis row. One row per threat, T1 to T3. 15.3 refers to the production scope. |
| 16 | Refers to the SEC1, SEC2, and SEC3 rows. |

Measure rows carry their own status, because a measure is not a requirement clause. Each measure row also names the requirement row it supports. Rows that only refer to requirement rows carry no status of their own.

### Production scope

Each item cites its source Answer, states why Demo 1 leaves it out, states what Demo 1 does instead, and is linked from every status row that depends on it. No Jira tickets are created for these items.

| Item | Source | Demo 1 instead |
| --- | --- | --- |
| Replicated deployment and monthly availability measurement | 5.2, 7.1, 15.3, AV-1, AV-2 | One instance on a laptop. Point-in-time health check from SCRUM-31. Backup and restore from SCRUM-36. |
| Service metrics, alarms, and incident procedures | 3.5 | The health route and operator commands. |
| Encryption at rest for the whole database | 3.4 | Only authenticator keys are encrypted, from SCRUM-32. |
| Stable public ingress | 13.4, 15.2 T3 | A Cloudflare Quick Tunnel that exposes only the webhook path. |
| Off-host independent watchdog | 5.3, 7.3 | A separate process on the same machine sharing SQLite, per [ADR-0003](../adr/0003-run-the-gps-watchdog-as-a-separate-process.md). |
| Large-scale DDoS protection and an API gateway | 14.5 C3, 15.2 T3 | Application rate limits from SCRUM-25, tested under load in SCRUM-39. |
| TLS for the parent website | 3.4, SEC2 | The website runs on `localhost`, and only the webhook travels over HTTPS. |
| A second location source and accuracy metadata | 5.3, SR2(c) | Implausible-jump rejection from SCRUM-30. Arduino IoT Remote reports no accuracy. |

### Code inspection for E3 and E6

- Inspect the backend at the recorded revision, along with the CLMS-FE revision for local expiry on the parent page. The scope:
  - every path that writes or publishes an `INSIDE` geofence result, including monitoring activation, report ingestion, the checker cross-check, restart, and reads of a stored result;
  - freshness and expiry, which must be measured from the source time so that a replayed or out-of-order report cannot refresh it;
  - watchdog creation of monitoring interruption warnings and its heartbeat;
  - persistence of alert notifications and monitoring interruption warnings before dispatch;
  - device silence, which must leave the parent's monitoring setting unchanged;
  - the local expiry of current-position status on an open parent page.
- For each path, record what was checked, the invariant it upholds from E3 or E6, and the result. The reviewer approval that E3 asks for is the team's review of the pull request.
- Raise each finding with the user. On their approval, open a new Jira ticket in `SCRUM` for it and cite the ticket in the affected status row. SCRUM-40 makes no code changes.

### Changes to existing documents

- In the [Demo 1 spec](clms-demo-1.md), keep the `Requirement Traceability` heading so existing links still resolve. Replace its table with one sentence that points to the safety argument and states the update rule.
- Leave the Open Decisions table in the Demo 1 spec, because it records decisions rather than status. Remove any status wording from it that the safety argument now owns.
- Bring the Out of Scope list in the Demo 1 spec into line with the production scope. For example, alert-channel failover is in scope once SCRUM-35 is merged.
- Add the SCRUM-40 section to the acceptance checklist.

### Domain language

No new glossary terms. The safety argument uses the existing terms, such as **geofence result**, **monitoring interruption warning**, and **notification delivery**. No ADR is needed, because moving the traceability table is easy to reverse.

## Testing Decisions

SCRUM-40 changes only documentation, so the seam is the review recorded in a new `SCRUM-40 safety argument review` section of the [acceptance checklist](../acceptance/clms-demo-1.md). The section has no CI step. A good check observes the published documents, not the author's notes.

| Check | Observable completion criteria |
| --- | --- |
| Revisions | The section names the `main` and CLMS-FE revisions that the document and the inspection used. |
| Answer coverage | Every Answer from 1 to 16 and every subsection named in the coverage granularity table has a row. |
| Status vocabulary | Every status is one of the four values. Every `Partly met` row names its missing part and destination, and every `Not applicable` row gives a reason. |
| Single source | The Demo 1 spec contains no requirement status. Each requirement clause has exactly one status row in the safety argument. |
| Links | A one-off local command confirms that every repository link in the safety argument and the edited Demo 1 spec resolves to an existing file and heading anchor. The command is not committed. |
| Cited results | SCRUM-35, SCRUM-36, and SCRUM-38 results are linked from the rows they affect. |
| Inspection | Each inspected path has a result, and each finding names its new ticket or the user's decision not to raise one. |

Prior art: the documentation-only [SCRUM-31 scope decisions](scrum-31-service-health.md#availability-and-sr2e-scope) and the [SCRUM-23 acceptance section](../acceptance/clms-demo-1.md#scrum-23-gps-loss-warnings).

## Out of Scope

- Code changes, including fixes for inspection findings.
- Jira tickets for production scope items.
- An automated documentation or link check in CI.
- Rewriting the group document or changing its Answers.
- Verifying the evidence again. The document cites recorded results and does not rerun tests.
- Transitioning SCRUM-40 or any other ticket without the user's approval.

## Further Notes

- Write the document only after SCRUM-35, SCRUM-36, and SCRUM-38 are merged into `main`. Then rebase on `origin/main` and use that revision. SCRUM-34, SCRUM-37, and SCRUM-39 may still be in progress. Their rows show the status at the recorded revision and name the pending ticket.
- Answer 12's E6 is itself "a documented safety argument". This document plus the code inspection is the Demo 1 response to E6.
- Sprint 2 ends on 2026-12-07 at 07:01 UTC. If the blockers merge late, SCRUM-40 rolls over rather than being written against unmerged work.
