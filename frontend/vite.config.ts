import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { dirname, resolve } from "node:path";
import { fileURLToPath, URL } from "node:url";
import { loadEnv } from "vite";
import { defineConfig } from "vitest/config";

const frontendRoot = dirname(fileURLToPath(import.meta.url));
const workspaceRoot = resolve(frontendRoot, "..");

function resolveDevApiTarget(mode: string) {
  const env = loadEnv(mode, workspaceRoot, "");
  if (env.VITE_DEV_API_TARGET) return env.VITE_DEV_API_TARGET;

  const configuredHost = env.API_HOST?.trim();
  const host =
    configuredHost && configuredHost !== "0.0.0.0"
      ? configuredHost
      : "127.0.0.1";
  const port = env.API_PORT || env.PORT || "13001";
  return `http://${host}:${port}`;
}

export default defineConfig(({ mode }) => ({
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes("node_modules")) return undefined;
          if (id.includes("echarts") || id.includes("zrender")) return "echarts";
          if (id.includes("mammoth")) return "docx-preview";
          if (id.includes("marked") || id.includes("dompurify")) return "markdown-preview";
          if (
            id.includes("@heroui") ||
            id.includes("@react-aria") ||
            id.includes("@react-stately") ||
            id.includes("@internationalized")
          ) {
            return "heroui";
          }
          if (id.includes("framer-motion") || id.includes("motion-dom") || id.includes("motion-utils")) {
            return "motion";
          }
          if (id.includes("reicon-react")) return "icons";
          return undefined;
        },
      },
    },
  },
  envDir: workspaceRoot,
  envPrefix: ["VITE_", "NEXT_PUBLIC_"],
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  server: {
    host: "127.0.0.1",
    port: 13000,
    proxy: {
      "/api": {
        changeOrigin: true,
        target: resolveDevApiTarget(mode),
      },
    },
  },
  test: {
    environment: "jsdom",
    include: ["src/**/*.test.{ts,tsx}"],
    setupFiles: "./src/test/setup.ts",
  },
}));
