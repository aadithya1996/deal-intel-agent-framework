# Deal Intel Agent Framework

Multi-agent deal intelligence framework for B2B sales teams. LangGraph-powered live lane with human-in-the-loop (HITL) approval, timeline replay, stakeholder relationship graph, and agent evaluation harness.

## Features

- **LangGraph live lane** — gather → slippage detection → rep audit → critic → composer → HITL gate
- **Manager Console** — timeline replay, action queue, compose drawer (approve / route / dismiss)
- **Relationship graph** — D3 force-directed stakeholder map with sentiment and engagement signals
- **Agent evals** — golden assertions, pipeline checks, and optional LLM judge
- **Offline-first demo** — runs without API keys using fixtures and simulated agents

## Quick start

```bash
npm install

# Terminal 1 — API (port 4000)
npm run server

# Terminal 2 — UI (port 5173)
npm run dev
```

Open **http://localhost:5173/manager.html**

See [SETUP.md](./SETUP.md) for environment variables, live LLM mode, and API details.  
See [architecture.html](./architecture.html) for system design.

## Scripts

| Command | Description |
|---------|-------------|
| `npm run server` | Start Express API |
| `npm run dev` | Start Vite frontend |
| `npm run build` | Production build |
| `npm run eval:agents` | Run agent evaluation suite |
| `npm run verify:demo` | Verify demo fixture catalog |

## Environment

Copy `.env.example` to `.env` and set `OPENAI_API_KEY` only if you want live LLM calls (`LLM_MODE=live`). The demo runs fully in simulated mode by default.

## License

MIT
