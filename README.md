# PromiseKeeper for Jira

[![Check](https://github.com/bongie-ui/promisekeeper/actions/workflows/check.yml/badge.svg)](https://github.com/bongie-ui/promisekeeper/actions/workflows/check.yml)
![Forge](https://img.shields.io/badge/Atlassian-Forge-0052CC)
![Runs on Atlassian](https://img.shields.io/badge/Runs%20on-Atlassian-0C66E4)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)

**Catch broken customer promises before your customer does.**

Support agents and account managers promise customers things every day: "fixed by 1 March", "in the Q2 release". Those promises live in ticket replies, Slack and people's heads, while the work that has to deliver them lives in Jira and keeps moving. When an engineer drags an epic into the next sprint, nobody tells the person who made the promise. The customer finds out first.

PromiseKeeper makes each promise a tracked object linked to the Jira work that delivers it, and watches that work.

## What it does

- **Log a promise** on any Jira or Jira Service Management ticket: the customer, what was promised, the date, the owner, and the epic or story that delivers it.
- **Forecast delivery** with a deterministic engine:
  - fix version release date → sprint end date → due date
  - for an epic: the latest of its open stories
  - flags work that is blocked or not started
  - spots development that finishes after the release it was meant for
- **Status with evidence:** On track, At risk, Not scheduled, Broken, Kept or Delivered late. Each comes with the reason, for example "Forecast 8 Jan 2027 is 9 days after the promised 30 Dec 2026, because its last open story, PLAT-3, lands 8 Jan 2027 (sprint "Sprint 15" ends 8 Jan 2027)."
- **Watches for change:**
  - It re-checks when the delivering work or any story under it changes, when sprints or versions change, and every hour.
  - When a promise gets worse, it posts an **internal** comment that @mentions the owner on the ticket where the promise was made (customers never see it). It also tells the engineer on the delivering work which customer their change affects.
  - Every promise keeps a history of each status change: who made the change and what changed.
  - Once a day, it reminds the promise owner about open promises due within 3 days, even when they're on track.
- **Renegotiate a promise:** when the customer agrees a new date, record it. The card shows "Originally promised 3 Jan, renegotiated to 22 Jan", the history keeps who changed it and why, and the promise is judged against the new date.
- **Status at a glance:** the collapsed **Customer promises** panel shows the worst status, e.g. "2 at risk", without opening it.
- **Ask PromiseKeeper:** on an at-risk or broken promise, one click opens Rovo with the PromiseKeeper agent and asks it to draft an honest update for that customer.
- **Warning on the delivering work:** "This work carries 2 customer promises", shown on the epic and on every story under it.
- **Promise Ledger** (Apps → Promise Ledger): every promise, filterable by customer and status, a per-customer on-time rate, and a sample-data loader.
- **Rovo agent** ("PromiseKeeper"): "What have we promised Acme?", "What's at risk this month?", "Draft an honest update for Kalahari Bank.", "Kalahari agreed 12 January, renegotiate it." Drafts never invent dates, only mention the promised date, and leave out internal details.
- **MCP tools:** the same read actions are exposed through `rovo:mcp`, so Claude, Cursor or a CI pipeline can ask "is anything we promised at risk?"

All data stays in Forge storage. No external services.

## Deploy (first time)

```bash
cd promisekeeper
npm install
forge register          # gives the app your own id; name it PromiseKeeper
forge lint
forge deploy
forge install           # choose Jira and your demo site (the one from `forge site provision`)
```

If `forge lint` or `forge deploy` asks about Rovo app metadata (`app.rovo`), accept what it proposes, or run `forge lint --fix`.

While developing, `forge tunnel` reloads changes without redeploying.

## Try it in 5 minutes

1. In Jira, open **Apps → Promise Ledger → Setup and sample data**, enter a project key (for example `PLAT`) and click **Load sample data**. You get four tasks and four promises: on track, at risk, broken and kept.
2. Open any of those tasks. The **Customer promises** panel on the right shows the promise and its evidence.
3. Change the task's due date to a later date, then click **Refresh** in the panel (or wait a few seconds). The promise turns **At risk**, and an internal comment @mentions you.
4. On that promise, click **Renegotiate**, pick a later date and save. It shows "Originally promised …, renegotiated to …" and turns **On track**.
5. In Rovo chat, pick the **PromiseKeeper** agent and ask "Which customer promises are at risk this month?"

If you can't edit Due date in step 3, your project's edit screen doesn't include it. Move the task to a later sprint instead, or add Due date to the screen in the project settings.

## Demo data for a realistic flow

`npm run seed` builds the data the demo video uses: in `PLAT`, Sprint 14 (active), Sprint 15, release v2.4, and three epics with stories; in a Jira Service Management project `SUP`, three customer requests. It is safe to run twice. Copy `.env.example` to `.env` and fill in your site, email and API token first. It prints the three promises to log from each request's **Customer promises** panel.

## The demo flow (with a real epic)

1. On a Jira Service Management request from "Acme Logistics", log a promise: "Bulk CSV export", due in 10 days, delivered by epic `PLAT-1`.
2. Open a story under `PLAT-1` and move it to next sprint.
3. Within seconds:
   - the promise turns **At risk**, with the reason
   - the request gets an internal comment @mentioning the account manager
   - the epic gets a comment telling the engineer which customer is affected
4. Ask the PromiseKeeper agent: "Draft an honest update for Acme Logistics."

## Tests

```bash
npm test           # 24 unit tests for the promise engine
npm run test:sim   # end-to-end scenario against a simulated Jira and Forge storage
npm run check      # both
```

## Project layout

```
manifest.yml               modules: issue context panel, global page, triggers, hourly check, Rovo agent + actions, rovo:mcp
src/engine/evaluate.js     the forecast and status engine (pure, unit-tested)
src/engine/dates.js        calendar-date helpers
src/service.js             create, re-check, notify, ledger, sample data
src/jira.js                Jira REST calls; finds the site's Sprint and Flagged fields
src/store.js               Forge KVS storage and per-issue index
src/notify.js              internal comment content (ADF)
src/triggers.js            issue, sprint, version and hourly handlers (plus the daily due-soon reminder)
src/panelStatus.js         worst status on the collapsed "Customer promises" panel
src/actions.js             Rovo actions (also MCP tools)
src/resolvers.js           UI resolvers
src/frontend/issue.jsx     "Customer promises" panel on every issue
src/frontend/ledger.jsx    Promise Ledger page
src/frontend/shared.jsx    promise card (renegotiate, Ask PromiseKeeper, history)
scripts/seed-demo.mjs      realistic demo data (npm run seed)
static/icons/              agent icon
```

## Limits worth knowing

- One delivering issue per promise. Use an epic when several stories deliver it.
- Version release dates and sprint dates are re-checked on sprint and version events, and hourly.
- On Jira Service Management requests, comments are posted as internal notes. Customers never see PromiseKeeper's comments.

## Privacy and terms

PromiseKeeper keeps all its data in Forge storage on your Atlassian site and makes no outside calls. See the [privacy policy](docs/privacy.md) and [terms of service](docs/terms.md).

## License

[MIT](LICENSE) © 2026 Bonginkosi Fuyana. Built for Atlassian Codegeist 2026.
