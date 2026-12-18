# Test and demonstration notes

## Automated tests

Run npm run check, then npx playwright install chromium and npm run test:ui. The tests start real temporary MongoDB processes, loopback HTTP servers and Socket.IO clients. Browser tests use the production React build on a temporary port. No remote receiver or payment account is used.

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

## Interview questions

**How does HookProof prevent duplicates?** MongoDB accepts one original per mode, endpoint and sender ID using a partial unique index. Additional receipts are stored with a reference to the original and never enter the worker.

**What happens if the worker crashes?** A claim expires after 30 seconds. Another attempt can then run. If the receiver processed the first request before the crash, it should honor the stable idempotency key to avoid applying that action twice.

**Why separate a replay from a duplicate?** Repeated sender IDs are untrusted arrivals. Replays are explicit operator actions on an existing original. They reuse the same key and append attempt history.

**What would you improve next?** Add provider-specific signature verification, retention controls and a distributed stream lock before deploying multiple worker instances.

## Version 2 checks

The upgrade suite checks the published GitHub HMAC example, tampered bodies, repository scope, duplicate delivery IDs, secret rotation, Live and Demo isolation, circuit cooldowns and probes, alert suppression, custom retries, batch eligibility, JSON comparison and migration from the old unique index. The second browser workflow configures a GitHub endpoint, accepts a signed loopback delivery, downloads a health report, compares payloads, marks notifications read, replays a batch and verifies the live data stayed separate.

## Version 3 checks

The final suite exercises Playground validation, masked templates, duplicate traces, exact forwarding and replay of live JSON, incident escalation and closure, quarantine, scheduling, retry exhaustion, anomaly thresholds and refusal of external destinations by the local probe. The scheduling test checks that an early worker cannot claim the delivery, then advances its due time in the isolated test database.

The third browser workflow submits invalid JSON, loads a failure example, verifies the masked cURL preview, saves a template and submits an HTTP 422 test. It pins the trace, checks quarantine, releases the receipt, confirms replay and resolves the incident. It checks the audit entry, theme persistence and layout at 390 pixels.

For a manual Live smoke test, start the app and run `npm run live:local` from a second terminal. Expect a 202 receipt and a separate 200 Sandbox response. Check the Live event log for local.probe. Run `npm run demo` to compare with one original and four duplicates in Demo mode.
