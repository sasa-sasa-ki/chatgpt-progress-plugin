---
name: progress
description: Use Progress Plugin to record and display publishable work progress, sources, actions, findings, decision summaries, status, and next steps during long or tool-heavy ChatGPT work.
---

# Progress Plugin

Use this skill when an independent progress surface is useful, especially during
long research, Web browsing, GitHub implementation, Workspace work, file work,
or other multi-step tool use.

## Record

Record only information appropriate to show to the user:

- current phase and percentage
- concise work summary
- Web source URL/title or other source reference
- GitHub repository/path/action summary
- Workspace operation summary
- finding or result
- decision summary with an externally explainable reason
- status and next step

Never send private chain-of-thought, hidden reasoning, credentials, cookies,
tokens, secrets, or unnecessary private data to Progress.

## Flow

1. Call `progress.start` near the start of a multi-step run.
2. Call `progress.event` at meaningful milestones.
3. Call `progress.source` after a source materially informs the work.
4. Use `progress.current` when current state is requested.
5. Call `progress.finish` when the run completes, fails, or is cancelled.
6. Open `progress.open` when the user wants the thread-side timeline.

Do not log every trivial tool call. Prefer semantic milestones.

## External tools

Progress cannot assume passive observation of Web, GitHub, Workspace, or another
Plugin. After meaningful external work, explicitly report a compact event.

Progress is an observability side-channel, not a proxy. If it is unavailable,
continue the user's primary task normally.
