# HookProof API

## Version 2

Dashboard queries default to live. Use mode=demo for generated history and simulator traffic. The following operations require an operator session when the workspace is password protected.

| Method | Path | Operation |
| --- | --- | --- |
| GET | /api/health?mode=live&range=24h | Endpoint outcomes, latency, retry recoveries and circuit state |
| GET | /api/alerts?mode=live | Latest 100 alerts, unread count and email configuration status |
| POST | /api/alerts/read?mode=live | Mark all alerts in this mode as read |
| POST | /api/endpoints/{id}/rotate | Invalidate a secret and issue another. Fetch it using the existing secret route |
| GET | /api/events/{id}/reference | Previous delivered event for this mode, endpoint and event type |
| POST | /api/bulk-replay | Accept mode and ids, an array of 1–50 receipt UUIDs. Return accepted and skipped lists. Only failed originals qualify |

Create or update a GitHub endpoint using a body like the following. Omit repository to allow all senders with a valid signature for this secret.

```json
{"name":"Repository","slug":"repository","provider":"github","repository":"owner/repo","target":"Sandbox","threshold":3,"cooldown":30,"retries":2,"delay":2,"strategy":"exponential","timeout":5,"maxDelay":300}
```

The GitHub variant of POST /hooks/{slug} accepts uncompressed JSON up to 2 MiB. It requires X-GitHub-Event, X-GitHub-Delivery and X-Hub-Signature-256. The generic secret header cannot authenticate this format. The receiver verifies a SHA-256 HMAC over the original bytes. Invalid signatures return 401. A disallowed repository returns 403. The signature and endpoint secret are never forwarded. Outbound deliveries follow the generic protocol.

Endpoint updates replace the settings. Changing provider rotates the secret. Valid retry strategies are exponential, linear and fixed. Delays, timeout and cooldown are in seconds. The optional retryCodes array replaces the default status list and accepts up to 30 codes from 400 through 599. An empty array retries only network errors. Use null for the defaults.

## Generic incoming webhook

POST /hooks/{slug} accepts a JSON object up to 64 KiB. Provide the endpoint's X-HookProof-Secret. A paused, missing or unauthorized endpoint returns 401. Use application/json. Malformed metadata returns 400. The receiver rate limit is 300 requests per minute per client address.

| Header | Meaning |
| --- | --- |
| X-Event-Id | Required unless the JSON object contains a string id. The header takes precedence. |
| X-Event-Type | Optional. Defaults to the body type or webhook.received. |
| X-Stream-Id | Optional stream key. Requires X-Sequence. |
| X-Sequence | A non-negative safe integer. Requires X-Stream-Id. |

IDs, types and stream keys accept 1–120 ASCII letters, digits, dots, colons, underscores or hyphens. The returned id is the receipt UUID, separate from the sender's event ID.

- 202 means the original is queued. Use the event log to inspect the final delivery result.
- 200 with status duplicate means the ID has already been recorded. originalId points to the original receipt.
- 413, 415 and 429 indicate excessive size, unsupported content type and rate limiting.

Outgoing requests include the event ID and type, an Idempotency-Key built from endpoint UUID and event ID, and both ordering headers if supplied. The receiver secret is never forwarded. Requests time out after five seconds by default and redirects are not followed. HTTP 2xx counts as success.

## Dashboard

The same-origin dashboard API uses a session cookie if ADMIN_PASSWORD is configured. Send application/json when including a body. Errors use an error field. The session endpoint reports whether a password is required. Login accepts a password field. Socket.IO sends a refresh event without payload details.

| Method | Path | Operation |
| --- | --- | --- |
| GET | /health | Ping the database |
| GET | /api/session | Check session |
| POST | /api/login, /api/logout | Start or end an operator session |
| GET | /api/endpoints | List active and paused endpoints and available target names |
| POST | /api/endpoints | Create endpoint with name, slug, target, retries and enabled |
| PUT | /api/endpoints/{id} | Replace endpoint settings |
| DELETE | /api/endpoints/{id} | Archive endpoint and remove its secret |
| GET | /api/endpoints/{id}/secret | Reveal the endpoint secret |
| GET | /api/summary | Return 24 activity buckets for range 1h, 24h or 7d |
| GET | /api/events | Filter by q, status, endpointId and range. Page defaults to 1 and size to 12, maximum 100 |
| GET | /api/events/{id} | Fetch one receipt including payload and delivery history |
| POST | /api/events/{id}/replay | Queue an original with status delivered or failed. Other states return 409 |
| POST | /api/simulate | Run a sandbox scenario and return the primary receipt ID |

Example endpoint and simulation bodies follow. The endpoint path must have 3–48 lowercase letters, numbers or internal hyphens.

```json
{"name":"Billing","slug":"billing","target":"Sandbox","retries":2,"enabled":true}
```

```json
{"endpointId":"REPLACE_WITH_ENDPOINT_UUID","type":"invoice.paid","scenario":"duplicate","payload":{"order":42}}
```

Simulation scenarios are success, failure, duplicate, transient and stale. Status filters are delivered, failed, duplicate, queued and stale. The all value clears a filter. Query timestamps are UTC. The dashboard displays local time.
