import { createMcpHandler } from "@modelcontextprotocol/server";

import uiHtml from "../../dist/ui/mcp-app.html";
import type { ProgressRun } from "../shared/types.js";
import { createProgressServer } from "../server/server.js";
import { MemoryProgressStore } from "../server/store.js";
import { D1ProgressStore, importLegacySnapshot, validateLegacySnapshot } from "./d1-store.js";

interface Env {
  PROGRESS_STATE: DurableObjectNamespace;
  PROGRESS_DB?: D1Database;
  PROGRESS_BACKEND?: "legacy" | "migrate" | "d1" | "legacy-recovery";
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
  // Read/modify/write must be serialized across simultaneous MCP requests.
  #pending: Promise<void> = Promise.resolve();
  #store: MemoryProgressStore | undefined;
  #frozen: boolean | undefined;

  constructor(private readonly state: DurableObjectState, private readonly env: Env) {}

  async #loadStore(): Promise<MemoryProgressStore> {
    if (!this.#store) {
      const snapshot = (await this.state.storage.get<ProgressRun[]>(stateKey)) ?? [];
      this.#store = new MemoryProgressStore(50, 500, snapshot);
    }
    return this.#store;
  }

  fetch(request: Request): Promise<Response> {
    const operation = this.#pending.then(async () => {
      // The same DO instance can serve subsequent reads without storage I/O.
      // A restarted instance restores its last committed snapshot as before.
      const store = await this.#loadStore();
      if (new URL(request.url).pathname === "/__progress_v2_migrate") {
        if (request.method !== "POST" || this.env.PROGRESS_BACKEND !== "migrate" || !this.env.PROGRESS_DB) return new Response("Not available",{status:404});
        // This path is only reached by the Worker service binding, never by a public route.
        // Freeze before importing; a crash cannot permit concurrent legacy writes.
        const source = (await this.state.storage.get<ProgressRun[]>(stateKey)) ?? [];
        validateLegacySnapshot(source);
        await this.state.storage.put("progress-v2-frozen", true);
        this.#frozen = true;
        await importLegacySnapshot(this.env.PROGRESS_DB,source);
        return Response.json({ok:true});
      }
      // Explicit recovery deployment only, before D1 is ever marked writable.
      if (new URL(request.url).pathname === "/__progress_v2_recover") {
        if (request.method !== "POST" || this.env.PROGRESS_BACKEND !== "legacy-recovery" || !this.env.PROGRESS_DB) return new Response("Not available",{status:404});
        const ready=await this.env.PROGRESS_DB.prepare("SELECT value FROM progress_meta WHERE key='migration'").first<{value:string}>();
        if(ready?.value==="ready")return new Response("D1 already authoritative",{status:409});
        this.#frozen ??= (await this.state.storage.get<boolean>("progress-v2-frozen")) ?? false;
        if(this.#frozen)await this.state.storage.put("progress-v2-frozen",false);
        this.#frozen=false;
        return Response.json({ok:true});
      }
      this.#frozen ??= (await this.state.storage.get<boolean>("progress-v2-frozen")) ?? false;
      if (this.#frozen) return new Response("Legacy progress writer frozen; reconcile migration",{status:503});
      const handler = createMcpHandler(() => createProgressServer(store, uiHtml));
      try {
        return await handler.fetch(request);
      } finally {
        // progress.current, progress.open, MCP initialization, and duplicate
        // mutation requests no longer produce a billed storage write.
        if (store.hasChanges) {
          try {
            await this.state.storage.put(stateKey, store.snapshot());
            store.markPersisted();
          } catch (error) {
            // Never serve uncommitted in-memory state after a failed write.
            this.#store = undefined;
            throw error;
          }
        }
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

    if (env.PROGRESS_BACKEND === "migrate" || env.PROGRESS_BACKEND === "d1") {
      if (!env.PROGRESS_DB) return new Response("Progress D1 binding missing",{status:503});
      const db = env.PROGRESS_DB;
      let ready = await db.prepare("SELECT value FROM progress_meta WHERE key='migration'").first<{value:string}>();
      if (ready?.value !== "ready" && env.PROGRESS_BACKEND === "migrate") {
        const stub = env.PROGRESS_STATE.get(env.PROGRESS_STATE.idFromName(durableObjectName));
        const migrated = await stub.fetch(new Request("https://progress.internal/__progress_v2_migrate",{method:"POST"}));
        if (!migrated.ok) return new Response("Progress migration incomplete",{status:503});
        ready = await db.prepare("SELECT value FROM progress_meta WHERE key='migration'").first<{value:string}>();
      }
      if (ready?.value !== "ready") return new Response("Progress migration not verified",{status:503});
      // Steady-state requests never invoke a Durable Object.
      return createMcpHandler(()=>createProgressServer(new D1ProgressStore(db),uiHtml)).fetch(request);
    }
    const id = env.PROGRESS_STATE.idFromName(durableObjectName);
    const stub=env.PROGRESS_STATE.get(id);
    if(env.PROGRESS_BACKEND==="legacy-recovery"){
      const response=await stub.fetch(new Request("https://progress.internal/__progress_v2_recover",{method:"POST"}));
      if(!response.ok)return response;
    }
    return stub.fetch(request);
  },
} satisfies ExportedHandler<Env>;
