# Let the owning parent unpair a child's device

**Status** accepted. Supersedes the permanent pairing in [ADR 0002](0002-bind-pairings-to-arduino-identity.md); its device and Thing binding still holds.

SR2(b) in Answer 11 of the group document requires that reassigning a device needs authorized parent confirmation and invalidates the previous device's cached position. ADR 0002 made each pairing permanent, so a lost or broken phone could never be replaced. CLMS now allows each **child profile** and each **Arduino device** at most one *current* **pairing**, and the parent who owns the profile can remove it on the website. Removing a pairing discards the profile's stored position and its seen GPS event IDs in the same transaction, so nothing reported by the previous device can be shown or classified for the child again. Replacement reuses the existing flow: the parent unpairs the old device, then redeems a code the operator issues for the new one. A device keeps the Thing recorded at its registration, and the operator can pair it again later with a new code.

## Considered Options

- **Keep permanent pairings and let only the operator reassign devices.** Rejected: SR2(b) asks for the parent's confirmation, and the operator would need direct database access.
- **A single replace action that swaps devices in one request.** Rejected: CLMS issues codes only through the operator command, so the parent still needs a code for the new device. Unpair followed by redemption adds no new trust boundary.
- **Keep removed pairings as history rows.** Rejected for Demo 1: no route reads pairing history, and audit records already name who removed a pairing and when.
