import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { createMcpExpressApp } from "@modelcontextprotocol/express";
import { NodeStreamableHTTPServerTransport } from "@modelcontextprotocol/node";
import cors from "cors";
import type { Request, Response } from "express";
import { createProgressServer } from "./server.js";
import { MemoryProgressStore } from "./store.js";

const store = new MemoryProgressStore();
const currentFile = fileURLToPath(import.meta.url);
const uiPath = path.resolve(path.dirname(currentFile), "../../ui/mcp-app.html");
const uiHtml = await fs.readFile(uiPath, "utf8");

async function startStdio(): Promise<void> {
  await createProgressServer(store, uiHtml).connect(new StdioServerTransport());
}

async function startHttp(): Promise<void> {
  const port = Number.parseInt(process.env.PORT ?? "3001", 10);
  const app = createMcpExpressApp({ host: "0.0.0.0" });
  app.use(cors());

  app.all("/mcp", async (req: Request, res: Response) => {
    const server = createProgressServer(store, uiHtml);
    const transport = new NodeStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    });

    res.on("close", () => {
      transport.close().catch(() => {});
      server.close().catch(() => {});
    });

    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (error) {
      console.error("Progress MCP error:", error);
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: "2.0",
          error: { code: -32603, message: "Internal server error" },
          id: null,
        });
      }
    }
  });

  const httpServer = app.listen(port, (error?: Error) => {
    if (error) {
      console.error("Progress MCP failed to start:", error);
      process.exitCode = 1;
      return;
    }
    console.log(`Progress MCP listening on http://localhost:${port}/mcp`);
  });

  const shutdown = () => {
    httpServer.close(() => process.exit(0));
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

if (process.argv.includes("--stdio")) {
  await startStdio();
} else {
  await startHttp();
}
