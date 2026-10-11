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
- `plugin/.app.json` may reference the verified shared ASDK App used by the private Plugin factory.
- Progress-specific MCP implementation remains outside the Plugin package at `workspace.sasanoha.dev/apps/progress/mcp`.

## Event model

A run has a stable `runId`, title, status, percentage, phase, optional next
step, timestamps, and an ordered event list.

Event kinds are intentionally semantic rather than low-level telemetry:

- `phase`
- `source`
- `process`
- `action`
- `finding`
- `decision`
- `status`

Source kinds are `web`, `github`, `workspace`, `file`, and `other`.

Each event combines structured state with concise user-facing language:

- `summary` is a short natural sentence suitable for direct Timeline display.
- `detail` is optional concise technical context.
- `source` and `process` keep reusable machine-readable fields.
- `phase`, `percent`, and `next` keep the run position stable.

This preserves the conversational progress style without storing private chain-of-thought.

## Workspace process integration

Workspace App / Development Toolkit process execution and Progress use one correlation model instead of parallel state machines.

```text
process.exec / workspace_node_execute / workspace_powershell_execute
  -> requestId (+ durable taskId when present)
  -> process.list / process.status / process.cancel
  -> progress.process
  -> ProgressDurableObject timeline
```

`progress.process` stores the publishable process snapshot: requestId, optional taskId/PID, executable, exact argument array, process status, exit code/signal, stdout, and stderr. The Progress App does not execute the child process itself; workspace-core remains the execution authority and Progress remains the durable observability surface.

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

## Conversation-bound timeline UI

The Durable Object can contain runs from multiple conversations. The UI must
not interpret the latest globally updated run as the current conversation's run.
After `progress.start`, open the UI with `progress.open({ runId })`, preserving
that explicit selection for polling, manual refresh, and reconnect.
Calling `progress.open` without `runId` deliberately yields an unselected view;
`progress.current` without `runId` remains a legacy, global diagnostic read only.
Existing runs are preserved without a storage migration.

Timeline updates preserve existing event DOM nodes. New events are prepended
without replacing expanded decision/reasoning `<details>` elements, so polling
does not close an open disclosure.

Progress uses the verified shared ASDK dependency when the Development Toolkit
gateway can reach the Progress backend. A separate Progress App identity is not required
for ordinary private Plugin creation. The release gate is instead:

1. deployed `/apps/progress/mcp` backend,
2. Development Toolkit gateway/registry reachability,
3. verified shared ASDK binding,
4. package validation and USER/PRIVATE Plugin release readback,
5. fresh normal-Chat E2E.

No App ID is guessed or preallocated.
