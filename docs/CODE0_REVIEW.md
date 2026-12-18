# Code0 review guide

The implementation and initial tests were produced with OpenAI Codex. No Code0 sessions are claimed here. Use the prompts below in your own Code0 extension with this project folder open. Keep evidence of actual responses and changes. Do not include secrets or fabricated results.

## 1. Review concurrent webhook handling

> Read server/database.js, server/delivery.js and tests/api.test.js. Trace two HTTP requests with the same event ID arriving concurrently. Identify which database index resolves the race, then propose a test for two separate endpoints receiving the same event ID. Check whether that case is already covered.

Run npm test. Explain why checking for an existing ID before inserting would leave a race.

## 2. Extend retry coverage

> Add an integration test using a local mock receiver that returns 429 repeatedly. Configure a retry cap of two. Verify three attempts in total, a failed terminal status and no more scheduled delivery. Keep the test isolated from external services and workspace data.

Inspect the diff and run npm test. Record your actual result.

## 3. Review the React workflow

> Review the event log and inspector in client/Events.jsx for keyboard accessibility and mobile use. Suggest a small change that preserves the event details and original receipt links. Explain how to validate it in tests/browser.e2e.js.

Review suggestions before accepting changes. Run npm run check followed by npm run test:ui with Chromium installed.

## Record your own work

For each session, save the prompt, a short summary of the response, any files changed, a reason for accepting or rejecting the change, and the observed test result. Add genuine screenshots if your assessment requests them. Keep endpoint secrets and private URLs out of the images. Describe the respective roles of Codex, Code0 and your own review accurately.
