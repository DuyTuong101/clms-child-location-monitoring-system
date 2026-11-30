# Demo 1 pairing architecture

The parent website and the NestJS API share one localhost origin. The demo operator runs the issuance CLI on the backend machine against the same SQLite file as the API.

```mermaid
flowchart LR
    Website["Parent website on localhost"] -->|"Cookie and pairing request"| Session["NestJS parent session"]
    Session -->|"Authenticated parent ID"| Ownership["Pairing service checks child ownership"]
    Ownership -->|"Read or commit pairing"| SQLite[("Local SQLite")]
    Operator["Demo operator"] -->|"Prepared device and target profile"| CLI["Issuance CLI"]
    CLI -->|"Register device and issue code"| SQLite
    CLI -->|"Give issued code to the parent"| Website
    Phone["Arduino IoT Remote"] --> Cloud["Arduino Cloud"]
    Cloud -. "GPS webhook in SCRUM-9" .-> Ingress["NestJS webhook receiver"]
    Ingress -. "Check approved device and Thing" .-> SQLite
```

On a pairing read or write, NestJS resolves the cookie to an authenticated parent before invoking the handler. The pairing service scopes the child lookup to that parent. A write then checks the code and commits the association through the [pairing transaction](demo-1-erd.md#pairing-transaction).

Use the [Development tab](https://docs.google.com/document/d/1fR5Dft2Mi4IBVCBlk1UNhuV0fO72YgRbQdSl4s_6qYc/edit?tab=t.4knu37tf9bpt) to prepare the phone and the [parent API handoff](../api/demo-1-parent-api.md#prepare-and-pair-the-phone) to issue and verify the pairing.

The dashed path shows future ingress. Use the [SCRUM-6 webhook contract](../integrations/arduino-gps-webhook.md) to match identifiers, validate the receiver token, and check location freshness when building SCRUM-9.
