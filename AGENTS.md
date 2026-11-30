## Commit messages

Use [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/) in the form `type(scope): short English summary`. The scope is optional. Start the summary with an imperative verb. For Jira work, append the issue key in parentheses, as in `docs(integrations): define Arduino GPS webhook contract (SCRUM-6)`.

## Code comments

Keep source files, tests, scripts, and configuration written as code free of comments. This includes inline and block comments, JSDoc, TODOs, and lint or type-check suppression directives. Record design rationale in the relevant Markdown documentation.

## Agent skills

### Issue tracker

Read `docs/agents/issue-tracker.md` when working with Jira issues, implementation tickets, or wayfinding maps for project `SCRUM`.

### Specs

For `to-spec`, publish the spec as a Markdown file at `docs/specs/<feature-slug>.md`. Record the spec's status in the file. Saving the file completes the publishing step.

### Documentation language

Write repository documentation in English.

### Triage labels

Read `docs/agents/triage-labels.md` when mapping triage roles to Jira labels.

### Domain docs

Read `docs/agents/domain.md` when exploring the domain or applying architecture decisions. This repo uses a single-context layout.
