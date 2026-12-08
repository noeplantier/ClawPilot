const setupHealthEndpoints = require("./health-endpoints");

/** Optional, loopback-only Vite server readiness endpoints for local diagnostics. */
function ViteDevelopmentHealthPlugin() {
  const startedAt = Date.now();
  const status = { ready: false, watcherError: null };

  return {
    name: "plantier-vite-development-health",
    configureServer(server) {
      status.ready = true;
      server.watcher.on("error", (error) => {
        status.watcherError = error instanceof Error ? error.message : String(error);
      });
      setupHealthEndpoints(server, { startedAt, status });
    },
  };
}

module.exports = ViteDevelopmentHealthPlugin;
