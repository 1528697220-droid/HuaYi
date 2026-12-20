import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const host = process.env.TAURI_DEV_HOST;

function installProviderProxyMiddleware(server) {
  server.middlewares.use("/__provider_proxy", async (req, res) => {
    try {
      res.setHeader("access-control-allow-origin", "*");
      res.setHeader("access-control-allow-methods", "GET,POST,PUT,PATCH,DELETE,OPTIONS");
      res.setHeader("access-control-allow-headers", "*");
      if (req.method === "OPTIONS") {
        res.statusCode = 204;
        res.end();
        return;
      }

      const rawUrl = new URL(req.url || "", "http://127.0.0.1");
      const targetUrl = rawUrl.searchParams.get("url");
      if (!targetUrl || !/^https?:\/\//u.test(targetUrl)) {
        res.statusCode = 400;
        res.end("Missing provider proxy url");
        return;
      }

      const chunks = [];
      for await (const chunk of req) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      const body = chunks.length > 0 ? Buffer.concat(chunks) : undefined;
      const headers = new Headers();
      for (const [key, value] of Object.entries(req.headers)) {
        if (!value) continue;
        const lowerKey = key.toLowerCase();
        if (["host", "origin", "referer", "content-length", "connection"].includes(lowerKey)) continue;
        headers.set(key, Array.isArray(value) ? value.join(", ") : value);
      }

      const upstream = await fetch(targetUrl, {
        method: req.method,
        headers,
        body: req.method === "GET" || req.method === "HEAD" ? undefined : body,
      });

      res.statusCode = upstream.status;
      upstream.headers.forEach((value, key) => {
        if (["content-encoding", "content-length", "transfer-encoding"].includes(key.toLowerCase())) return;
        res.setHeader(key, value);
      });
      const responseBody = Buffer.from(await upstream.arrayBuffer());
      res.end(responseBody);
    } catch (error) {
      res.statusCode = 502;
      res.setHeader("content-type", "text/plain; charset=utf-8");
      res.end(error instanceof Error ? error.message : String(error));
    }
  });
}

function installRunApiProxyMiddleware(server) {
  server.middlewares.use("/__runapi_proxy", async (req, res) => {
    try {
      res.setHeader("access-control-allow-origin", "*");
      res.setHeader("access-control-allow-methods", "GET,POST,PUT,PATCH,DELETE,OPTIONS");
      res.setHeader("access-control-allow-headers", "*");
      if (req.method === "OPTIONS") {
        res.statusCode = 204;
        res.end();
        return;
      }

      const requestPath = (req.url || "").replace(/^\/__runapi_proxy/u, "") || "/";
      const rawUrl = new URL(requestPath, "https://runapi.co");
      const targetUrl = new URL(rawUrl.pathname + rawUrl.search, "https://runapi.co");
      const chunks = [];
      for await (const chunk of req) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      const body = chunks.length > 0 ? Buffer.concat(chunks) : undefined;
      const headers = new Headers();
      for (const [key, value] of Object.entries(req.headers)) {
        if (!value) continue;
        const lowerKey = key.toLowerCase();
        if (["host", "origin", "referer", "content-length", "connection"].includes(lowerKey)) continue;
        headers.set(key, Array.isArray(value) ? value.join(", ") : value);
      }

      const upstream = await fetch(targetUrl, {
        method: req.method,
        headers,
        body: req.method === "GET" || req.method === "HEAD" ? undefined : body,
      });

      res.statusCode = upstream.status;
      upstream.headers.forEach((value, key) => {
        if (["content-encoding", "content-length", "transfer-encoding"].includes(key.toLowerCase())) return;
        res.setHeader(key, value);
      });
      const responseBody = Buffer.from(await upstream.arrayBuffer());
      res.end(responseBody);
    } catch (error) {
      res.statusCode = 502;
      res.setHeader("content-type", "text/plain; charset=utf-8");
      res.end(error instanceof Error ? error.message : String(error));
    }
  });
}

function providerProxyPlugin() {
  return {
    name: "suifeng-provider-proxy",
    configureServer(server) {
      installProviderProxyMiddleware(server);
      installRunApiProxyMiddleware(server);
    },
    configurePreviewServer(server) {
      installProviderProxyMiddleware(server);
      installRunApiProxyMiddleware(server);
    },
  };
}

export default defineConfig({
  plugins: [react(), providerProxyPlugin()],

  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },

  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || "127.0.0.1",
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      ignored: ["**/src-tauri/**"],
    },
  },
});
