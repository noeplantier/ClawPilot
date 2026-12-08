import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import ViteDevelopmentHealthPlugin from "./plugins/health-check/vite-health-plugin.js";

const root = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, root, "");
  // Keep REACT_APP_BACKEND_URL as a compatibility fallback for existing Netlify environments.
  const backendUrl = env.VITE_BACKEND_URL || env.REACT_APP_BACKEND_URL || "";

  return {
    root,
    resolve: { alias: { "@": path.resolve(root, "src") } },
    define: {
      "process.env.REACT_APP_BACKEND_URL": JSON.stringify(backendUrl),
    },
    server: { host: "127.0.0.1", port: 3000, strictPort: true },
    preview: { host: "127.0.0.1", port: 4173, strictPort: true },
    build: { outDir: "build", assetsDir: "static", emptyOutDir: true },
    plugins: [
      react(),
      ...(env.ENABLE_HEALTH_CHECK === "true" ? [ViteDevelopmentHealthPlugin()] : []),
      {
        name: "plantier-index-template-compatibility",
        transformIndexHtml(html) {
          return html
            .replaceAll("%PUBLIC_URL%", "")
            .replaceAll("%REACT_APP_BACKEND_URL%", backendUrl.replaceAll("&", "&amp;").replaceAll('"', "&quot;"));
        },
      },
    ],
  };
});
