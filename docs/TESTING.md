# Test and demonstration notes

[Project overview](../README.md) · [Visual demo](DEMO.md) · [Data model](ARCHITECTURE.md)

## Verified run

The following checks passed locally on Linux x64 with Node.js 24.24.0, MongoDB 7.0.24, Playwright 1.57.0 and Chromium 143. The suite contains 33 server tests and 3 browser workflows. The [Code0 review](CODE0_REVIEW.md) explains the regression cases added after review.

| Check | Result | What the check established |
| --- | --- | --- |
| Clean install and React build | Passed | The lockfile installs from a fresh checkout. Vite builds the production frontend. |
| [API](../tests/api.test.js) | 16/16 | Configuration errors, content types, key conflicts, sequence order and concurrent delivery |
| [Integration](../tests/upgrade.test.js) | 9/9 | Signature validation, circuit behavior, migrations, mode boundaries and comparison |
| [Recovery](../tests/final.test.js) | 8/8 | Playground isolation, timing, masking, escalation and quarantine |
| [Browser workflows](../tests/browser.e2e.js) | 3/3 | Desktop and mobile layouts, replay, incident closure and persistent theme choice |

These are local results. GitHub delivery fixtures were signed locally. Tests used HTTP receivers on loopback and an email test double. Real GitHub repository delivery, external SMTP, Windows startup and hosted deployment were outside this run.

## Reproduce the checks

```sh
npm ci
npm run check
npx playwright install chromium
npm run test:ui
```

On a Linux machine missing browser libraries, see the [CI setup](../.github/workflows/verify.yml). To use a compatible local Chromium executable, set CHROMIUM_PATH before running the UI suite.

## Regression checks

| Failure mode | Protection | Evidence |
| --- | --- | --- |
| Two handlers can both see an unused sender ID before either writes. | MongoDB arbitrates original inserts with a partial unique index. | Five concurrent requests produce one accepted original and four linked duplicates. |
| A bulk action could bypass a disabled replay button. | The worker checks queue state in the atomic replay update. | Quarantine and archive tests cover manual, scheduled and batch attempts. |
| Masking the stored payload could change what a receiver processes. | Inspector and comparison endpoints mask copies of live records. | A local receiver verifies the same original JSON on both deliveries. |
| A later event could replace a request under investigation. | View flow pins the selected receipt. | The third browser workflow verifies the pinned state and follows the receipt through replay. |

## Review follow-up

Four new API tests check invalid forwarding configuration, non-JSON ingress, unrelated MongoDB unique-index conflicts and sequence 2 arriving before sequence 1. The third Playwright workflow also holds a POST open to check the progress label, then checks that a repeated ID results in two receipts and just one attempt.

## Automated tests

The tests start real temporary MongoDB processes, loopback HTTP servers and Socket.IO clients. Browser tests use the production React build on a temporary port. No remote receiver or payment account is used.

| Area | Expected result |
| --- | --- |
| Access controls | Missing and wrong secrets fail. Foreign dashboard origins are rejected. Session logout invalidates the cookie. |
| Concurrent duplicates | Five parallel requests yield one queued original and four linked duplicate records. Four competing delivery claims create one attempt. |
| Scope | The same ID at two different endpoints creates two originals. Reusing an endpoint slug is rejected. |
| Ordering | A lower sequence and a different event at the same sequence are skipped. Replaying a superseded original also skips delivery. |
| Retry | One transient 503 schedules an automatic retry that returns 200. |
| Replay | A failed event keeps its payload, sender ID and 503 response when a replay succeeds. Double queueing returns 409. |
| Forwarding | The mock receiver gets the original JSON, a stable replay key and no sender secret. The simulator bypasses the mock even when that destination is selected. |
| Dashboard | Search treats special characters literally. Summary counts match stored records. Events trigger a Socket.IO refresh. |
| Browser | Create an endpoint, reveal its secret, replay a failed delivery, filter duplicate receipts and follow the original link. At phone width, test ordering, automatic recovery and navigation. |

## Manual checks

1. Open two browser tabs on the dashboard. Send a test in the first tab and check that the second updates without refreshing.
2. Pause a sandbox endpoint. Verify it disappears from the simulator choices and rejects incoming requests. Enable it again.
3. Send an event and restart the local server. Verify the record is still searchable.
4. Confirm the date filter changes both totals and recent records. The sidebar failure count always covers all time.
5. Click a chart legend entry to hide that series. Focus the chart and use the horizontal arrow keys to read bucket counts.

## Version 2 checks

The upgrade suite checks the published GitHub HMAC example, tampered bodies, repository scope, duplicate delivery IDs, secret rotation, Live and Demo isolation, circuit cooldowns and probes, alert suppression, custom retries, batch eligibility, JSON comparison and migration from the old unique index. The second browser workflow configures a GitHub endpoint, accepts a signed loopback delivery, downloads a health report, compares payloads, marks notifications read, replays a batch and verifies the live data stayed separate.

## Version 3 checks

The final suite exercises Playground validation, masked templates, duplicate traces, exact forwarding and replay of live JSON, incident escalation and closure, quarantine, scheduling, retry exhaustion, anomaly thresholds and refusal of external destinations by the local probe. The scheduling test checks that an early worker cannot claim the delivery, then advances its due time in the isolated test database.

The third browser workflow submits invalid JSON, loads a failure example, verifies the masked cURL preview, saves a template and submits an HTTP 422 test. It pins the trace, checks quarantine, releases the receipt, confirms replay and resolves the incident. It checks the audit entry, theme persistence and layout at 390 pixels.

For a manual Live smoke test, start the app and run `npm run live:local` from a second terminal. Expect a 202 receipt and a separate 200 Sandbox response. Check the Live event log for local.probe. Run `npm run demo` to compare with one original and four duplicates in Demo mode.
