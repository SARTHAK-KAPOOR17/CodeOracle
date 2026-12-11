# CodeOracle — Faultline

> *Find the faultlines before they break.*

Faultline is a GitHub App that analyzes every pull request before it is merged: secret detection, static analysis, RAG-powered LLM review, a Bug Risk Score from git history, and auto-fixes verified by running the repo's own tests in an isolated sandbox.

- [Product requirements](docs/PRD.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Implementation plan](docs/IMPLEMENTATION_PLAN.md)
- [Design decisions](docs/DECISIONS.md)

## Local development

Prerequisites: Docker, Node 20+, Python 3.11+.

```bash
cp .env.example .env    # then fill MONGODB_URI, JWT_SECRET, INTERNAL_TOKEN (openssl rand -hex 32), GitHub App values
npm install
docker compose up --build
```

- Web: http://localhost:5173 · API: http://localhost:4000/api/health
- Analyzer and Redis are internal to the compose network.

Tests and lint:

```bash
npm run lint && npm test
cd services/analyzer && pip install -e ".[dev]" && ruff check . && pytest
```
