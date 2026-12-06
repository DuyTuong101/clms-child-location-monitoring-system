# CLMS

CLMS lets parents monitor their children's locations and geofences.

## Language

**Child profile**

The record a parent owns for one child.

**Arduino device**

The prepared phone as identified by Arduino Cloud.

**Arduino Thing**

The Arduino Cloud configuration that holds the **Arduino device**'s sensor variables.

**Pairing code**

A single-use code issued for an **Arduino device** and its intended **child profile**.

**Pairing**

The current approved association between an **Arduino device** and a **child profile**. Each has at most one at a time.

**Unpairing**

The owning parent's removal of a **pairing**. Afterward CLMS holds no position for the **child profile** until a newly paired device reports one.

**Device replacement**

An **unpairing** followed by a **pairing** of a different **Arduino device** to the same **child profile**.

**Geofence**

The permitted area configured for a **child profile**. Parents see it as the allowed area.

**Circular geofence**

A **geofence** defined by a center and a radius in meters.

**Four-point geofence**

A **geofence** bounded by four points joined in the order the parent chose.

**Monitoring**

The parent's setting that decides whether CLMS checks the **child profile**'s position against its **geofence**.

**Geofence result**

What CLMS currently knows while **monitoring** is on: `INSIDE`, `OUTSIDE`, or `UNKNOWN` when no usable position is available or the **geofence checkers** cannot confirm a classification.

**Geofence checker**

One independently designed way of deciding whether a position lies within a **geofence**. CLMS has two, and publishes `INSIDE` or `OUTSIDE` only when both answer in time and agree.

**GPS-to-result latency**

The time from a GPS report being sent to CLMS until CLMS confirms that the report's **geofence result** is stored and readable.

**Alert-to-push latency**

The time from a GPS report that opens an **out-of-area alert** being sent to CLMS until the push service receives that alert's **notification delivery**.

**GPS jump**

A GPS report placing the child farther from the last accepted position than any plausible movement allows in the elapsed time. CLMS does not accept it as the child's position.

**Checker disagreement**

The two **geofence checkers** give different answers for the same position and **geofence**.

**Outside episode**

A period of monitoring associated with one confirmed outside condition.

**Out-of-area alert**

The record identifying the **child profile** and reported position that opened an **outside episode**.

**Audit record**

The operator-only record of one signed-in parent's attempt to change a **geofence**, a **pairing**, or **monitoring**, or of a rejected attempt to read a **child profile** or its **pairing**, location, or **geofence**, naming the parent, the targeted **child profile**, the action, the time, and the outcome. It is kept for a limited retention period.

**Push subscription**

One browser's permission for CLMS to show a parent's notifications while the website is closed. A parent can have one per browser.

**Alert notification**

The record that an **out-of-area alert** must be pushed to the parent who owns the **child profile**. Each **out-of-area alert** has exactly one.

**Monitoring interruption**

A period while **monitoring** is on in which CLMS has no usable position for the **child profile**: none was ever received, or the latest is too old. It ends when a fresh position arrives or **monitoring** is turned off.

**Monitoring interruption warning**

The record that opened a **monitoring interruption**, naming the **child profile** and the time of the last position. Each **monitoring interruption** has exactly one. It is distinct from an **out-of-area alert** and never states that the child is inside the **geofence**.

**Notification delivery**

The sending of one **alert notification** or **monitoring interruption warning** to one **push subscription**, and whether it is still pending, was sent, failed for good, or expired.

**Expired delivery**

A **notification delivery** that CLMS stopped retrying because its **out-of-area alert** closed, its **monitoring interruption** ended, or the retry window ended before the push service accepted it.

**Delivery timeout**

The time CLMS allows for at least one **notification delivery** of an **alert notification** or **monitoring interruption warning** to be sent before it falls back to email.

**Fallback email**

The single email CLMS sends to the parent's account address when no **notification delivery** of an **alert notification** or **monitoring interruption warning** was sent: none remains pending, the parent has no **push subscription**, or the **delivery timeout** passed.

**Delivery status**

What the parent sees about one open **out-of-area alert** or **monitoring interruption warning**: whether its push is waiting, sent, or failed, and whether its **fallback email** is waiting, sent, or failed.

**Two-step verification**

A parent's optional setting that requires an **authenticator code** or a **recovery code** after the password at every sign-in.

**Authenticator code**

The six-digit code that the parent's authenticator app shows and that changes every 30 seconds.

**Second factor**

The **authenticator code** or **recovery code** that a parent gives after the password when **two-step verification** is on.

**Recovery code**

A single-use code, shown to the parent once when **two-step verification** is turned on, that replaces one **authenticator code**.
