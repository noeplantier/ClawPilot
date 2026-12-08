const os = require("os");

/**
 * Install optional local Vite dev-server health routes.
 * These report server/watcher readiness; Vite's compiler diagnostics remain in its terminal and browser overlay.
 */
function setupHealthEndpoints(server, health) {
  if (!server?.middlewares?.use) {
    console.warn("[Health Check] Vite middleware is unavailable; skipping health endpoints");
    return;
  }

  server.middlewares.use((req, res, next) => {
    const pathname = new URL(req.url || "/", "http://127.0.0.1").pathname;
    const { startedAt, status } = health;
    const uptime = Date.now() - startedAt;
    const ready = status.ready && !status.watcherError;
    const memory = process.memoryUsage();
    const json = (value, code = 200) => {
      res.statusCode = code;
      res.setHeader("content-type", "application/json; charset=utf-8");
      res.setHeader("cache-control", "no-store");
      res.end(JSON.stringify(value));
    };

    if (pathname === "/health/live") {
      return json({ alive: true, timestamp: new Date().toISOString() });
    }
    if (pathname === "/health/simple") {
      res.statusCode = ready ? 200 : 503;
      res.setHeader("content-type", "text/plain; charset=utf-8");
      res.end(ready ? "OK" : "ERROR");
      return;
    }
    if (pathname === "/health/ready") {
      return json(
        ready
          ? { ready: true, state: "ready" }
          : { ready: false, state: "error", reason: status.watcherError || "Dev server is not ready" },
        ready ? 200 : 503,
      );
    }
    if (pathname === "/health/errors") {
      return json({
        diagnostics_available: false,
        message: "Vite compilation diagnostics are available in the dev-server terminal and browser overlay.",
        watcher_error: status.watcherError,
      });
    }
    if (pathname === "/health/stats") {
      return json({
        serverUptime: `${Math.floor(uptime / 1000)}s`,
        startedAt: new Date(startedAt).toISOString(),
        bundler: "vite",
      });
    }
    if (pathname !== "/health") return next();

    return json({
      status: ready ? "healthy" : "unhealthy",
      timestamp: new Date().toISOString(),
      uptime: { seconds: Math.floor(uptime / 1000), formatted: `${Math.floor(uptime / 1000)}s` },
      devServer: { name: "Vite", state: ready ? "ready" : "error", isHealthy: ready },
      diagnosticsAvailable: false,
      server: {
        nodeVersion: process.version,
        platform: os.platform(),
        arch: os.arch(),
        cpus: os.cpus().length,
        memory: {
          heapUsed: formatBytes(memory.heapUsed),
          heapTotal: formatBytes(memory.heapTotal),
          rss: formatBytes(memory.rss),
          external: formatBytes(memory.external),
        },
        systemMemory: {
          total: formatBytes(os.totalmem()),
          free: formatBytes(os.freemem()),
          used: formatBytes(os.totalmem() - os.freemem()),
        },
      },
      environment: process.env.NODE_ENV || "development",
    });
  });
}

function formatBytes(bytes) {
  if (!bytes) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${Math.round((bytes / 1024 ** index) * 100) / 100} ${units[index]}`;
}

module.exports = setupHealthEndpoints;
