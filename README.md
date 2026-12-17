# Blogger Cannibalization MCP

Read-only MCP server for a public Blogger feed. It indexes posts in SQLite and exposes tools for article similarity and keyword cannibalization analysis.

## Configuration

Copy `.env.example` to `.env` if customization is needed. No Google, Blogger, or OpenAI API key is required for the public feed.

Required in production:
- `MCP_AUTH_TOKEN`: a random secret with at least 32 bytes. Configure it as a secret environment variable; never commit it or paste it into source code.
- `BLOG_URL`: the public Blogger blog to index.

The server intentionally refuses to start in production if the authentication token is missing or too short. Local development may omit the token.

## Run

```bash
npm install
npm test
npm run smoke
npm start
```

Health endpoint: `/healthz`
MCP endpoint: `/mcp`

The current MVP is single-blog and read-only. It defaults to `https://www.statesidemoney.com`. It does not yet provide per-customer identity, multi-blog discovery, tenant isolation, or SaaS subscription enforcement. Do not expose one shared instance as a multi-customer service.

## HTTP safeguards

- Bearer authentication is mandatory in production.
- Authentication comparison uses a constant-time comparison.
- MCP request bodies are limited to 1 MiB.
- Invalid JSON is rejected with HTTP 400; oversized bodies with HTTP 413.
- Only GET, POST, and DELETE are accepted on `/mcp`.
- The MCP tools are read-only; no Blogger write scope is requested.

## Deploy on Render

Use a separate Render Web Service for this standalone MCP. Do not repoint the existing SaaS service to this branch. Set `MCP_AUTH_TOKEN` as a secret in the new service's Environment settings before its first deploy. The value must contain at least 32 bytes. Keep the existing SaaS service and its branch unchanged.

The Render Free filesystem is ephemeral. The SQLite index can be rebuilt from the public Blogger feed after a restart, but the initial sync may take time. Use persistent storage or a managed database before relying on durable production indexing.
