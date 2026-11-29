# Jira

Use the Atlassian connector for Jira project `SCRUM` at `clms-ase.atlassian.net`. [SCRUM board](https://clms-ase.atlassian.net/jira/software/projects/SCRUM/boards/1)

Pass `clms-ase.atlassian.net` as the site for Jira operations. If the connector reports that the site lacks authorization, ask the user to grant access to that site.

## Issue operations

- Publish implementation tickets as Jira issues in `SCRUM`. Check the project's available issue types and required fields before creating an issue.
- When a ticket comes from a repo spec, reference the spec's path under `docs/specs/` in the ticket description.
- Read a ticket by its Jira key, such as `SCRUM-123`, and fetch comments when they are relevant.
- Scope JQL to `project = SCRUM`. To find unassigned, unfinished work, add `AND assignee is EMPTY AND statusCategory != Done`.
- Use [the triage mapping](triage-labels.md) when editing an issue's labels.
- To resolve an issue, record the outcome and inspect the issue's available transitions. Use the transition that matches the intended outcome and set the resolution when the transition supports it.

## Issue relationships

- Link a child to its parent issue using Jira's Parent field when the project hierarchy allows it. Otherwise, list the child keys in the parent description and add `Part of SCRUM-123` to the child description, using the actual parent key.
- Discover the site's issue link types. Link dependencies so the dependent ticket is shown as blocked by the prerequisite. If issue linking is unavailable, list the prerequisite keys under `Blocked by` in the dependent ticket's description.
- Check the status category of each prerequisite. A ticket is unblocked when every prerequisite is in the Done category.

## Triage scope

**PRs as a request surface: no.**

## Wayfinding operations

- Store the map in one Jira issue with the `wayfinder-map` label. Keep Notes, Decisions-so-far, and Fog in its description.
- Link child tickets to the map and apply `wayfinder-research`, `wayfinder-prototype`, `wayfinder-grilling`, or `wayfinder-task`.
- Find children with `project = SCRUM AND parent = SCRUM-123`, substituting the map's key, or read the map's child list. In map order, pick the first unfinished ticket with no assignee and no open blocker.
- Claim the ticket by assigning it to the developer driving the map. Resolve it through the Jira workflow and add a summary and link to the map's Decisions-so-far.
