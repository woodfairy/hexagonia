import { readConfig } from "./config.js";
import { createApp } from "./app.js";
import { disarmPreloadSignals, getOtel, initOtel } from "./observability/otel.js";

const otel =
  getOtel() ??
  initOtel({
    serviceName: process.env.OTEL_SERVICE_NAME?.trim() || "hexagonia-server",
    serviceVersion: process.env.OTEL_SERVICE_VERSION?.trim() || "0.1.0"
  });

const config = readConfig(process.env);
const app = await createApp(config, { otel });

let shuttingDown = false;
function installShutdownSignals(): void {
  disarmPreloadSignals();
  const handleSignal = (signal: NodeJS.Signals): void => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    app.log.info({ signal }, "received shutdown signal; draining server");
    const forceTimer = setTimeout(() => {
      process.kill(process.pid, signal);
    }, 8000);
    forceTimer.unref();

    void (async () => {
      try {
        await app.close();
      } catch (closeError) {
        app.log.error({ err: closeError }, "error while closing Fastify server");
      } finally {
        await otel.shutdown().catch(() => undefined);
        clearTimeout(forceTimer);
        process.exit(0);
      }
    })();
  };

  process.once("SIGTERM", () => handleSignal("SIGTERM"));
  process.once("SIGINT", () => handleSignal("SIGINT"));
}

installShutdownSignals();

try {
  await app.listen({ host: "0.0.0.0", port: config.PORT });
  app.log.info(`server listening on ${config.PORT}`);
} catch (error) {
  app.log.error(error);
  await app.close().catch(() => undefined);
  await otel.shutdown().catch(() => undefined);
  process.exitCode = 1;
}
