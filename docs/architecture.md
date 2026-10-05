# Architecture

## Purpose

Progress Plugin provides an independent observability surface for publishable
ChatGPT work activity. It is not a proxy for Web, GitHub, Workspace, or other
tools and it does not expose private chain-of-thought.

```text
ChatGPT
  ├─ Web
  ├─ GitHub
  ├─ Workspace
  └─ other tools
       |
       | explicit compact progress events
       v
Progress App
  ├─ progress.start
  ├─ progress.event
  ├─ progress.source
  ├─ progress.current
  ├─ progress.finish
  └─ progress.open / thread UI
       ^
       |
thin Progress Plugin
  ├─ plugin.json
  ├─ .app.json
  └─ Skill
```

## Repository boundary

- `plugin/` is the package intended for Plugin Creator.
- `app/` is the separately hosted MCP App source.
- `plugin/mcp.json` and `plugin/.mcp.json` are forbidden.
- `plugin/.app.json` stays empty until a real Progress App identity is observed.

## Event model

A run has a stable `runId`, title, status, percentage, phase, optional next
step, timestamps, and an ordered event list.

Event kinds are intentionally semantic rather than low-level telemetry:

- `phase`
- `source`
- `action`
- `finding`
- `decision`
- `status`

Source kinds are `web`, `github`, `workspace`, `file`, and `other`.

## Storage

The first implementation uses an in-memory `ProgressStore` so the contract and
UI can be validated without choosing a deployment platform prematurely.

The store is an interface. Sites or another hosted runtime can later provide a
persistent implementation without changing the MCP tool contract.

## Hosting gate

Source implementation and local validation can proceed now. Final deployment,
App identity binding, Plugin release, and normal-Chat E2E remain gated on a real
Progress App provisioning surface.

Sites is the preferred first hosting candidate. A self-hosted deployment remains
an option only if Sites cannot satisfy the required MCP App behavior.
