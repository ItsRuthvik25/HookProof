# HookProof API

## Incoming webhook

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

Outgoing requests include the event ID and type, an Idempotency-Key built from endpoint UUID and event ID, and both ordering headers if supplied. The receiver secret is never forwarded. Requests time out after five seconds and redirects are not followed. HTTP 2xx counts as success.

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
