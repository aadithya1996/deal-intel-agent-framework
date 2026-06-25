# Setup Guide

## Quick start (no API keys)

The demo runs fully offline with **simulated** agents and fixture timelines.

**You need two terminals** — the Manager Console is a separate Vite frontend from the Express API:

```bash
npm install

# Terminal 1 — API (port 4000)
npm run server

# Terminal 2 — UI (port 5173)
npm run dev
```

Then open **http://localhost:5173/manager.html** (not port 4000 — that is API-only).

If you see `ERR_CONNECTION_REFUSED`, the Vite dev server in terminal 2 is not running.

1. Advance the timeline slider on the Manager Console.
2. When an alert appears in **Action Queue**, open the **Compose Drawer**.
3. **Approve**, **Route to rep**, or **Dismiss** — the HITL pipeline resumes and post-approval events appear in **Audit**.

---

## Environment variables

Copy the example file and edit as needed:

```bash
cp .env.example .env
```

| Variable | Required? | Default | Purpose |
|----------|-----------|---------|---------|
| `OPENAI_API_KEY` | Only for live LLM | — | Real OpenAI calls (`gpt-4o-mini`) |
| `LLM_MODE` | No | `simulated` | `simulated` = fixtures/mocks; `live` = real OpenAI |
| `PORT` | No | `4000` | Backend API port |
| `OPENAI_MODEL` | No | `gpt-4o-mini` | Model for agent calls |
| `LANGSMITH_API_KEY` | No | — | Optional tracing only |
| `LANGSMITH_PROJECT` | No | `deal-intelligence-demo` | LangSmith project name |
| `LIVE_LANE_ENABLED` | No | `true` | Set `false` to disable `POST /api/demo/run-live-lane` |

Check runtime config:

```bash
curl http://localhost:4000/api/health
```

---

## What you do **not** need

### LangGraph API key

**LangGraph is not a hosted API** — there is no LangGraph API key to provide.

The live lane runs on **`@langchain/langgraph`** (JavaScript) with **`SqliteSaver`** checkpoints in the same SQLite database as the demo.

---

## LangGraph live lane

The agent graph is a real `StateGraph` (not a hand-rolled simulation):

```
gather → slippage_detector ∥ rep_action_auditor → calibration_critic
  → feedback_composer → emit_recommendation → hitl_gate (interrupt)
  → gated_write | post_hitl_finalize
```

Trigger from the Manager Console **Live Lane** tab (streams node progress in the UI), or via API:

```bash
curl -X POST http://localhost:4000/api/demo/run-live-lane \
  -H 'Content-Type: application/json' \
  -d '{"deal_id":"deal-acme-corp"}'
```

Or stream progress over SSE:

```bash
curl -N "http://localhost:4000/api/demo/run-live-lane/stream?deal_id=deal-acme-corp"
```

After manager approval in the UI, resume uses `Command({ resume })` against the saved `thread_id`.

Check engine status:

```bash
curl http://localhost:4000/api/health
# → langgraph: { engine, checkpointer, checkpointer_ready }
```

Timeline slider replay still uses pre-seeded fixture events for alerts; **`POST /api/demo/run-live-lane`** is the path that runs the real LangGraph graph on demand.

---

## Enabling live OpenAI agents

1. Add your key to `.env`:

   ```
   OPENAI_API_KEY=sk-...
   LLM_MODE=live
   ```

2. Restart the server.

3. Optionally trigger the live lane on demand:

   ```bash
   curl -X POST http://localhost:4000/api/demo/run-live-lane \
     -H 'Content-Type: application/json' \
     -d '{"deal_id":"deal-acme-corp"}'
   ```

Without `LLM_MODE=live`, the same endpoint uses deterministic fixture output from `packages/fixtures/llm/live-lane-acme-priya.json`.

---

## Demo data builder

Rebuild fixture timelines:

```bash
curl -X POST http://localhost:4000/api/demo/build \
  -H 'Content-Type: application/json' \
  -d '{"deal_id":"deal-acme-corp","narrative":"infosec_stall_loss"}'
```

---

## HITL flow (manager console)

```
Timeline advance → alert_raised + recommendation_made
  → agent_checkpoints (awaiting_approval)
  → Manager Compose Drawer (Approve | Dismiss | Route to rep)
  → POST /api/manager/inbox/:id/action
  → manager_feedback + email_sent (on approve)
```

Docs: `GET /api/demo/hitl-flow` or open `architecture.html`.
