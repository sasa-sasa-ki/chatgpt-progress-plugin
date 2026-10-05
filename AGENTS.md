# AGENTS.md

## Project boundary

This repository contains two deliberately separated surfaces.

- `plugin/`: thin ChatGPT Progress Plugin package.
- `app/`: Progress MCP App server, event store, and interactive UI.

The Plugin package must never contain or declare `mcp.json` or `.mcp.json`.
It binds to a separately provisioned Progress App through `plugin/.app.json`.

## Invariants

- Do not record raw chain-of-thought or private reasoning.
- Record only publishable work events: phase, percentage, source, action, finding,
  decision summary, status, and next step.
- Keep Workspace App and Progress App identities independent.
- The only public hostname for Progress is `workspace.sasanoha.dev`; use `/apps/progress/*` for its public namespace.
- Do not release while `plugin/.app.json` is empty.
- Do not guess an App ID.
- Use workspace-ci for CI; do not add GitHub Actions.
- Keep TypeScript straightforward and maintainable.

## Local development

```powershell
npm run bootstrap
npm run verify
```

Bind a verified App identity only after it exists:

```powershell
npm run bind:app -- asdk_app_xxxxx
npm run check:plugin -- --release
```
