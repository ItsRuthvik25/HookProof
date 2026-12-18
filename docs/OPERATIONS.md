# Operating HookProof 3.0

## Connect a GitHub repository

1. Serve the production build on a reachable HTTPS host with a dedicated MongoDB database and ADMIN_PASSWORD set. The README has the start commands. Keep secrets in the hosting environment. A URL pointing to localhost will only work on your computer.
2. In **Endpoints**, create a receiver, choose **GitHub · Signed webhook** and name it. Start with the Sandbox destination so deliveries stay local to HookProof. For a specific repository, enter its owner/repository name. An empty field accepts any repository signing with this endpoint's secret.
3. Save the endpoint. The **Setup** panel shows the public path and can reveal the generated secret. On a local machine the example domain is a placeholder.
4. In the repository's **Settings → Webhooks → Add webhook**, enter the HTTPS payload URL ending in /hooks/your-slug. Use application/json, paste the matching secret, keep SSL verification enabled and choose relevant events such as push and issues. Save the active webhook.
5. Open **Live → Event log**. Check the ping delivery, then inspect a push for its event ID, signature result, sender and branch. A 202 response acknowledges receipt. Downstream delivery is a separate step.
6. If no event appears, review the repository's delivery response, endpoint status, repository filter and content type. A 401 often means a secret mismatch. Rotating the endpoint secret invalidates the old one immediately. Update GitHub before resuming.

The receiver uses the delivery ID to identify repeats. HMAC covers the body. It does not authenticate arbitrary HTTP header metadata. Use HTTPS, avoid sharing secrets, and keep GitHub and generic endpoints separate. The receiver accepts GitHub JSON up to 2 MiB. A large push may exceed this application limit.

References for configuration and verification are [GitHub webhook setup](https://docs.github.com/en/webhooks/using-webhooks/creating-webhooks), [delivery headers](https://docs.github.com/en/webhooks/webhook-events-and-payloads) and [signature verification](https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries).

## Trace a request and recover a failure

**Live flow** follows the latest updated receipt in the selected traffic mode. Pin a request to keep following it. Animate trace plays the visual sequence again without sending a network delivery. Timelines show server timestamps and elapsed milliseconds. A quick operation can share the same millisecond as the previous one. The inspector keeps the latest 100 stages and 40 attempts. A test from Playground switches the workspace to Demo.

**Incidents** groups terminal failures by traffic mode, endpoint and destination. One failed run starts a Medium incident. The second raises it to High and the third raises it to Critical. A new failed run from Monitoring returns it to Investigating. A successful delivery to the same destination moves the incident to Monitoring. Review individual receipts before resolving. Resolution needs a note. Mean time to resolve measures elapsed time from opening to manual closure, averaged over resolved incidents in the current mode. The latest 50 operator notes are retained per incident.

**Dead letters** tracks individual failures. Waiting items may be replayed immediately or scheduled in 1 to 10,080 minutes. High priority sorts first for review. Delivery order uses the due time. Quarantined and Archived items block all replay routes until restored to Waiting. Archived records remain searchable. A successful replay marks that item Recovered. A terminal replay failure returns it to Waiting. The single worker must be running to deliver due items. Ordered events still check their sequence on replay. A superseded event becomes Out of order.

**Audit log** records selected workspace actions, including viewing and rotating secrets, endpoint settings, tests, incident changes and replay requests. It lists Operator or Worker for this single-user workspace. It contains no request body or credential values and expires after 90 days. This operational log is editable by a database administrator. Protect database access.

## Read the charts

Overview compares the chosen period with the preceding period of equal length. Receipt counts reflect current outcomes. Delivery success divides delivered by delivered plus failed. Average response time uses the latest attempt for completed events. Open incident counts reflect the current backlog. The Dead letters badge counts Waiting and Quarantined items.

Anomalies uses 13 rolling five-minute windows for each mode and endpoint. The last is the current window. Historical windows with no observations are excluded, and each signal requires six historical observations. A spike must exceed the mean by more than both three population standard deviations and the minimum change. The minimum change is six events for volume, 15 percentage points for failure or duplicate rates, and 150 ms for response time. Failure rate uses completed deliveries. Duplicate rate uses all receipts. A sparse history remains in Learning. This calculation flags current spikes and makes no forecast.

## Data handling

Known sensitive JSON keys and common email, number and credential patterns are masked in the inspector, comparisons and response previews. Set MASK_FIELDS for additional keys. The playground masks request data before storage, delivery, template creation and command preview. Use synthetic drafts. Arbitrary free text and field names can still contain private data. Non-JSON and truncated downstream responses are hidden in dashboard reads. Live webhook bodies and downstream previews are stored in plaintext. A replay sends the original stored body to the configured destination. Avoid placing real secrets in samples or operator notes.

## Diagnose a payload problem

Send a successful simulated event with an amount field containing 1499. In Payload, select **Edit a copy in simulator**. Change the amount to the string "1499", remove another field and select Failed delivery. Open **Compare** and enable **Schema only**. The display distinguishes missing fields, new fields and type changes. The chosen simulator scenario determines the HTTP response independently of those changes. A difference is a debugging lead, not evidence that a field caused the failure.

To compare unrelated events, select two rows on one Event log page. Selection order controls the Before and After columns. Array comparison uses element positions. Results stop at 500 reported changes or 64 levels. The original JSON remains available. The error advice uses rules based on connection errors or HTTP status codes. No payload is sent to an AI service.

## Test a circuit in Demo mode

1. Create a dedicated generic Sandbox endpoint named Drill. Expand **Retry policy & circuit breaker**. Use a threshold of 2 and a cooldown of 15 seconds. Settings affect future arrivals in both traffic modes.
2. Send **Failed delivery** twice on Drill. The simulator forces 503 without automatic retries. Open **Notifications** and look for the failure and circuit-opening notices.
3. While the circuit is open, submit **Successful delivery**. Its status stays queued. After the cooldown, the next queued request acts as the recovery probe. A successful probe reopens traffic. A failed probe starts another cooldown. Without traffic the circuit awaits its next probe.
4. In **Failed events**, filter to Drill, select the failed records and confirm the batch replay. Check **Endpoint health** and **Notifications** after processing. Demo alerts stay in the dashboard.

State is stored per mode, endpoint and destination. Generic failures count after configured retries are exhausted. The first failure opens an in-app incident and repeated failures do not create an alert for every attempt. A threshold of 1 goes straight to the circuit-open notice. A successful run resets the streak. While open, queued items keep their existing retry budget. A single server serializes work for each circuit. Do not run multiple workers on the same database.

Eligible failures retry up to eight times. Fixed delays stay constant, linear delays multiply by the retry number, and exponential delays double. Every delay is capped. The event retains the policy in effect at receipt, including on replay. For live replay ensure downstream actions are safe to repeat. Bulk replay affects only failed originals in the selected mode and skips records that recovered in the meantime.

## Read health reports

Choose Last hour, Last 24 hours or Last 7 days. The period filters by receipt time. Success is delivered divided by delivered plus failed. Duplicate, stale and pending events are excluded. Average and slowest times use the final recorded duration per receipt. Retry wins count delivered events that needed more than one attempt in the latest run.

The health label is Critical when the circuit is open or delivery success is below 80%. Probing means the circuit is ready to test recovery. Degraded indicates success below 95%, a failure streak or average latency over one second. Insufficient completed deliveries show No data. Circuit state is current regardless of the report period. Endpoint reports include active and paused endpoints. The CSV omits payloads, secrets and response bodies. Use **Print / PDF** for a printable report.

## Enable email alerts

Use a copy of .env.example, or your hosting service's secret settings. Set SMTP_HOST, SMTP_PORT, SMTP_FROM and ALERT_TO. Set SMTP_USER and SMTP_PASSWORD together if your provider requires credentials. Use port 465 for implicit TLS or a STARTTLS-capable port such as 587. Restart the service.

Email is off by default. Only Live circuit openings and their recoveries send mail. Messages include the endpoint slug, time and incident description. They omit payloads and secrets. Mail is best effort. Delivery failures are visible in Notifications and do not block webhook processing. An interrupted send is not automatically retried. In-app history lasts 30 days.

## Verification without external credentials

Run npm run check and then the browser tests described in the README. The test fixtures generate GitHub-style signed payloads locally, exercise the production HTTP handler and simulate failures on a loopback destination. Tests use a temporary database and an email test double. No repository settings or public domains are changed.
