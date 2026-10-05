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

The domain contract remains behind `ProgressStore`.

- Node/local execution uses `MemoryProgressStore`.
- Cloudflare production execution restores the store from a named Durable Object
  and writes the snapshot back after each MCP request.
- The public MCP contract does not depend on the persistence adapter.

The first production state owner is `ProgressDurableObject`. It keeps the
Progress timeline independent from the Workspace App runtime and survives Worker
isolate replacement.

## Hosting

The public Progress surface is namespaced below the existing Workspace hostname:

```text
https://workspace.sasanoha.dev/apps/progress
https://workspace.sasanoha.dev/apps/progress/mcp
```

The Progress App still owns a separate repository, Worker service, App identity,
event contract, and Durable Object state. `workspace-app` acts only as the
authenticated host/path router.

```text
ChatGPT
  -> workspace.sasanoha.dev/apps/progress/mcp
  -> workspace-app
  -> Cloudflare service binding PROGRESS_APP
  -> chatgpt-progress-app Worker
  -> ProgressDurableObject
```

The internal Progress Worker has `workers_dev = false` and no public route.
This keeps the externally visible domain fixed to `workspace.sasanoha.dev`
without merging Progress backend responsibility into Workspace App.

## Hosting and public route

Progress runs as an independent Cloudflare Worker named
`chatgpt-progress-app`. The Worker has no public workers.dev route.

The only public surface is owned by Workspace App:

```text
https://workspace.sasanoha.dev/apps/progress/
https://workspace.sasanoha.dev/apps/progress/mcp
https://workspace.sasanoha.dev/apps/progress/health
```

Workspace App forwards only `/apps/progress/*` to the internal Worker through a
Cloudflare service binding. Existing `/mcp`, Workspace authentication, and
workspace-core bindings remain independent.

Progress state is persisted by a Durable Object so separate ChatGPT tool calls
share the same timeline across Worker isolate restarts.

App identity binding and Plugin release remain gated on registering the deployed
`/apps/progress/mcp` endpoint in ChatGPT Developer mode and observing the real
App ID. No App ID is guessed or preallocated.
