# SCRUM-13 parent access on the Demo 1 website

**Status** `implemented`

## Problem Statement

The Demo 1 website uses simulated account and child data. Parents need to complete the account and child profile workflow in a browser with the same access controls as the parent API.

## Solution

Connect the account screens, children overview, and child profile editor to the existing backend. Run the website and API on a shared browser origin and let the browser manage the parent session cookie.

## User Stories

1. As a parent, I want to register and see my registered email so that I know which account to use.
2. As a parent, I want to sign in and see only my child profiles so that I can select a profile to update.
3. As a parent, I want to edit a child profile's display name and see the saved name after reload.
4. As a parent, I want validation and retry feedback so that I can correct failed input and keep an unsaved edit during a connection failure.
5. As a parent, I want protected pages to check my session after navigation or history restoration so that expired or signed-out sessions return to sign-in.

## Implementation Decisions

- Use the existing [parent API](../api/demo-1-parent-api.md#requests-and-responses) with relative requests through the localhost website origin. Keep the generic parent workspace heading and use the returned email on registration confirmation. Follow the [session ADR](../adr/0001-use-sqlite-backed-parent-sessions.md) for cookie ownership and revocation.
- Use `/dashboard` for the children overview and `/dashboard/children/:childId` for an individual child profile. Verify the session before rendering protected content. Revalidate after history restoration. Use the API's owner-scoped reads and updates and show the same unavailable state for any child profile the API returns as `404`.
- The demo team seeds profiles for two fictitious registered parents as described in the [parent API handoff](../api/demo-1-parent-api.md#prepare-demo-profiles). Keep the integrated routes focused on the account and child profile workflow.

## Testing Decisions

Observe red before green at the browser boundary with real backend HTTP requests and isolated SQLite. Use the frontend test suite for session transitions and request behavior. Run both repositories' CI checks. Record the exact revisions and browser results in the [Demo 1 acceptance checklist](../acceptance/clms-demo-1.md#scrum-13-parent-website-access).

## Out of Scope

Pairing and location, geofence editing and monitoring, and alerts are tracked in [SCRUM-14](https://clms-ase.atlassian.net/browse/SCRUM-14), [SCRUM-15](https://clms-ase.atlassian.net/browse/SCRUM-15), and [SCRUM-16](https://clms-ase.atlassian.net/browse/SCRUM-16). Account display name and MFA remain separate scope decisions.

[SCRUM-13](https://clms-ase.atlassian.net/browse/SCRUM-13) tracks acceptance.
