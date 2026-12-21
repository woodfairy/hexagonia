import { createTracedFetch, getOtel, initOtel, PRELOAD_DISARM_KEY } from "./otel.js";

/**
 * Distroless Node 22 ESM preload entry (`NODE_OPTIONS="--import /app/apps/server/dist/observability/register.mjs"`).
 * Fail-open: never throws or blocks application boot when `OTEL_EXPORTER_OTLP_ENDPOINT` is unset.
 */
export const otel =
  getOtel() ??
  initOtel({
    serviceName: process.env.OTEL_SERVICE_NAME?.trim() || "hexagonia-server",
    serviceVersion: process.env.OTEL_SERVICE_VERSION?.trim() || "0.1.0"
  });

const trustedRaw = (process.env.PWNHUB_OTEL_TRUSTED_HOSTS ?? "").trim();
if (trustedRaw && typeof globalThis.fetch === "function") {
  const trustedSuffixes = trustedRaw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (trustedSuffixes.length > 0) {
    const originalFetch = globalThis.fetch.bind(globalThis);
    globalThis.fetch = createTracedFetch({
      trustedSuffixes,
      fetchImpl: originalFetch,
      otel
    });
  }
}

if (process.env.PWNHUB_OTEL_DISABLE_SIGNALS !== "1") {
  const onSig = (sig: NodeJS.Signals): void => {
    const t = setTimeout(() => process.kill(process.pid, sig), 3000);
    t.unref();
    otel.shutdown().finally(() => {
      clearTimeout(t);
      if (process.listenerCount(sig) === 0) process.kill(process.pid, sig);
    });
  };
  const onSigterm = (): void => onSig("SIGTERM");
  const onSigint = (): void => onSig("SIGINT");
  process.once("SIGTERM", onSigterm);
  process.once("SIGINT", onSigint);

  // Allow index.ts to disarm preload signal re-raise once Fastify installs its own graceful
  // SIGTERM/SIGINT drain (which closes Fastify first and then flushes OTel).
  (globalThis as Record<symbol, unknown>)[PRELOAD_DISARM_KEY] = () => {
    process.off("SIGTERM", onSigterm);
    process.off("SIGINT", onSigint);
  };
}
