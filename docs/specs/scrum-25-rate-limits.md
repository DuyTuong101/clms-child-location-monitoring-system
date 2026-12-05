# SCRUM-25 sign-in and request rate limits

**Status** `implemented`

## Problem Statement

CLMS accepts unlimited sign-in attempts, parent API requests, and webhook deliveries. An attacker can guess a parent's password without slowing down, which threatens SEC1. An abusive client can also flood the API or the GPS webhook and starve monitoring, which threatens SEC3 (Answer 16 and threats T1 and T3 in Answer 15 of the [group document](https://docs.google.com/document/d/1fR5Dft2Mi4IBVCBlk1UNhuV0fO72YgRbQdSl4s_6qYc/edit?tab=t.0)).

## Solution

Count failed sign-ins per account and per client. After too many failures in the window, answer `429` with a retry time until the window allows another attempt. Limit request rates per signed-in parent, per anonymous client, and per Arduino device on the webhook. Set every limit well above normal use: website polling and one report per second from a phone never reach it. Configure all limits through environment variables with documented defaults, so a load test can raise them without code changes.

## User Stories

1. As a parent, I want repeated wrong passwords for my account to be refused for a while so that an attacker cannot keep guessing my password.
2. As a parent, I want sign-in to work again once the window has passed so that my own typing mistakes do not lock me out permanently.
3. As a parent, I want a successful sign-in to clear my account's failure count so that earlier mistakes do not count against my next session.
4. As a parent, I want the refusal to look the same whether or not an email address is registered so that an attacker cannot use it to find my account.
5. As a parent, I want a refused sign-in to say when I can try again so that I know how long to wait.
6. As a parent, I want one client that tries many accounts to be slowed down so that spraying common passwords across parents fails.
7. As a parent, I want polling of my child's location and geofence in several tabs to stay within the limit so that monitoring keeps working.
8. As a parent, I want another parent's heavy use to leave my limit untouched so that their traffic cannot block my monitoring.
9. As a parent, I want floods of anonymous requests to be refused so that registration and sign-in spam cannot exhaust the service.
10. As a parent, I want my child's phone to report once per second without ever being throttled so that every position is evaluated.
11. As a parent, I want a device sending far more reports than normal to be refused so that one misbehaving or abused device cannot exhaust the service.
12. As a parent, I want requests with a wrong webhook token to leave my child's device limit untouched so that an attacker cannot block my child's reports by flooding the public webhook URL.
13. As an operator, I want to set each threshold and window with an environment variable so that I can tune limits without a code change.
14. As an operator, I want the backend to refuse to start with a malformed limit setting so that a typo cannot silently disable protection.
15. As the SCRUM-29 tester, I want a documented way to run many simulated devices and readers without hitting limits so that the latency measurement is not distorted.
16. As the SCRUM-32 developer, I want wrong second-factor codes to count toward the same sign-in failure limit so that MFA does not open a second guessing channel.

## Implementation Decisions

### Sign-in failure limit

- Count failed sign-ins in a sliding 15-minute window under two keys: the **account** (the normalized email from the login body, whether or not it is registered) and the **client** (the request's socket address). Defaults: 5 failures per account and 20 per client.
- A failure is a well-formed login body whose credentials do not verify. Malformed bodies (`400`) are not counted.
- Check both keys before verifying the password. If either has reached its threshold, answer `429` without verifying, even for correct credentials. The 5th failure still answers `401`, and the 6th attempt answers `429`.
- A `429` carries `Retry-After` with the whole seconds until the oldest counted failure for the blocking key leaves the window. When both keys block, use the larger value. The body is the generic `{"statusCode":429,"message":"Too Many Requests"}`, identical for registered and unregistered emails.
- Record each attempt as a failure for both keys before verifying, so concurrent attempts cannot all pass the check while a password hash is pending. A successful sign-in then clears the account's failures and removes only its own record from the client's failures.
- Build the counter as its own injectable component with a small interface: reserve an attempt for a key set, which answers `429` when either key is blocked, then mark the reservation as succeeded. SCRUM-32 reuses it for wrong TOTP and recovery codes.

### Request rate limits

- Use `@nestjs/throttler` with a sliding window and these trackers. Each request is counted under exactly one:

  | Traffic | Tracker | Default limit |
  | --- | --- | --- |
  | Parent API routes with a valid session | The authenticated parent's ID | 300 requests per 60 s |
  | Every other Nest route without a session, including register and login | The client's socket address | 60 requests per 60 s |
  | GPS webhook after the token check | The payload's `device_id`, or a shared unidentified bucket when it is missing or not a string | 600 requests per 60 s |

- Resolve the session before the throttler, so a signed-in parent is tracked by account. Requests to protected routes without a valid session keep their existing `401` and are not counted.
- On the webhook, the existing token middleware still answers `404` for a wrong token before parsing JSON, and those requests are never counted. Counted webhook requests include those later rejected with `400` or `403`. A `429` happens before payload validation.
- Every `429` carries `Retry-After` in whole seconds and the generic `429` body. Responses keep `Cache-Control: no-store` on parent API routes.
- The sign-in failure limit is applied in addition to the anonymous request limit on login.

### Client identity on localhost

The backend listens on `127.0.0.1` and does not trust `X-Forwarded-For`. The website reaches it through the Vite proxy, and the webhook reaches it through Cloudflare, `cloudflared`, and Caddy over loopback. In Demo 1, every anonymous client and every sign-in client therefore shares one loopback address. This makes the per-client keys one shared bucket. For example, 20 failed sign-ins across any accounts block all sign-ins for up to 15 minutes. Restarting the backend clears the counters. The per-account, per-parent, and per-device keys are unaffected. This is also why the webhook is keyed by device rather than by address.

### Configuration

Each setting is optional. When set, including to an empty value, it must be a positive integer written in decimal digits without a leading zero. Otherwise, startup fails with an error naming the variable but not its value.

| Variable | Default | Meaning |
| --- | --- | --- |
| `CLMS_RATE_LIMIT_LOGIN_ACCOUNT_FAILURES` | `5` | Failed sign-ins per account in the sign-in window |
| `CLMS_RATE_LIMIT_LOGIN_CLIENT_FAILURES` | `20` | Failed sign-ins per client in the sign-in window |
| `CLMS_RATE_LIMIT_LOGIN_WINDOW_SECONDS` | `900` | Sign-in failure window |
| `CLMS_RATE_LIMIT_PARENT_REQUESTS` | `300` | Requests per signed-in parent in the API window |
| `CLMS_RATE_LIMIT_ANONYMOUS_REQUESTS` | `60` | Requests per anonymous client in the API window |
| `CLMS_RATE_LIMIT_API_WINDOW_SECONDS` | `60` | Window for the two API request limits |
| `CLMS_RATE_LIMIT_WEBHOOK_DEVICE_REQUESTS` | `600` | Webhook requests per Arduino device in the webhook window |
| `CLMS_RATE_LIMIT_WEBHOOK_WINDOW_SECONDS` | `60` | Webhook request window |

There is no switch that turns the limits off.

### Load testing (SCRUM-29)

- One report per second per device stays at a tenth of the per-device webhook default, and each device has its own key. Give every simulated device its own `device_id` and the defaults never throttle the report stream, whatever the device count.
- If the load test reads results through the parent API, raise `CLMS_RATE_LIMIT_PARENT_REQUESTS` above the reads per minute of the busiest parent. To register many parents during setup, raise `CLMS_RATE_LIMIT_ANONYMOUS_REQUESTS` above the setup's requests per minute. Record the values used with the results.
- A run that receives any `429` counts those responses as errors.

### Storage

Keep counters in process memory behind a storage interface: the throttler's storage interface for request limits, and the counter's own interface for sign-in failures. Restarting the backend clears them. Demo 1 runs one backend instance, and no open ticket adds more. Answers 5 and 7 of the group document require state outside the instances for a replicated deployment, and Answer 15 leaves that infrastructure to the proposed production architecture. That deployment would swap in a shared store such as Redis behind the same interfaces.

## Testing Decisions

Observe red before green for each slice. A good test drives CLMS through HTTP the way the website and the phone do and asserts status codes, `Retry-After`, and bodies, never internal counters. Use the existing HTTP E2E seam: isolated SQLite files, `vi.stubEnv` to lower limits, and `vi.setSystemTime` to move through windows. The throttler and the failure counter both read `Date.now()`, so no new clock seam is needed. Prior art: the [parent access](../../backend/test/parent-access.e2e-spec.ts) and [GPS ingestion](../../backend/test/arduino-location.e2e-spec.ts) suites.

Existing suites keep their assertions. If one exceeds a default within its frozen clock, it raises that limit with `vi.stubEnv` in its own setup.

| Slice | Observable completion criteria |
| --- | --- |
| 1. Account failure limit | Five wrong passwords for one account answer `401`. The 6th attempt answers `429` with `Retry-After` and the generic body, including with the correct password. Twelve concurrent wrong passwords yield exactly five `401` responses. An unregistered email follows the same sequence with the same responses. Another account still signs in. |
| 2. Recovery and reset | One second before the oldest failure leaves the window, the account still answers `429`. At the boundary, the correct password signs in. After a success, five more failures are needed before the next `429`. Malformed login bodies answer `400` and do not count. |
| 3. Client failure limit | With a lowered client limit, failures spread across different emails make the next sign-in for any email answer `429`. Each failure costs a password hash, so the default of twenty would make the test slow. |
| 4. Parent request limit | With a lowered limit, a signed-in parent's request over the limit answers `429` with `Retry-After`. The other parent's requests still succeed. After the window, the first parent's requests succeed again. A request without a valid session answers `401`. |
| 5. Anonymous request limit | With a lowered limit, anonymous register and login requests over the limit answer `429`, while a signed-in parent's API requests still succeed. |
| 6. Webhook limits | With the defaults, one report per second for 120 simulated seconds never answers `429` and every position advances. With a lowered limit, a rejected `400` report counts, and the paired device's request over the limit answers `429`. Requests with a wrong token answer `404` and do not use up the device's limit. |
| 7. Configuration | Each variable set to `0`, a negative number, a decimal, or text makes startup fail with an error naming that variable and not echoing its value. |

After all slices are green, run the backend lint, typecheck, unit tests, HTTP E2E tests, and build. Review against repository standards and this specification, fix findings, and rerun affected checks. Then add `429` to the [parent API handoff](../api/demo-1-parent-api.md#browser-session-and-errors) and the [webhook contract](../integrations/arduino-gps-webhook.md#report-ordering-and-responses), point the [backend README](../../backend/README.md) at the configuration table above, record results in the [acceptance checklist](../acceptance/clms-demo-1.md), and update the login rate limiting open decision and the SEC1 and SEC3 traceability rows in the [Demo 1 spec](clms-demo-1.md#open-decisions-and-verification).

## Out of Scope

- Website changes. The sign-in form shows its generic error on `429`, and polling shows its existing refresh-failure state.
- Trusting proxy headers to tell clients apart behind loopback.
- A shared counter store for several backend instances.
- MFA itself (SCRUM-32), resource quotas beyond request rates, and DDoS protection in front of the backend.
- Durable alert delivery, the rest of SEC3 (SCRUM-24).

## Further Notes

- The thresholds resolve the "Login rate limiting (SEC1)" open decision in the Demo 1 spec.
- A follow-up website ticket can show a dedicated message with the retry time when sign-in answers `429`.
