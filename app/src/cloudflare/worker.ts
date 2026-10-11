import { createMcpHandler } from "@modelcontextprotocol/server";

import uiHtml from "../../dist/ui/mcp-app.html";
import type { ProgressRun } from "../shared/types.js";
import { createProgressServer } from "../server/server.js";
import { MemoryProgressStore } from "../server/store.js";

interface Env {
  PROGRESS_STATE: DurableObjectNamespace;
}

const stateKey = "progress-runs";
const durableObjectName = "global";

/**
 * Progress state owner.
 *
 * All MCP calls are funneled through one Durable Object so writes from separate
 * ChatGPT tool calls converge on the same persisted timeline instead of relying
 * on a Worker isolate remaining warm.
 */
export class ProgressDurableObject {
  // Serialize read/modify/write cycles so concurrent UI submissions and model
  // acknowledgements cannot overwrite each other's Durable Object snapshots.
  #pending: Promise<void> = Promise.resolve();

  constructor(private readonly state: DurableObjectState) {}

  fetch(request: Request): Promise<Response> {
    const operation = this.#pending.then(async () => {
      const snapshot =
        (await this.state.storage.get<ProgressRun[]>(stateKey)) ?? [];
      const store = new MemoryProgressStore(50, 500, snapshot);
      const handler = createMcpHandler(() => createProgressServer(store, uiHtml));
      try {
        return await handler.fetch(request);
      } finally {
        await this.state.storage.put(stateKey, store.snapshot());
      }
    });
    this.#pending = operation.then(() => {}, () => {});
    return operation;
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/health") {
      return Response.json({
        ok: true,
        service: "chatgpt-progress-app",
      });
    }

    if (url.pathname !== "/mcp") {
      return new Response("Not found", { status: 404 });
    }

    const id = env.PROGRESS_STATE.idFromName(durableObjectName);
    const stub = env.PROGRESS_STATE.get(id);
    return await stub.fetch(request);
  },
} satisfies ExportedHandler<Env>;
