# How HookProof handles a webhook

[Overview](../README.md) · [HTTP contract](API.md) · [Test results](TESTING.md)

## Follow a delivery through the code

| Stage | Implementation | Design decision |
| --- | --- | --- |
| Accept | [Express routes](../server/app.js), [validation](../server/validation.js), [GitHub adapter](../server/github.js) | Generic senders use an endpoint secret. The GitHub adapter checks the signature against the incoming bytes before parsing JSON. |
| Store | [Database indexes](../server/database.js), [ingest](../server/delivery.js) | Store the queued receipt before acknowledging it. A partial unique index handles concurrent arrivals. |
| Claim | [Delivery worker](../server/delivery.js) | An atomic update leases a due event for 30 seconds. Four slots poll every 300 ms. Local locks serialize work on a circuit and an optional ordered stream. |
| Recover | [Circuit monitor](../server/monitor.js), [incidents](../server/incident.js), [operator routes](../server/tools.js) | Retry eligible failures within budget. An open circuit delays requests. Terminal failures enter the recovery queue and update the active incident. |
| Inspect | [Queries](../server/queries.js), [privacy](../server/privacy.js), [analytics](../server/analytics.js) | List queries exclude bodies. Detail views mask known sensitive fields. Statistical signals use recent receipt windows. |
| Display | [React shell](../client/main.jsx), [event inspector](../client/Events.jsx), [live flow](../client/Flow.jsx), [recovery views](../client/Response.jsx) | Socket.IO signals that data changed. React fetches the relevant API views and also refreshes every 15 seconds. |

## The race between two senders

Consider two requests with the same event ID arriving at the same time. Both could pass a separate lookup for an existing record. HookProof instead tries to insert each as an original. MongoDB enforces uniqueness on `(mode, endpointId, eventId)` for documents with `original: true`.

One insert wins. The second handler looks up the winning receipt and stores a separate duplicate with `originalId`. The worker only claims queued records. The [concurrency test](../tests/api.test.js) exercises five incoming requests and four competing worker claims.

## Delivery states

```mermaid
stateDiagram-v2
    [*] --> Duplicate: Repeated sender ID
    [*] --> Queued: New original
    Queued --> Stale: Superseded sequence
    Queued --> Queued: Retry or circuit hold
    Queued --> Delivered: Receiver returns 2xx
    Queued --> Failed: Terminal error
    Failed --> Queued: Eligible replay
    Delivered --> Queued: Operator replay
```

The event status, queue review state and incident state answer separate questions. A failed event can be Quarantined to block replay. An incident can cover multiple failed events. A later success moves the incident to Monitoring, even if earlier receipts still need review. Closing an incident records the investigation outcome and leaves the individual receipts intact.

## MongoDB model

| Collection | Responsibility |
| --- | --- |
| `endpoints` | Unique slug, incoming provider, secret, named target and retry settings |
| `events` | One record per receipt, with the body, policy snapshot, latest status, attempts, trace and optional dead-letter details |
| `streams` | Highest attempted sequence and owning receipt per ordered stream |
| `circuits` | Consecutive failures and cooldown per mode, endpoint and destination |
| `incidents` | Related failed runs with one active investigation per circuit |
| `alerts` and `audit` | Notifications and selected operator or worker actions. TTL indexes expire records after 30 and 90 days respectively |
| `templates` | Masked Playground drafts |

## Boundaries and trade-offs

- **Ordering.** The highest attempted sequence owns the stream even after a failed delivery. The owner may retry. A newer sequence can supersede it and make an older replay stale.
- **Crash recovery.** A worker can retry after a lease expires. If the previous receiver processed a request before the worker lost its response, the receiver must use the stable idempotency key to avoid repeating the effect.
- **Deployment.** MongoDB persists work across restarts. Sessions and serialization locks are in process memory. Run a single instance. Multiple independent workers would need shared coordination.
- **Data handling.** Masking affects dashboard copies. Delivery and replay require access to the stored original. Payload retention and encryption need a separate policy for any deployment handling private data.
