# Bind pairings to Arduino device and Thing identity

**Status** partly superseded by [ADR 0004](0004-let-parents-unpair-a-childs-device.md): a pairing can now be removed. The device and Thing binding still holds.

Demo 1 gives each prepared Arduino device and child profile at most one pairing. CLMS stores the device's reported Thing at registration and refuses to change it during code issuance. This gives GPS ingestion a single authorized child for a matched device and Thing without introducing source selection or changing which device can report for an existing profile.
