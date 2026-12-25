# Glossary

The terms CLMS uses in its code, API, and documentation.

## Children and devices

| Term | Meaning |
| --- | --- |
| Child profile | The record a parent owns for one child. |
| Arduino device | The child's phone, as Arduino Cloud identifies it. |
| Arduino Thing | The Arduino Cloud configuration that holds the device's sensor variables. |
| Pairing code | A single-use code issued for one Arduino device and one child profile. |
| Pairing | The approved link between an Arduino device and a child profile. Each has at most one at a time. |
| Unpairing | The parent's removal of a pairing. CLMS then holds no position for the child until a newly paired device reports one. |
| Operator | The person who runs CLMS and issues pairing codes. |

## Location and monitoring

| Term | Meaning |
| --- | --- |
| Geofence | The area where the child is allowed to be. The website calls it the allowed area. |
| Circular geofence | A geofence defined by a center and a radius in meters. |
| Four-point geofence | A geofence bounded by four points joined in the order the parent chose. The API calls it `POLYGON`. |
| Monitoring | The parent's setting that decides whether CLMS checks the child's position against the geofence. |
| Geofence result | What CLMS knows while monitoring is on: `INSIDE`, `OUTSIDE`, or `UNKNOWN`. |
| Geofence checker | One of two independent ways of deciding whether a position lies in a geofence. |
| Cloud update time | The time at which Arduino Cloud received the position. CLMS measures age from it. |
| Fresh position | An accepted position that is at most five seconds old. |
| GPS jump | A report that would need the child to move faster than 50 m/s. CLMS does not accept it. |

## Alerts and warnings

| Term | Meaning |
| --- | --- |
| Outside episode | The period from a confirmed exit until the child is confirmed inside again or monitoring is turned off. |
| Out-of-area alert | The record of the child and position that opened an outside episode. |
| Monitoring interruption | A period in which monitoring is on but CLMS has no fresh position. |
| Monitoring interruption warning | The record that opens a monitoring interruption. It never says that the child is inside. Other documents call it the GPS-loss warning. |
| Push subscription | One browser's permission to show a parent's notifications while the website is closed. |
| Alert notification | The record that an out-of-area alert must be sent to the parent. |
| Notification delivery | The sending of one alert or warning to one browser. It is pending, sent, failed, or expired. |
| Fallback email | The single email CLMS sends for an alert or warning when no browser notification was sent. |
| Delivery status | What the parent sees about the notification and the email of an open alert or warning. |

## Security and operation

| Term | Meaning |
| --- | --- |
| Two-step verification | A parent's optional setting that asks for a second factor after the password. |
| Second factor | An authenticator code or a recovery code. |
| Recovery code | A single-use code that replaces one authenticator code. |
| Audit record | The operator-only record of a parent's attempt to change a child's settings, or of a refused read. |
| Watchdog | The second backend process, which detects missing GPS reports. |
| GPS-to-result latency | The time from sending a GPS report until its result is stored and readable. |
| Alert-to-push latency | The time from sending the GPS report that opens an alert until the push service receives the notification. |
