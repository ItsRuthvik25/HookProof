# Code0 review and verification

[Project overview](../README.md) · [Architecture](ARCHITECTURE.md) · [Test report](TESTING.md)

I used the Code0 extension in VS Code to review HookProof from five angles. Several prompts were sent while the preceding review was running, so some of the feedback arrived together. The prompts below are from the session. The findings are summarized, with local paths and tool logs omitted.

**How the review was checked.** Code0 supplied the analysis and suggested test cases. OpenAI Codex assisted with implementation, source inspection, test execution and documentation. The checks below are reproducible repository checks. They distinguish the behavior already in the application from changes made after the review.

## 1. Architecture and maintainability

> Analyze my entire MERN stack project. Explain the architecture, folder structure, data flow and identify maintainability issues.

**Feedback.** Code0 connected the Express receiver, MongoDB queue, delivery worker and Socket.IO refreshes. It flagged process-local locks and sessions as limits on scaling.

**Check.** [The server](../server/app.js) creates its own session map. [The delivery worker](../server/delivery.js) serializes work in a separate in-memory map. MongoDB coordinates a claim on one event, but those maps are not shared across replicas. The worker checks stream ordering before consulting the circuit. The initial review listed those checks in the reverse order.

**Outcome.** The [architecture guide](ARCHITECTURE.md) describes the single-instance deployment boundary. A distributed lock and shared session service are outside the scope of this version.

## 2. Express validation and errors

> Review my Express.js backend APIs. Identify missing validations, incorrect HTTP status codes and error handling issues. Suggest improvements.

**Feedback.** Code0 questioned content-type checks and flagged unclear startup failures when `FORWARD_TARGETS` contained invalid JSON.

**Check.** [The webhook route](../server/app.js) checks `req.is('application/json')` before the generic JSON parser. A new test sends an authenticated `text/plain` request. It receives HTTP 415 and creates no receipt. Additional tests exercise malformed configuration, invalid destination URLs and the reserved Sandbox name.

**Outcome.** The content-type check was kept. [Configuration parsing](../server/validation.js) now names the invalid setting without echoing the raw value or destination URL.

## 3. MongoDB consistency

> Review my MongoDB schemas and database operations. Identify potential data consistency, validation and performance issues.

**Feedback.** The review confirmed the partial unique index for originals and pointed out that the general error handler called every database duplicate a path collision.

**Check.** The [API suite](../tests/api.test.js) sends five requests with the same ID. One original enters the queue and four duplicates link back to it. A separate test creates a temporary unique index in an isolated test database, causes a different conflict, and removes the index afterwards.

**Outcome.** Ingestion only converts a duplicate on the mode, endpoint and event ID key into a repeated receipt. A duplicate slug still returns the endpoint-specific 409. Other unique-key conflicts receive a generic 409. Event history has no automatic expiry, so retention remains an operator concern.

## 4. React feedback while sending

> Review my React frontend components. Identify UI issues, unnecessary re-renders, missing loading states and error handling improvements.

**Feedback.** Code0 highlighted static button text during requests. It also suggested adding editable IDs and JSON validation.

**Check.** [Playground](../client/Playground.jsx) already had an editable ID and client-side JSON checks. The [browser suite](../tests/browser.e2e.js) submits invalid JSON, holds a request open to check its disabled button, then sends one ID twice. Two receipts share one actual attempt.

**Outcome.** The buttons now say **Sending…**, **Saving…** or **Generating…** while their action runs. Existing validation and ID reuse were retained. No performance improvement is claimed without profiling.

## 5. Ordering and recovery edge cases

> Analyze my application for potential bugs and edge cases. Generate test cases for major workflows and suggest fixes for identified issues.

**Feedback.** Code0 proposed tests for duplicates, circuits, ordering, replay and anomalies. Its ordering example was ambiguous about which update became stale.

**Check.** A new [sequence regression test](../tests/api.test.js) sends sequence 2 followed by sequence 1 on the same stream. Sequence 2 is delivered once. Sequence 1 is stale and never reaches the receiver. [Circuit tests](../tests/upgrade.test.js) and [anomaly tests](../tests/final.test.js) cover different mechanisms. An open circuit alone cannot establish the six historical observations required for a statistical spike.

**Outcome.** The existing ordering rule was kept and the exact two-update case was added to the suite. The replay tests also verify that the receiver sees the original JSON and stable idempotency key.

## Reproduce the checks

Run these commands from the repository root with Node.js 24 and npm.

```sh
npm ci
npm run check
npx playwright install chromium
npm run test:ui
```

For an interactive check, follow the [failed order walkthrough](DEMO.md). Watch the receiver response change from 422 to 200 while the ID stays fixed.
