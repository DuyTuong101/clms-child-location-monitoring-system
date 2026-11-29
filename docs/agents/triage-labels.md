# Triage labels

Store triage roles in the Jira Labels field for project `SCRUM`.

| Skill role | Jira label | Meaning |
| --- | --- | --- |
| `needs-triage` | `needs-triage` | Waiting for maintainer evaluation |
| `needs-info` | `needs-info` | Waiting for information from the reporter |
| `ready-for-agent` | `ready-for-agent` | Fully specified and ready for agent implementation |
| `ready-for-human` | `ready-for-human` | Requires human implementation |
| `wontfix` | `wontfix` | Closed without planned work |

When changing triage state, replace the previous triage label with the selected label and preserve unrelated labels. Filter triage queues with JQL, for example `project = SCRUM AND labels = "needs-triage"`.

Resolve a `wontfix` issue through the project's Jira workflow when an appropriate transition is available.
