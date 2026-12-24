import { cpSync, createReadStream, existsSync, statSync } from "node:fs";
import path from "node:path";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vitest/config";

export default defineConfig(({ mode }) => {
  const isSnapshot = mode === "snapshot";
  const outDir = isSnapshot ? "dist" : "assets";
  const snapshotDir = path.resolve("snapshot");

  return {
    plugins: [
      react(),
      tailwindcss(),
      ...(isSnapshot
        ? [
            {
              name: "snapshot-static-assets",
              configureServer(server: {
                middlewares: {
                  use: (
                    prefix: string,
                    handler: (
                      req: { url?: string },
                      res: {
                        statusCode: number;
                        setHeader: (k: string, v: string) => void;
                        end: (b?: string) => void;
                      },
                      next: () => void,
                    ) => void,
                  ) => void;
                };
              }) {
                server.middlewares.use("/snapshot", (req, res, next) => {
                  const raw = (req.url || "").split("?")[0];
                  const target = path.resolve(snapshotDir, "." + raw);
                  if (!target.startsWith(snapshotDir) || !existsSync(target) || statSync(target).isDirectory()) {
                    next();
                    return;
                  }
                  res.statusCode = 200;
                  res.setHeader("Content-Type", "application/json; charset=utf-8");
                  createReadStream(target).pipe(res as unknown as NodeJS.WritableStream);
                });
              },
              closeBundle() {
                const indexFile = path.resolve(outDir, "index.html");
                const notFoundFile = path.resolve(outDir, "404.html");
                if (existsSync(indexFile)) {
                  cpSync(indexFile, notFoundFile);
                }
                if (existsSync(snapshotDir)) {
                  cpSync(snapshotDir, path.resolve(outDir, "snapshot"), { recursive: true });
                }
              },
            },
          ]
        : []),
    ],
    define: {
      "import.meta.env.VITE_SNAPSHOT_MODE": JSON.stringify(isSnapshot ? "true" : "false"),
    },
    build: {
      outDir,
      emptyOutDir: true,
      assetsDir: "assets",
    },
    server: {
      port: 5173,
      proxy: {
        "/api": "http://127.0.0.1:8080",
        "/admin": "http://127.0.0.1:8080",
      },
    },
    preview: {
      port: 4173,
    },
    test: {
      include: ["tests/**/*.test.ts"],
    },
  };
});
