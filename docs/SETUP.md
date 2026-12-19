# Installation and hosting

[Project overview](../README.md) · [Recovery walkthrough](DEMO.md) · [API](API.md)

## Run locally

Clone the repository or extract the ZIP into a new folder. Open the folder containing both `package.json` and `package-lock.json`. A GitHub clone or source ZIP requires a build before production startup. Development mode builds on demand.

Use Node.js 24 with npm. Open this folder in VS Code. On Windows you can double-click **Start-HookProof.cmd** after extracting the project. The launcher installs packages on first use and opens the dashboard. Alternatively, run these commands in a terminal from the project root.

```sh
npm ci
npm run dev
```

Open [http://127.0.0.1:4000](http://127.0.0.1:4000). After installation, F5 in VS Code also starts the app. Use Ctrl+C in the terminal to stop it. If Windows PowerShell blocks npm.ps1, use npm.cmd in place of npm.

- First launch needs internet access to download MongoDB. On Linux x64 the download is about 82 MB. No Atlas account or API keys are needed.
- The local launcher starts a real MongoDB process. Records persist under `.data/mongo`. A fresh local database includes five synthetic sources and a week of sample activity. Provider names in Demo identify synthetic fixtures. Live integrations require configuration.
- To start empty, copy `.env.example` to `.env` and set `SEED_DEMO=false` before your first launch. To use an existing MongoDB server, set `MONGODB_URI=mongodb://127.0.0.1:27017/hookproof` or the URI of a dedicated Atlas database. External databases start empty unless you set `SEED_DEMO=true`.
- Port busy? Set `PORT=4100` in `.env`. Keep only one local instance running against the same data directory.
- If MongoDB cannot download, use an existing database URI or set `MONGOMS_SYSTEM_BINARY` to the full path of a compatible mongod executable. Tests use a separate temporary database.

## Upgrade from version 1 or 2

Stop the previous server and extract this release to a new folder. The ZIP contains package.json and package-lock.json directly at its root. Open that folder in VS Code. Keep your previous project until you have verified the upgrade. If you used the bundled MongoDB, copy the old hidden .data folder while both apps are stopped, before first launch. Copy .env privately if you customized it. With an external database, use the original MONGODB_URI after backing it up. Avoid copying node_modules.

Startup assigns the previous sample and simulator records to Demo and other ingress records to Live. It also upgrades the duplicate index. Keep just one running version per database. Existing generic endpoints keep their original incoming format. Create a separate GitHub endpoint to preserve existing integrations. Switching the format of an existing endpoint rotates its secret.

New processing stages, incident records, audit entries and queue states start with version 3. Older samples and receipts keep their original attempt history. Their old failures remain in **Failed events**. No historical processing timestamps or incidents are fabricated. A fresh installation has separate endpoints and credentials. Reuse the original database if you need to keep existing integrations.

## Additional simulator scenarios

1. Click **Send test event**, choose **Duplicate burst** and click **Send event**. Open **View all receipts**. The five rows share an event ID. One was delivered and four were blocked. Open a duplicate and follow **Inspect original**.
2. Choose **Failed delivery**. The response tab shows HTTP 503. Click **Replay event**, then **Confirm replay**. The receiver recovers. The attempts tab shows the original 503 and a replay with 200 under the same ID.
3. Choose **Automatic retry** on an endpoint with retries enabled. After the simulated 503, watch Socket.IO refresh the status when the next attempt succeeds.
4. Choose **Out-of-order events**. Sequence 2 arrives before sequence 1. Inspect the older update to see why it was skipped.
5. In another terminal, run `npm run demo` for a repeatable five-receipt demonstration using the local simulator.

All simulator scenarios use a loopback HTTP receiver, including when you choose an endpoint configured with an external destination. External delivery requires an authenticated POST to the actual incoming URL.

## Send your own event

Open **Endpoints**. Create an endpoint or select an existing one, copy its URL and click **Show secret**. Use a Sandbox endpoint for this example. The in-app **API guide** generates a command for an active endpoint. You can also import [the Postman collection](HookProof.postman_collection.json) and set its secret and path variables.

```sh
curl -i -X POST http://127.0.0.1:4000/hooks/payments \
  -H "Content-Type: application/json" \
  -H "X-HookProof-Secret: YOUR_SECRET" \
  -H "X-Event-Id: order_123_paid" \
  -H "X-Event-Type: order.paid" \
  -d '{"amount":1499,"currency":"INR"}'
```

Use Bash or Git Bash for this multiline command. A new ID returns HTTP 202 once it is recorded in MongoDB. The worker delivers asynchronously. A repeated ID at the same endpoint returns HTTP 200 with the original record ID. Sending the same ID at a different endpoint creates a new original.

## Configuration and hosting

For a production-style local build, run `npm run build` then `npm start`. Both the dashboard and API are served on one port. A Dockerfile is included for a host with MongoDB access.

| Variable | Purpose |
| --- | --- |
| HOST, PORT | Defaults are 127.0.0.1 and 4000. Development mode is local only. |
| MONGODB_URI | Required for a non-local host. Use a dedicated database with read and write access. |
| ADMIN_PASSWORD | Set a random password of at least 12 characters. Required on a non-local host. Session cookies expire after 12 hours and sessions reset on restart. |
| MASK_FIELDS | Extra comma-separated JSON field names to hide in dashboard views. Matching ignores case. |
| SEED_DEMO | Sets whether to populate an empty database with synthetic data. |
| FORWARD_TARGETS | Optional JSON object such as `{"Staging":"https://example.org/incoming"}`. Only trusted HTTPS addresses configured by the operator can be selected in the UI. |

For a hosted demo set HOST to 0.0.0.0, configure MONGODB_URI and ADMIN_PASSWORD in your hosting service, and use `npm ci && npm run build` as the build command followed by `npm start`. Run one instance behind HTTPS with the original Host header and WebSocket support. Health path is /health. The optional container accepts environment variables at runtime.

**Operating limits.** The local workspace trusts processes on your computer unless you configure a password. Keep it on loopback. Secrets are generated per endpoint and stored in the database for administrator retrieval. Payloads and the first 4 KiB of responses are stored as plaintext. Use synthetic data for assessment. Keep secrets out of screenshots and Git. Event payloads remain until removed from the database. Alerts expire after 30 days. Only the latest 40 attempts and 100 timeline entries are retained per original. Audit entries expire after 90 days. The app masks common sensitive JSON fields in dashboard data, including comparison and response previews. Masking can miss custom fields and free text. The original webhook body is retained for delivery and replay. Protect the database and avoid private values in IDs, names, notes and templates. Pausing or deleting an endpoint stops new requests. History and queued deliveries remain. Avoid reassigning a destination name to an unrelated service because old replays resolve the name again.

The two incoming formats are generic JSON and signed GitHub JSON. Other vendors may need their own signature adapters. This is a single-operator application. Multiple independent workers, tenant isolation, secret encryption and automatic retention would require additional engineering.

Configuration examples for SMTP are in .env.example. A fresh installation has no connected repository or email account. Read [Operations and setup](OPERATIONS.md) for those steps.
