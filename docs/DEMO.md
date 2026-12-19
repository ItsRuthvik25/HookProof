# One failed order, two delivery attempts

[Project overview](../README.md) · [Local setup](SETUP.md) · [How delivery works](ARCHITECTURE.md)

These screenshots come from a local run of HookProof 3.0 with synthetic data. The name Stripe identifies a sample endpoint. The only receiver used in this walkthrough is HookProof's local HTTP sandbox.

## 1. Start in Demo

Open **Demo → Overview**. The fresh database contains a week of generated activity. The Failed card counts failures in the selected time window. The sidebar counts all failed receipts. New terminal failures create dead letters and incidents. The generated history predates that workflow.

![Overview shows delivery counts, period comparisons, health indicators and the activity chart.](images/overview.png)

## 2. Reproduce a failure

In **Playground**, choose **Load failure example**, then **Send request**. The event is `order.rejected`. The builder explicitly configures an HTTP 422 response. The sandbox does not infer the response from the order amount.

The response panel shows two statuses. **202 Accepted** means HookProof recorded the receipt. **HTTP 422** is what the receiver returned when the worker delivered it.

![Playground request and sandbox response with separate acceptance and delivery status.](images/playground.png)

## 3. Locate the failure

Click **View flow** to pin this request. Validation and the ID check succeeded. The receiver returned 422 on attempt one. With the default retry policy, 422 goes directly to the dead-letter queue. **Animate trace** replays the visualization without sending another request.

![Trace ends with the HTTP 422 and a move to the dead-letter queue.](images/failure.png)

## 4. Verify the replay

Choose **Inspect event → Replay event → Confirm replay**, then open **Attempts**. The sandbox models a repaired receiver on manual replay. It accepts the same body and returns 200. In a real integration, investigate the error and verify that it is safe to repeat the operation first.

The event ID stays the same. The original 422 remains visible below the 200. The queue record is now Recovered.

<img src="images/replay.png" width="420" alt="One event with an original HTTP 422 attempt and a successful HTTP 200 replay">

## 5. Close the investigation

In **Incidents**, the worker has moved the investigation to Monitoring. Choose **Investigate**, select **Resolved**, add a note describing what you checked and save. Open **Audit log**. Read from the bottom up to see the request, detection, replay, recovery and resolution.

![Audit log shows Worker and Operator actions for the incident.](images/audit.png)

## Run a second experiment

A retry and a duplicate have different meanings. Run `npm run demo` in a second terminal and search for the printed ID in **Demo → Event log**. A healthy sandbox produces one delivered original and four duplicate receipts. Open a duplicate and select **Inspect original**. Only the original has a delivery attempt.

[Browser test for this workflow](../tests/browser.e2e.js) · [Retry and incident settings](OPERATIONS.md)
