# Operating HookProof 2.0

## Connect a GitHub repository

1. Serve the production build on a reachable HTTPS host with a dedicated MongoDB database and ADMIN_PASSWORD set. The README has the start commands. Keep secrets in the hosting environment. A URL pointing to localhost will only work on your computer.
2. In **Endpoints**, create a receiver, choose **GitHub · Signed webhook** and name it. Start with the Sandbox destination so deliveries stay local to HookProof. For a specific repository, enter its owner/repository name. An empty field accepts any repository signing with this endpoint's secret.
3. Save the endpoint. The **Setup** panel shows the public path and can reveal the generated secret. On a local machine the example domain is a placeholder.
4. In the repository's **Settings → Webhooks → Add webhook**, enter the HTTPS payload URL ending in /hooks/your-slug. Use application/json, paste the matching secret, keep SSL verification enabled and choose relevant events such as push and issues. Save the active webhook.
5. Open **Live → Event log**. Check the ping delivery, then inspect a push for its event ID, signature result, sender and branch. A 202 response acknowledges receipt. Downstream delivery is a separate step.
6. If no event appears, review the repository's delivery response, endpoint status, repository filter and content type. A 401 often means a secret mismatch. Rotating the endpoint secret invalidates the old one immediately. Update GitHub before resuming.

The receiver uses the delivery ID to identify repeats. HMAC covers the body. It does not authenticate arbitrary HTTP header metadata. Use HTTPS, avoid sharing secrets, and keep GitHub and generic endpoints separate. The receiver accepts GitHub JSON up to 2 MiB. A large push may exceed this application limit.

References for configuration and verification are [GitHub webhook setup](https://docs.github.com/en/webhooks/using-webhooks/creating-webhooks), [delivery headers](https://docs.github.com/en/webhooks/webhook-events-and-payloads) and [signature verification](https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries).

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
