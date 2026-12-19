# Code0 review guide

[Project overview](../README.md) · [Architecture](ARCHITECTURE.md) · [Test results](TESTING.md)

OpenAI Codex assisted with HookProof's implementation, tests and documentation. The exercises below are proposed reviews for the Code0 VS Code extension. They are not a record of completed Code0 sessions.

## 1. Check a database race

> Read server/database.js and server/delivery.js. Explain what happens when five senders post the same event ID at once. Point to the exact index and the code that links a duplicate. What would change if a different endpoint used the same ID?

Inspect the index in [database.js](../server/database.js). Run the focused tests from the repository root.

```sh
node --test --test-name-pattern="Five concurrent|reused across endpoints" tests/api.test.js
```

Compare the original count, duplicate references and number of actual delivery attempts with the explanation. Identify which assertion rules out two deliveries.

## 2. Review a recovery rule

> Trace single, batch and scheduled replay from server/tools.js and server/operations.js to server/delivery.js. Can any of these paths replay a quarantined event? Suggest a regression test and check whether the current suite covers it.

```sh
node --test --test-name-pattern="Quarantine and archive" tests/final.test.js
```

In the app, create a Playground failure and quarantine it. Inspect the receipt and check the available actions. Return it to Waiting and verify what changed. Compare that observation with the API assertions.

## 3. Investigate two HTTP statuses

> Read client/Playground.jsx, client/Flow.jsx and server/delivery.js. Why can the same request show 202 and 422? Suggest a clearer way to label the two statuses without changing delivery semantics.

Follow the [screenshot walkthrough](DEMO.md) with a fresh event ID. Open the browser's Network panel and compare the response to POST /api/playground with the receiver status in Attempts. Decide whether the proposed wording helps. If you edit the UI, rerun the build and browser suite.

## Document actual sessions

For each genuine session, record the task, what Code0 suggested, the specific check you personally performed, your decision and the observed outcome. Link any relevant commit or screenshot. Remove credentials, private repository names and personal information before publishing evidence. Add a brief account of the experience and three to five verified activities to the README's Code0 section.
