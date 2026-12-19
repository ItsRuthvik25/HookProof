# <img src="public/mark.svg" width="34" alt=""> HookProof

**Trace a webhook from receipt to recovery.** HookProof is a MERN application for developers who need to find out why an event failed, whether a sender retried it, and what happened when they replayed it.

[Quick start](#quick-start) · [Screenshot walkthrough](docs/DEMO.md) · [Architecture](#architecture) · [API](docs/API.md) · [Tests](docs/TESTING.md) · [Code0](#code0-and-development-tools)

![HookProof shows a sandbox order passing validation and duplicate checks before the receiver returns HTTP 422. The trace records the move to the dead-letter queue.](docs/images/failure.png)

*Demo mode, synthetic order. HookProof accepted the request and the receiver rejected it. The timeline shows where those outcomes diverged.*

## Quick start

Use Node.js 24 and npm. The first run downloads MongoDB and starts it locally. No external account is needed.

```sh
git clone https://github.com/ItsRuthvik25/HookProof.git
cd HookProof
npm ci
npm run dev
```

Open [http://127.0.0.1:4000](http://127.0.0.1:4000). **Live** starts empty. Select **Demo** for a week of synthetic traffic, or open **Playground** to send a request. On Windows, [Start-HookProof.cmd](Start-HookProof.cmd) installs dependencies on first use and opens the dashboard.

## Try a failed delivery

1. In **Playground**, click **Load failure example** and **Send request**. HookProof returns `202 Accepted`. The local receiver returns `422` on its first attempt.
2. Choose **View flow → Inspect event**. Open **Timeline** to see the failed attempt, then close the drawer.
3. Open **Dead letters → Replay → Confirm replay**. The test receiver simulates recovery. **Attempts** now shows both `422` and `200` under one event ID.
4. Open **Incidents → Investigate**, select **Resolved**, add a resolution note and save. Check the **Audit log** for the transition.

[Follow the same order through five screenshots](docs/DEMO.md) · [Import the Postman collection](docs/HookProof.postman_collection.json)

Two more experiments run in a second terminal while the local server stays open.

| Command | Where to look | Expected result |
| --- | --- | --- |
| `npm run demo` | Demo → Event log | Five receipts for one ID. One delivery and four linked duplicates on a healthy sandbox. |
| `npm run live:local` | Live → Event log | An authenticated HTTP request carrying synthetic `local.probe` data. The command creates a dedicated local Sandbox endpoint on first use. |

## Features

| Developer question | Where HookProof answers it |
| --- | --- |
| Did this webhook arrive twice? | **Event log** links duplicates to the original receipt. Optional stream sequence numbers prevent stale updates. |
| What changed since the last success? | **Compare** shows added, removed and changed JSON fields. Common sensitive values are masked in dashboard reads. |
| Is the destination struggling? | **Endpoint health** tracks latency, retry outcomes and circuit state. **Anomalies** flags spikes against recent five-minute windows. |
| How can I recover safely? | **Dead letters** supports quarantine, review notes, scheduled replay and recovery history. Failed originals can also be replayed in batches. |
| How can I reproduce the problem? | **Playground** supports JSON, custom test headers, response delays, saved templates and cURL. Simulations stay on the loopback receiver. |

## Architecture

React and Vite provide the dashboard. Node.js and Express handle inbound requests, the operator API and a delivery worker. MongoDB persists receipts and queue state. Socket.IO tells React when to refresh.

```mermaid
flowchart TD
  A["Generic JSON or signed GitHub delivery"] --> B["Express validation"]
  B -->|Valid| C{"Original ID in MongoDB?"}
  B -->|Invalid| X["Reject request"]
  C -->|Already exists| D["Link duplicate and return 200"]
  C -->|New| E["Queue receipt and return 202"]
  E --> F["Worker checks order and circuit"]
  F -->|Eligible| G["Sandbox or configured HTTPS receiver"]
  G -->|Success| H["Record delivery"]
  G -->|Retryable with budget| E2["Schedule next attempt"]
  E2 --> F
  G -->|Terminal failure| I["Dead letter and incident"]
  I -->|Operator replay| F
```

**Why keep receipts and attempts separate?** A sender can resend the same event concurrently. A [partial unique index](server/database.js) allows one original per mode, endpoint and event ID. Duplicates get their own receipts. A [worker retry or manual replay](server/delivery.js) appends an attempt to the original and reuses its idempotency key.

**What happens after a timeout?** The receiver may have applied the operation before its response was lost. It must honor that key to prevent repeated side effects. HookProof cannot guarantee exactly-once execution across the network.

[Implementation guide](docs/ARCHITECTURE.md) · [GitHub webhooks and recovery policies](docs/OPERATIONS.md) · [Installation, configuration and hosting](docs/SETUP.md)

## Tests

```sh
npm run check
npx playwright install chromium
npm run test:ui
```

The first command runs the server suites and builds the React app. Playwright uses that build. The [verification workflow](.github/workflows/verify.yml) runs on pushes and pull requests.

| Local verification | Coverage |
| --- | --- |
| [16 API tests](tests/api.test.js) | Authentication, concurrent requests, ordering, retries, replay and Socket.IO |
| [9 integration tests](tests/upgrade.test.js) | Signed GitHub fixtures, circuit recovery, mode isolation and data migration |
| [8 recovery and privacy tests](tests/final.test.js) | Masking, quarantine, scheduled replay, incident lifecycle and statistical thresholds |
| [3 browser workflows](tests/browser.e2e.js) | Desktop and mobile navigation, comparison, recovery, audit and theme persistence |

[Recorded results and manual checks](docs/TESTING.md)

## Code0 and development tools

I used Code0 in VS Code to review five parts of HookProof. Its most useful finding was that a MongoDB error could point a developer to the wrong endpoint. Its suggestion to add editable test IDs also showed why checking the existing interface matters. Playground already supported that workflow.

| Review activity | Decision and evidence |
| --- | --- |
| Architecture | Documented why local sessions and delivery locks require a single server. |
| Express APIs | Added clear forwarding configuration errors. Confirmed that non-JSON requests already return 415. |
| MongoDB | Distinguished repeated sender IDs, duplicate endpoint paths and unrelated unique-key conflicts. |
| React | Added progress labels and tested the existing ID reuse behavior in Chromium. |
| Edge cases | Added a regression test proving that sequence 1 is stale when it follows sequence 2. |

[Read the five prompts, findings, checks and outcomes](docs/CODE0_REVIEW.md). OpenAI Codex assisted with implementation, source review, test execution and documentation.

## Operating limits

- This is a single-operator application with one server instance. Stream ordering and circuit locks run in that process.
- Dashboard masking protects common fields. MongoDB retains the original live request body and response previews in plaintext. Use synthetic data for demonstrations and protect database access.
- Generic JSON and GitHub signatures are supported. The provider names in the sample data are illustrative. A real GitHub integration requires a reachable HTTPS receiver and a configured webhook.
- For a production build, run `npm run build` followed by `npm start`. For external hosting, configure `HOST`, `MONGODB_URI` and `ADMIN_PASSWORD` using [the hosting guide](docs/SETUP.md). Keep credentials out of Git.
