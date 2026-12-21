import { performance } from "node:perf_hooks";
import { getOtel, type Attributes, type OtelInstance } from "./otel.js";

const POOL_INSTRUMENTED = Symbol("pwnhub.otel.pg.pool");
const CLIENT_INSTRUMENTED = Symbol("pwnhub.otel.pg.client");

const KNOWN_SQL_OPERATIONS = new Set([
  "SELECT",
  "INSERT",
  "UPDATE",
  "DELETE",
  "BEGIN",
  "COMMIT",
  "ROLLBACK",
  "CREATE",
  "ALTER",
  "DROP",
  "WITH"
]);

export type PgPoolEvent = "connect" | "acquire" | "release" | "remove" | "error";

export interface PgPoolLike {
  readonly totalCount: number;
  readonly idleCount: number;
  readonly waitingCount: number;
  query: (...args: any[]) => any;
  connect: (...args: any[]) => any;
  on?: (event: PgPoolEvent, listener: () => void) => unknown;
  off?: (event: PgPoolEvent, listener: () => void) => unknown;
  removeListener?: (event: PgPoolEvent, listener: () => void) => unknown;
}

export interface InstrumentPgPoolOptions {
  poolName?: string;
  otel?: OtelInstance | null;
}

export interface PgPoolInstrumentationHandle {
  collectMetrics(): void;
  dispose(): void;
}

/**
 * Extract a strictly bounded SQL operation keyword from a pg query argument.
 * Never returns table/column/parameter values so metric cardinality remains low.
 */
export function extractSqlOperation(firstArg: unknown): string {
  const raw =
    typeof firstArg === "string"
      ? firstArg
      : firstArg && typeof firstArg === "object" && "text" in firstArg && typeof firstArg.text === "string"
        ? firstArg.text
        : "";
  const cleaned = raw
    .replace(/^\s*(?:--[^\n]*\n|\s|\/\*[\s\S]*?\*\/)+/g, "")
    .trim();
  const token = cleaned.split(/\s+/, 1)[0]?.toUpperCase() ?? "";
  return KNOWN_SQL_OPERATIONS.has(token) ? token : "OTHER";
}

function classifyPgError(err: unknown): string {
  if (err && typeof err === "object") {
    if ("code" in err && typeof err.code === "string" && /^[0-9A-Z_]{2,32}$/i.test(err.code)) {
      return err.code;
    }
    if (err instanceof Error && err.name) {
      return err.name.slice(0, 48);
    }
  }
  return "pg_error";
}

function isPromiseLike(value: unknown): value is Promise<unknown> {
  return (
    value !== null &&
    (typeof value === "object" || typeof value === "function") &&
    "then" in value &&
    typeof (value as { then?: unknown }).then === "function"
  );
}

/**
 * Instrument a `pg.Pool` (and checked-out `PoolClient`s) with zero external dependencies:
 * - `db.client.connection.usage` (`state=used|idle`)
 * - `db.client.connection.pending_requests`
 * - `db.client.operation.duration` (s) & `db.client.operation.errors`
 * - OTel CLIENT spans correlated with the active AsyncLocalStorage trace context.
 */
export function instrumentPgPool(
  pool: PgPoolLike,
  opts: InstrumentPgPoolOptions = {}
): PgPoolInstrumentationHandle {
  const poolRecord = pool as unknown as Record<symbol, PgPoolInstrumentationHandle | undefined>;
  const existing = poolRecord[POOL_INSTRUMENTED];
  if (existing) {
    return existing;
  }

  const poolName = opts.poolName?.trim() || "default";
  const resolveOtel = (): OtelInstance | null => opts.otel ?? getOtel();

  function collectMetrics(): void {
    const otel = resolveOtel();
    if (!otel) return;
    const total = Math.max(0, Number(pool.totalCount ?? 0));
    const idle = Math.max(0, Number(pool.idleCount ?? 0));
    const used = Math.max(0, total - idle);
    const pending = Math.max(0, Number(pool.waitingCount ?? 0));

    otel.recordGauge(
      "db.client.connection.usage",
      used,
      { "pool.name": poolName, state: "used" },
      "{connection}"
    );
    otel.recordGauge(
      "db.client.connection.usage",
      idle,
      { "pool.name": poolName, state: "idle" },
      "{connection}"
    );
    otel.recordGauge(
      "db.client.connection.pending_requests",
      pending,
      { "pool.name": poolName },
      "{request}"
    );
  }

  function wrapQueryMethod(
    target: { query: (...args: unknown[]) => unknown }
  ): (...args: unknown[]) => unknown {
    const originalQuery = target.query.bind(target);

    return function instrumentedQuery(...args: unknown[]): unknown {
      const otel = resolveOtel();
      const op = extractSqlOperation(args[0]);
      const start = performance.now();
      const span = otel?.startSpan(`pg.${op}`, {
        kind: 3,
        attributes: {
          "db.system.name": "postgresql",
          "db.operation.name": op,
          "pool.name": poolName
        }
      });

      const finish = (err?: unknown): void => {
        const durationSec = (performance.now() - start) / 1000;
        const attrs: Attributes = {
          "db.system.name": "postgresql",
          "db.operation.name": op,
          "pool.name": poolName
        };
        if (err !== undefined) {
          const errorType = classifyPgError(err);
          attrs["error.type"] = errorType;
          span?.setAttribute("error.type", errorType);
          span?.setStatus("ERROR", err instanceof Error ? err.message : String(err));
          otel?.addCounter("db.client.operation.errors", 1, attrs, "{error}");
        }
        otel?.recordHistogram("db.client.operation.duration", durationSec, attrs, { unit: "s" });
        span?.end();
        collectMetrics();
      };

      const lastIdx = args.length - 1;
      const lastArg = lastIdx >= 0 ? args[lastIdx] : undefined;
      if (typeof lastArg === "function") {
        const cb = lastArg as (err: unknown, res: unknown) => void;
        const wrappedArgs = [...args];
        wrappedArgs[lastIdx] = (err: unknown, res: unknown) => {
          finish(err ?? undefined);
          cb(err, res);
        };
        try {
          return originalQuery(...wrappedArgs);
        } catch (err) {
          finish(err);
          throw err;
        }
      }

      try {
        const result = originalQuery(...args);
        if (isPromiseLike(result)) {
          return result.then(
            (res) => {
              finish();
              return res;
            },
            (err) => {
              finish(err);
              throw err;
            }
          );
        }
        finish();
        return result;
      } catch (err) {
        finish(err);
        throw err;
      }
    };
  }

  function wrapClient(client: unknown): void {
    if (!client || typeof client !== "object" || !("query" in client)) return;
    const clientObj = client as Record<symbol, unknown> & {
      query: (...args: unknown[]) => unknown;
    };
    if (clientObj[CLIENT_INSTRUMENTED]) return;
    clientObj[CLIENT_INSTRUMENTED] = true;
    clientObj.query = wrapQueryMethod(clientObj);
  }

  pool.query = wrapQueryMethod(pool);

  const originalConnect = pool.connect.bind(pool);
  pool.connect = function instrumentedConnect(...args: unknown[]): unknown {
    const lastIdx = args.length - 1;
    const lastArg = lastIdx >= 0 ? args[lastIdx] : undefined;
    if (typeof lastArg === "function") {
      const cb = lastArg as (err: unknown, client: unknown, release: unknown) => void;
      const wrappedArgs = [...args];
      wrappedArgs[lastIdx] = (err: unknown, client: unknown, release: unknown) => {
        if (!err && client) {
          wrapClient(client);
        }
        collectMetrics();
        cb(err, client, release);
      };
      return originalConnect(...wrappedArgs);
    }

    const result = originalConnect(...args);
    if (isPromiseLike(result)) {
      return result.then(
        (client) => {
          wrapClient(client);
          collectMetrics();
          return client;
        },
        (err) => {
          collectMetrics();
          throw err;
        }
      );
    }
    return result;
  };

  const poolEvents: readonly PgPoolEvent[] = ["connect", "acquire", "release", "remove", "error"];
  const onPoolEvent = (): void => {
    collectMetrics();
  };
  for (const ev of poolEvents) {
    pool.on?.(ev, onPoolEvent);
  }

  const unregisterCollector = resolveOtel()?.registerMetricCollector(collectMetrics) ?? null;
  collectMetrics();

  let disposed = false;
  const handle: PgPoolInstrumentationHandle = {
    collectMetrics,
    dispose() {
      if (disposed) return;
      disposed = true;
      unregisterCollector?.();
      for (const ev of poolEvents) {
        if (pool.off) {
          pool.off(ev, onPoolEvent);
        } else {
          pool.removeListener?.(ev, onPoolEvent);
        }
      }
    }
  };

  poolRecord[POOL_INSTRUMENTED] = handle;
  return handle;
}
