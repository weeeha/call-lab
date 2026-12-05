import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import { loadCall, loadCalls, loadEvals } from "./server/data";

const DATA = path.resolve(__dirname, "../data");

// The recorded calls and eval runs are JSON files the agent writes; this serves them, read fresh on every request.
function callData(): Plugin {
  return {
    name: "call-data",
    configureServer: (server) => { server.middlewares.use("/api", serveData); },
    configurePreviewServer: (server) => { server.middlewares.use("/api", serveData); },
  };
}

function serveData(req: IncomingMessage, res: ServerResponse) {
        const url = req.url ?? "/";
        let body: unknown;
        res.setHeader("content-type", "application/json");
        try {
          const one = url.match(/^\/calls\/([\w-]+)$/);
          if (url === "/calls") body = loadCalls(path.join(DATA, "calls"), path.resolve(__dirname, "../agent/scenarios.json"));
          else if (one) body = loadCall(path.join(DATA, "calls"), one[1]);
          else if (url === "/evals") body = loadEvals(path.join(DATA, "evals"));
        } catch (e) {
          res.statusCode = 500;
          res.end(JSON.stringify({ error: e instanceof Error ? e.message : String(e) }));
          return;
        }
        if (body === undefined || body === null) {
          res.statusCode = 404;
          res.end(JSON.stringify({ error: `nothing at /api${url}` }));
        } else res.end(JSON.stringify(body));
}

export default defineConfig({ plugins: [react(), tailwindcss(), callData()] });
