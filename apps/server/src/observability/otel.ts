import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";
import { monitorEventLoopDelay, performance } from "node:perf_hooks";
import { promisify } from "node:util";
import v8 from "node:v8";
import { gzip } from "node:zlib";

const gzipAsync = promisify(gzip);

export const GLOBAL_KEY = Symbol.for("pwnhub.otel.instance");
export const PRELOAD_DISARM_KEY = Symbol.for("pwnhub.otel.disarmSignals");

export const MAX_QUEUE = 2048;
export const MAX_BATCH = 512;
export const MAX_METRIC_SERIES = 2000;

export const DEFAULT_NOISY_PATHS = Object.freeze([
  "/healthz",
  "/health",
  "/livez",
  "/readyz",
  "/v1/health",
  "/api/health",
  "/api/ready",
  "/assets/"
]);

export const HTTP_DURATION_BUCKETS = Object.freeze([
  0.005, 0.01, 0.025, 0.05, 0.075, 0.1, 0.25, 0.5, 0.75, 1.0, 2.5, 5.0, 7.5, 10.0
]);

const STANDARD_HTTP_METHODS = new Set([
  "GET",
  "HEAD",
  "POST",
  "PUT",
  "DELETE",
  "CONNECT",
  "OPTIONS",
  "TRACE",
  "PATCH"
]);

export type AttributeValue = string | number | boolean;
export type Attributes = Record<string, AttributeValue | null | undefined>;

export interface TraceContext {
  version?: string;
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  traceFlags: string;
  sampled: boolean;
  traceState?: string | undefined;
}

export interface SpanLink {
  traceId: string;
  spanId: string;
  traceState?: string | undefined;
  attributes?: Attributes | undefined;
}

export interface SpanHandle {
  readonly context: TraceContext;
  setName(name: string): void;
  setAttribute(key: string, value: AttributeValue | null | undefined): void;
  addLink(link: SpanLink): void;
  setStatus(code: "UNSET" | "OK" | "ERROR" | 0 | 1 | 2, message?: string): void;
  end(): void;
}

export interface StartSpanOptions {
  kind?: 1 | 2 | 3 | 4 | 5;
  parent?: TraceContext | null;
  attributes?: Attributes;
  links?: SpanLink[];
}

export interface OtelInitOptions {
  env?: Record<string, string | undefined>;
  endpoint?: string | null;
  tracesEndpoint?: string | null;
  metricsEndpoint?: string | null;
  serviceName?: string;
  serviceVersion?: string;
  environment?: string;
  headers?: Record<string, string>;
  compression?: "gzip" | "none";
  exportTimeoutMs?: number;
  traceFlushIntervalMs?: number;
  metricFlushIntervalMs?: number;
  slowSpanThresholdMs?: number;
  maxQueueSize?: number;
  maxBatchSize?: number;
  maxMetricSeries?: number;
  fetchImpl?: typeof fetch;
}

export interface OtelInstance {
  readonly enabled: boolean;
  readonly serviceName: string;
  readonly serviceVersion: string;
  readonly environment: string;
  startSpan(name: string, opts?: StartSpanOptions): SpanHandle;
  withSpan<T>(name: string, fn: (span: SpanHandle) => Promise<T> | T): Promise<T>;
  withSpan<T>(
    name: string,
    opts: StartSpanOptions,
    fn: (span: SpanHandle) => Promise<T> | T
  ): Promise<T>;
  recordGauge(name: string, value: number, attrs?: Attributes, unit?: string): void;
  addCounter(name: string, delta: number, attrs?: Attributes, unit?: string): void;
  addUpDownCounter(name: string, delta: number, attrs?: Attributes, unit?: string): void;
  recordHistogram(
    name: string,
    value: number,
    attrs?: Attributes,
    opts?: { unit?: string; bounds?: readonly number[] }
  ): void;
  registerMetricCollector(collector: () => void): () => void;
  collectRuntimeMetrics(): void;
  flushTraces(): Promise<void>;
  flushMetrics(): Promise<void>;
  forceFlush(): Promise<void>;
  shutdown(): Promise<void>;
}

const contextStorage = new AsyncLocalStorage<TraceContext>();

const TRACEPARENT_RE = /^([0-9a-f]{2})-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/;
const ZERO_TRACE = "00000000000000000000000000000000";
const ZERO_SPAN = "0000000000000000";
const OVERFLOW_ATTRS: Readonly<Record<string, boolean>> = Object.freeze({
  "otel.metric.overflow": true
});

export function generateTraceId(): string {
  let id = randomBytes(16).toString("hex");
  while (id === ZERO_TRACE) id = randomBytes(16).toString("hex");
  return id;
}

export function generateSpanId(): string {
  let id = randomBytes(8).toString("hex");
  while (id === ZERO_SPAN) id = randomBytes(8).toString("hex");
  return id;
}

export function parseTraceparent(header: string | null | undefined): TraceContext | null {
  if (typeof header !== "string") return null;
  const match = TRACEPARENT_RE.exec(header.trim().toLowerCase());
  if (!match) return null;
  const version = match[1]!;
  const traceId = match[2]!;
  const spanId = match[3]!;
  const flagsHex = match[4]!;
  if (version === "ff" || traceId === ZERO_TRACE || spanId === ZERO_SPAN) return null;
  const flagsNum = Number.parseInt(flagsHex, 16);
  return {
    version,
    traceId,
    spanId,
    traceFlags: flagsHex,
    sampled: (flagsNum & 1) === 1
  };
}

export function formatTraceparent(ctx: {
  traceId: string;
  spanId: string;
  traceFlags?: string;
  sampled?: boolean;
}): string {
  const flags = ctx.traceFlags ?? (ctx.sampled === false ? "00" : "01");
  return `00-${ctx.traceId}-${ctx.spanId}-${flags}`;
}

export function normalizeHttpMethod(method: string): string {
  const upper = String(method || "").toUpperCase();
  return STANDARD_HTTP_METHODS.has(upper) ? upper : "_OTHER";
}

export function isNoisyPath(
  pathname: string,
  prefixes: readonly string[] = DEFAULT_NOISY_PATHS
): boolean {
  if (!pathname) return false;
  const pathOnly = String(pathname).split("?")[0] ?? "";
  for (const prefix of prefixes) {
    if (prefix.endsWith("/")) {
      if (pathOnly.startsWith(prefix)) return true;
    } else if (pathOnly === prefix || pathOnly.startsWith(`${prefix}/`)) {
      return true;
    }
  }
  return false;
}

function normalizeHost(raw: string): string {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return "";
  let hostOnly = trimmed;
  if (trimmed.startsWith("[")) {
    const closeIdx = trimmed.indexOf("]");
    hostOnly = closeIdx > 0 ? trimmed.slice(1, closeIdx) : trimmed;
  } else {
    hostOnly = trimmed.split(":")[0] ?? "";
  }
  return hostOnly.replace(/\.+$/, "").toLowerCase();
}

export function isTrustedHost(host: string, trustedSuffixes: readonly string[] = []): boolean {
  if (!host || !Array.isArray(trustedSuffixes) || trustedSuffixes.length === 0) return false;
  const normalized = normalizeHost(host);
  if (!normalized) return false;

  for (const rawSuffix of trustedSuffixes) {
    const bare = String(rawSuffix || "")
      .trim()
      .replace(/\.+$/, "")
      .replace(/^\.+/, "")
      .toLowerCase();
    if (!bare) continue;
    if (normalized === bare) return true;
    if (normalized.endsWith(`.${bare}`)) return true;
  }
  return false;
}

export function getActiveContext(): TraceContext | null {
  return contextStorage.getStore() ?? null;
}

export function runWithContext<T>(ctx: TraceContext, fn: () => T): T {
  return contextStorage.run(ctx, fn);
}

export function getTraceFields(): { trace_id?: string; span_id?: string } {
  const ctx = getActiveContext();
  if (!ctx) return {};
  return { trace_id: ctx.traceId, span_id: ctx.spanId };
}

export function createPinoMixin(): () => { trace_id?: string; span_id?: string } {
  return function pwnhubOtelPinoMixin() {
    return getTraceFields();
  };
}

export function buildResponseTraceHeaders(
  ctx: TraceContext | null | undefined,
  durationMs: number,
  existingServerTiming?: string | number | readonly string[] | null
): Record<string, string> {
  const dur = Number.isFinite(durationMs) ? durationMs.toFixed(1) : "0.0";
  const entry = ctx
    ? `traceparent;desc="${formatTraceparent(ctx)}", app;dur=${dur}`
    : `app;dur=${dur}`;
  const existingStr = Array.isArray(existingServerTiming)
    ? existingServerTiming.join(", ")
    : existingServerTiming !== null && existingServerTiming !== undefined
      ? String(existingServerTiming)
      : "";
  const serverTiming = existingStr.trim() ? `${existingStr.trim()}, ${entry}` : entry;
  const headers: Record<string, string> = { "Server-Timing": serverTiming };
  if (ctx?.traceId) headers["X-Trace-Id"] = ctx.traceId;
  return headers;
}

export function parseKvPairs(raw: string | null | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!raw || typeof raw !== "string") return result;
  for (const part of raw.split(",")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    const rawVal = trimmed.slice(eq + 1).trim();
    if (!key) continue;
    try {
      result[key] = decodeURIComponent(rawVal);
    } catch {
      result[key] = rawVal;
    }
  }
  return result;
}

function appendSignalPath(base: string, signalPath: string): string {
  const trimmed = base.replace(/\/+$/, "");
  return trimmed.endsWith(signalPath) ? trimmed : `${trimmed}${signalPath}`;
}

const EPOCH_BASE_NS = BigInt(Date.now()) * 1_000_000n;
const HR_BASE_NS = process.hrtime.bigint();
let lastHrTimeNs = 0n;

function hrTimeUnixNano(): string {
  const now = EPOCH_BASE_NS + (process.hrtime.bigint() - HR_BASE_NS);
  lastHrTimeNs = now > lastHrTimeNs ? now : lastHrTimeNs + 1n;
  return lastHrTimeNs.toString();
}

type OtlpValue = { boolValue: boolean } | { intValue: string } | { doubleValue: number } | { stringValue: string };
interface OtlpAttribute {
  key: string;
  value: OtlpValue;
}

function toOtlpValue(val: AttributeValue): OtlpValue {
  if (typeof val === "boolean") return { boolValue: val };
  if (typeof val === "number") {
    return Number.isSafeInteger(val) ? { intValue: String(val) } : { doubleValue: val };
  }
  return { stringValue: String(val) };
}

function toOtlpAttributes(obj: Attributes | undefined): OtlpAttribute[] {
  if (!obj) return [];
  const out: OtlpAttribute[] = [];
  for (const [key, value] of Object.entries(obj)) {
    if (value === undefined || value === null) continue;
    out.push({ key, value: toOtlpValue(value) });
  }
  return out;
}

function attrKey(attrs: Attributes | undefined): string {
  if (!attrs) return "";
  return Object.keys(attrs)
    .filter((k) => attrs[k] !== undefined && attrs[k] !== null)
    .sort()
    .map((k) => `${k}=${String(attrs[k])}`)
    .join("|");
}

interface GaugeEntry {
  name: string;
  unit: string;
  attrs: Attributes;
  value: number;
  timeUnixNano: string;
  dirty: boolean;
}

interface CounterEntry {
  name: string;
  unit: string;
  attrs: Attributes;
  value: number;
  startTimeUnixNano: string;
  timeUnixNano: string;
}

interface HistogramEntry {
  name: string;
  unit: string;
  attrs: Attributes;
  bounds: number[];
  bucketCounts: number[];
  count: number;
  sum: number;
  min: number;
  max: number;
  startTimeUnixNano: string;
  timeUnixNano: string;
}

export function initOtel(options: OtelInitOptions = {}): OtelInstance {
  const env = options.env ?? process.env;
  const baseEndpoint = (options.endpoint ?? env.OTEL_EXPORTER_OTLP_ENDPOINT ?? "").trim() || null;
  const tracesEndpoint =
    (options.tracesEndpoint ?? env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT ?? "").trim() ||
    (baseEndpoint ? appendSignalPath(baseEndpoint, "/v1/traces") : null);
  const metricsEndpoint =
    (options.metricsEndpoint ?? env.OTEL_EXPORTER_OTLP_METRICS_ENDPOINT ?? "").trim() ||
    (baseEndpoint ? appendSignalPath(baseEndpoint, "/v1/metrics") : null);

  const serviceName =
    (options.serviceName ?? env.OTEL_SERVICE_NAME ?? "").trim() || "node-service";
  const serviceVersion =
    (options.serviceVersion ?? env.OTEL_SERVICE_VERSION ?? "").trim() || "0.0.0";
  const parsedResourceAttrs = parseKvPairs(env.OTEL_RESOURCE_ATTRIBUTES);
  const environment = (
    options.environment ??
    env.DEPLOYMENT_ENVIRONMENT ??
    env.ASHEN_ENV ??
    parsedResourceAttrs["deployment.environment.name"] ??
    parsedResourceAttrs["deployment.environment"] ??
    "development"
  ).trim();

  const headers: Record<string, string> = {
    ...parseKvPairs(env.OTEL_EXPORTER_OTLP_HEADERS),
    ...(options.headers ?? {})
  };

  const rawComp = (options.compression ?? env.OTEL_EXPORTER_OTLP_COMPRESSION ?? "gzip")
    .trim()
    .toLowerCase();
  const compression = rawComp === "none" || rawComp === "off" ? "none" : "gzip";

  const exportTimeoutMs = Number(
    options.exportTimeoutMs ?? env.OTEL_EXPORTER_OTLP_TIMEOUT ?? 10_000
  );
  const traceFlushIntervalMs = Number(
    options.traceFlushIntervalMs ?? env.OTEL_BSP_SCHEDULE_DELAY ?? 5_000
  );
  const metricFlushIntervalMs = Number(
    options.metricFlushIntervalMs ?? env.OTEL_METRIC_EXPORT_INTERVAL ?? 60_000
  );
  const slowSpanThresholdMs = Number(options.slowSpanThresholdMs ?? 500);
  const maxQueueSize = Math.max(1, Number(options.maxQueueSize ?? MAX_QUEUE));
  const maxBatchSize = Math.max(1, Number(options.maxBatchSize ?? MAX_BATCH));
  const maxMetricSeries = Math.max(1, Number(options.maxMetricSeries ?? MAX_METRIC_SERIES));
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const enabled = Boolean(tracesEndpoint || metricsEndpoint);

  const resourceAttrs: Attributes = {
    ...parsedResourceAttrs,
    "service.name": serviceName,
    "service.version": serviceVersion,
    "deployment.environment.name": environment,
    "telemetry.sdk.language": "nodejs",
    "telemetry.sdk.name": "@pwnhub/otel"
  };
  const otlpResource = { attributes: toOtlpAttributes(resourceAttrs) };
  const scope = { name: "@pwnhub/otel", version: "0.1.0" };

  const spanBuffer: Record<string, unknown>[] = [];
  const gauges = new Map<string, GaugeEntry>();
  const counters = new Map<string, CounterEntry>();
  const histograms = new Map<string, HistogramEntry>();
  const upDownCounters = new Map<string, CounterEntry>();
  const metricSeriesCounts = new Map<string, number>();
  const metricCollectors = new Set<() => void>();

  let tracesInflight: Promise<void> | null = null;
  let metricsInflight: Promise<void> | null = null;

  const elHistogram = monitorEventLoopDelay({ resolution: 20 });
  elHistogram.enable();
  let lastElu = performance.eventLoopUtilization();

  function resolveSeriesKey<T>(
    store: Map<string, T>,
    metricKey: string,
    name: string,
    unit: string,
    attrs: Attributes
  ): { key: string; attrs: Attributes } {
    const rawKey = `${name}::${unit}::${attrKey(attrs)}`;
    if (store.has(rawKey)) {
      return { key: rawKey, attrs };
    }
    const count = metricSeriesCounts.get(metricKey) ?? 0;
    if (count >= maxMetricSeries) {
      return {
        key: `${name}::${unit}::__overflow__`,
        attrs: OVERFLOW_ATTRS
      };
    }
    metricSeriesCounts.set(metricKey, count + 1);
    return { key: rawKey, attrs: { ...attrs } };
  }

  function recordGauge(name: string, value: number, attrs: Attributes = {}, unit = ""): void {
    const { key, attrs: finalAttrs } = resolveSeriesKey(gauges, `g::${name}`, name, unit, attrs);
    gauges.set(key, {
      name,
      unit,
      attrs: finalAttrs,
      value: Number(value),
      timeUnixNano: hrTimeUnixNano(),
      dirty: true
    });
  }

  function addCounter(name: string, delta: number, attrs: Attributes = {}, unit = ""): void {
    const { key, attrs: finalAttrs } = resolveSeriesKey(counters, `c::${name}`, name, unit, attrs);
    const prev = counters.get(key);
    const now = hrTimeUnixNano();
    if (prev) {
      prev.value += Number(delta);
      prev.timeUnixNano = now;
    } else {
      counters.set(key, {
        name,
        unit,
        attrs: finalAttrs,
        value: Number(delta),
        startTimeUnixNano: now,
        timeUnixNano: now
      });
    }
  }

  function addUpDownCounter(name: string, delta: number, attrs: Attributes = {}, unit = ""): void {
    const { key, attrs: finalAttrs } = resolveSeriesKey(
      upDownCounters,
      `ud::${name}`,
      name,
      unit,
      attrs
    );
    const prev = upDownCounters.get(key);
    const now = hrTimeUnixNano();
    if (prev) {
      prev.value += Number(delta);
      prev.timeUnixNano = now;
    } else {
      upDownCounters.set(key, {
        name,
        unit,
        attrs: finalAttrs,
        value: Number(delta),
        startTimeUnixNano: now,
        timeUnixNano: now
      });
    }
  }

  function recordHistogram(
    name: string,
    value: number,
    attrs: Attributes = {},
    opts: { unit?: string; bounds?: readonly number[] } = {}
  ): void {
    const unit = opts.unit ?? "s";
    const bounds = opts.bounds ?? HTTP_DURATION_BUCKETS;
    const { key, attrs: finalAttrs } = resolveSeriesKey(
      histograms,
      `h::${name}`,
      name,
      unit,
      attrs
    );
    const now = hrTimeUnixNano();
    const v = Number(value);
    let entry = histograms.get(key);
    if (!entry) {
      entry = {
        name,
        unit,
        attrs: finalAttrs,
        bounds: [...bounds],
        bucketCounts: new Array<number>(bounds.length + 1).fill(0),
        count: 0,
        sum: 0,
        min: v,
        max: v,
        startTimeUnixNano: now,
        timeUnixNano: now
      };
      histograms.set(key, entry);
    }
    entry.count += 1;
    entry.sum += v;
    if (v < entry.min) entry.min = v;
    if (v > entry.max) entry.max = v;
    entry.timeUnixNano = now;
    let placed = false;
    for (let i = 0; i < entry.bounds.length; i += 1) {
      if (v <= entry.bounds[i]!) {
        entry.bucketCounts[i] = (entry.bucketCounts[i] ?? 0) + 1;
        placed = true;
        break;
      }
    }
    if (!placed) {
      const lastIdx = entry.bounds.length;
      entry.bucketCounts[lastIdx] = (entry.bucketCounts[lastIdx] ?? 0) + 1;
    }
  }

  function registerMetricCollector(collector: () => void): () => void {
    metricCollectors.add(collector);
    return () => {
      metricCollectors.delete(collector);
    };
  }

  function collectRuntimeMetrics(): void {
    const heap = v8.getHeapStatistics();
    recordGauge("nodejs.v8.heap.used", heap.used_heap_size, {}, "By");
    recordGauge("nodejs.v8.heap.total", heap.total_heap_size, {}, "By");
    recordGauge("nodejs.v8.heap.limit", heap.heap_size_limit, {}, "By");
    recordGauge("nodejs.v8.external", heap.external_memory, {}, "By");

    const mem = process.memoryUsage();
    recordGauge("process.memory.usage", mem.rss, {}, "By");

    const nsToSec = 1e-9;
    recordGauge("nodejs.eventloop.delay.p50", elHistogram.percentile(50) * nsToSec, {}, "s");
    recordGauge("nodejs.eventloop.delay.p95", elHistogram.percentile(95) * nsToSec, {}, "s");
    recordGauge("nodejs.eventloop.delay.p99", elHistogram.percentile(99) * nsToSec, {}, "s");
    recordGauge("nodejs.eventloop.delay.max", elHistogram.max * nsToSec, {}, "s");
    elHistogram.reset();

    const elu = performance.eventLoopUtilization(lastElu);
    lastElu = performance.eventLoopUtilization();
    recordGauge("nodejs.eventloop.utilization", elu.utilization, {}, "1");

    for (const collector of metricCollectors) {
      try {
        collector();
      } catch {
        // Fail-open: never allow a collector error to break metric export.
      }
    }
  }

  function buildMetricsPayload(): {
    payload: Record<string, unknown>;
    sentGauges: Array<[string, GaugeEntry]>;
  } {
    collectRuntimeMetrics();
    const flushTs = hrTimeUnixNano();
    const sentGauges: Array<[string, GaugeEntry]> = [];
    const byKey = new Map<string, Record<string, unknown>>();
    const ensureMetric = <T extends Record<string, unknown>>(
      name: string,
      unit: string,
      typeField: string,
      dataShape: T
    ): Record<string, unknown> => {
      const mk = `${typeField}::${name}`;
      let m = byKey.get(mk);
      if (!m) {
        m = { name, unit, [typeField]: dataShape };
        byKey.set(mk, m);
      }
      return m;
    };

    for (const [key, g] of gauges.entries()) {
      if (!g.dirty) continue;
      g.dirty = false;
      sentGauges.push([key, g]);
      const m = ensureMetric(g.name, g.unit, "gauge", { dataPoints: [] as unknown[] });
      (m.gauge as { dataPoints: unknown[] }).dataPoints.push({
        attributes: toOtlpAttributes(g.attrs),
        timeUnixNano: g.timeUnixNano,
        asDouble: g.value
      });
    }

    for (const c of counters.values()) {
      const m = ensureMetric(c.name, c.unit, "sum", {
        aggregationTemporality: 2,
        isMonotonic: true,
        dataPoints: [] as unknown[]
      });
      (m.sum as { dataPoints: unknown[] }).dataPoints.push({
        attributes: toOtlpAttributes(c.attrs),
        startTimeUnixNano: c.startTimeUnixNano,
        timeUnixNano: flushTs,
        asDouble: c.value
      });
    }

    for (const c of upDownCounters.values()) {
      const m = ensureMetric(c.name, c.unit, "sum", {
        aggregationTemporality: 2,
        isMonotonic: false,
        dataPoints: [] as unknown[]
      });
      (m.sum as { dataPoints: unknown[] }).dataPoints.push({
        attributes: toOtlpAttributes(c.attrs),
        startTimeUnixNano: c.startTimeUnixNano,
        timeUnixNano: flushTs,
        asInt: String(Math.trunc(c.value))
      });
    }

    for (const h of histograms.values()) {
      const m = ensureMetric(h.name, h.unit, "histogram", {
        aggregationTemporality: 2,
        dataPoints: [] as unknown[]
      });
      (m.histogram as { dataPoints: unknown[] }).dataPoints.push({
        attributes: toOtlpAttributes(h.attrs),
        startTimeUnixNano: h.startTimeUnixNano,
        timeUnixNano: flushTs,
        count: String(h.count),
        sum: h.sum,
        min: h.min,
        max: h.max,
        explicitBounds: h.bounds,
        bucketCounts: h.bucketCounts.map(String)
      });
    }

    return {
      payload: {
        resourceMetrics: [
          {
            resource: otlpResource,
            scopeMetrics: [{ scope, metrics: [...byKey.values()] }]
          }
        ]
      },
      sentGauges
    };
  }

  async function postOtlp(url: string | null, payload: Record<string, unknown>): Promise<boolean> {
    if (!url || !fetchImpl) return false;
    const jsonBytes = Buffer.from(JSON.stringify(payload), "utf8");
    const reqHeaders: Record<string, string> = {
      ...headers,
      "Content-Type": "application/json"
    };
    let body: Buffer = jsonBytes;
    if (compression === "gzip") {
      body = await gzipAsync(jsonBytes);
      reqHeaders["Content-Encoding"] = "gzip";
    }
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), exportTimeoutMs);
    timer.unref?.();
    try {
      const res = await fetchImpl(url, {
        method: "POST",
        headers: reqHeaders,
        body: new Uint8Array(body),
        signal: ac.signal
      });
      const ok = Boolean(res?.ok ?? (res && res.status >= 200 && res.status < 300));
      await res?.body?.cancel?.().catch(() => undefined);
      return ok;
    } catch {
      // Fail-open: never crash service traffic on telemetry collector issues.
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  function startSpan(name: string, opts: StartSpanOptions = {}): SpanHandle {
    const parent = opts.parent !== undefined ? opts.parent : getActiveContext();
    const traceId = parent?.traceId ?? generateTraceId();
    const parentSpanId = parent?.spanId ?? "";
    const spanId = generateSpanId();
    const attrs: Attributes = { ...(opts.attributes ?? {}) };
    const routeOrPath = String(attrs["http.route"] ?? attrs["url.path"] ?? "");
    const noisy = isNoisyPath(routeOrPath);
    const parentSampled = Boolean(parent?.sampled);
    const sampled = parent ? parentSampled : !noisy;
    const traceFlags = sampled ? "01" : "00";
    const startTimeUnixNano = hrTimeUnixNano();
    const startHr = performance.now();
    const links: SpanLink[] = Array.isArray(opts.links) ? [...opts.links] : [];
    let statusCode = 0;
    let statusMessage = "";
    let ended = false;
    let spanName = name;

    const spanCtx: TraceContext = {
      traceId,
      spanId,
      parentSpanId,
      traceFlags,
      sampled,
      ...(parent?.traceState !== undefined ? { traceState: parent.traceState } : {})
    };

    return {
      context: spanCtx,
      setName(newName: string) {
        spanName = newName;
      },
      setAttribute(k: string, v: AttributeValue | null | undefined) {
        if (v !== undefined && v !== null) attrs[k] = v;
      },
      addLink(link: SpanLink) {
        if (link?.traceId && link?.spanId) links.push(link);
      },
      setStatus(code, message) {
        statusCode = code === "ERROR" || code === 2 ? 2 : code === "OK" || code === 1 ? 1 : 0;
        if (message !== undefined && (message !== "" || statusCode !== 2)) {
          statusMessage = message;
        }
      },
      end() {
        if (ended) return;
        ended = true;
        const durationMs = performance.now() - startHr;
        const endTimeUnixNano = hrTimeUnixNano();
        const httpStatus = Number(attrs["http.response.status_code"] ?? 0);
        const isErrorOrSlow =
          statusCode === 2 || httpStatus >= 500 || durationMs >= slowSpanThresholdMs;
        if (!sampled && !isErrorOrSlow) return;

        if (!tracesEndpoint) return;
        if (spanBuffer.length >= maxQueueSize) {
          addCounter("otel.dropped_spans", 1, { reason: "queue_full" }, "{span}");
          return;
        }
        spanBuffer.push({
          traceId,
          spanId,
          ...(parentSpanId ? { parentSpanId } : {}),
          name: spanName,
          kind: opts.kind ?? 1,
          startTimeUnixNano,
          endTimeUnixNano,
          attributes: toOtlpAttributes(attrs),
          links: links.map((l) => ({
            traceId: l.traceId,
            spanId: l.spanId,
            ...(l.traceState ? { traceState: l.traceState } : {}),
            attributes: toOtlpAttributes(l.attributes)
          })),
          status: { code: statusCode, ...(statusMessage ? { message: statusMessage } : {}) }
        });
        if (spanBuffer.length >= maxBatchSize) {
          void flushTraces();
        }
      }
    };
  }

  async function withSpan<T>(
    name: string,
    optsOrFn: StartSpanOptions | ((span: SpanHandle) => Promise<T> | T),
    maybeFn?: (span: SpanHandle) => Promise<T> | T
  ): Promise<T> {
    const callback = typeof optsOrFn === "function" ? optsOrFn : maybeFn!;
    const spanOpts = typeof optsOrFn === "function" ? {} : optsOrFn;
    const span = startSpan(name, spanOpts);
    return runWithContext(span.context, async () => {
      try {
        return await callback(span);
      } catch (err) {
        span.setStatus("ERROR", err instanceof Error ? err.message : String(err));
        throw err;
      } finally {
        span.end();
      }
    });
  }

  function flushTraces(): Promise<void> {
    if (!tracesEndpoint || spanBuffer.length === 0) return Promise.resolve();
    if (tracesInflight) return tracesInflight;
    const batch = spanBuffer.splice(0, maxBatchSize);
    tracesInflight = postOtlp(tracesEndpoint, {
      resourceSpans: [
        {
          resource: otlpResource,
          scopeSpans: [{ scope, spans: batch }]
        }
      ]
    })
      .then(() => undefined)
      .finally(() => {
        tracesInflight = null;
      });
    return tracesInflight;
  }

  function flushMetrics(): Promise<void> {
    if (!metricsEndpoint) return Promise.resolve();
    if (metricsInflight) return metricsInflight;
    const { payload, sentGauges } = buildMetricsPayload();
    metricsInflight = postOtlp(metricsEndpoint, payload)
      .then((ok) => {
        if (!ok) {
          for (const [key, entry] of sentGauges) {
            if (gauges.get(key) === entry) {
              entry.dirty = true;
            }
          }
        }
      })
      .finally(() => {
        metricsInflight = null;
      });
    return metricsInflight;
  }

  async function forceFlush(): Promise<void> {
    if (tracesInflight) await tracesInflight;
    while (tracesEndpoint && spanBuffer.length > 0) {
      await flushTraces();
    }
    if (metricsInflight) await metricsInflight;
    await flushMetrics();
  }

  let traceTimer: ReturnType<typeof setInterval> | null = null;
  let metricTimer: ReturnType<typeof setInterval> | null = null;
  if (tracesEndpoint && traceFlushIntervalMs > 0) {
    traceTimer = setInterval(() => void flushTraces(), traceFlushIntervalMs);
    traceTimer.unref?.();
  }
  if (metricsEndpoint && metricFlushIntervalMs > 0) {
    metricTimer = setInterval(() => void flushMetrics(), metricFlushIntervalMs);
    metricTimer.unref?.();
  }

  let isShutDown = false;
  async function shutdown(): Promise<void> {
    if (isShutDown) return;
    isShutDown = true;
    if (traceTimer) clearInterval(traceTimer);
    if (metricTimer) clearInterval(metricTimer);
    await forceFlush();
    elHistogram.disable();
  }

  const instance: OtelInstance = {
    enabled,
    serviceName,
    serviceVersion,
    environment,
    startSpan,
    withSpan,
    recordGauge,
    addCounter,
    addUpDownCounter,
    recordHistogram,
    registerMetricCollector,
    collectRuntimeMetrics,
    flushTraces,
    flushMetrics,
    forceFlush,
    shutdown
  };

  (globalThis as Record<symbol, unknown>)[GLOBAL_KEY] = instance;
  return instance;
}

export function getOtel(): OtelInstance | null {
  return ((globalThis as Record<symbol, unknown>)[GLOBAL_KEY] as OtelInstance | undefined) ?? null;
}

export function disarmPreloadSignals(): void {
  const disarm = (globalThis as Record<symbol, unknown>)[PRELOAD_DISARM_KEY];
  if (typeof disarm === "function") {
    (disarm as () => void)();
  }
}

export function createTracedFetch({
  trustedSuffixes = [],
  fetchImpl = globalThis.fetch,
  otel
}: {
  trustedSuffixes?: readonly string[];
  fetchImpl?: typeof fetch;
  otel?: OtelInstance | null;
} = {}): typeof fetch {
  return async function tracedFetch(input: RequestInfo | URL, init: RequestInit = {}) {
    const urlStr =
      typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const parsed = new URL(urlStr, "http://localhost");
    const method = normalizeHttpMethod(
      init.method ?? (typeof input === "object" && "method" in input ? input.method : "GET")
    );
    const headers = new Headers(
      init.headers ?? (typeof input === "object" && "headers" in input ? input.headers : undefined)
    );

    const activeOtel = otel ?? getOtel();
    const span = activeOtel?.startSpan(method, {
      kind: 3,
      attributes: {
        "http.request.method": method,
        "server.address": parsed.hostname
      }
    });

    const ctx = span?.context ?? getActiveContext();
    if (ctx && isTrustedHost(parsed.host, trustedSuffixes)) {
      headers.set("traceparent", formatTraceparent(ctx));
      if (ctx.traceState) headers.set("tracestate", ctx.traceState);
    }

    const start = performance.now();
    try {
      const response = await fetchImpl(input, { ...init, headers });
      const durationSec = (performance.now() - start) / 1000;
      span?.setAttribute("http.response.status_code", response.status);
      if (response.status >= 500) span?.setStatus("ERROR");
      activeOtel?.recordHistogram(
        "http.client.request.duration",
        durationSec,
        {
          "http.request.method": method,
          "server.address": parsed.hostname,
          "http.response.status_code": response.status
        },
        { unit: "s" }
      );
      return response;
    } catch (err) {
      const durationSec = (performance.now() - start) / 1000;
      span?.setStatus("ERROR", err instanceof Error ? err.message : String(err));
      activeOtel?.recordHistogram(
        "http.client.request.duration",
        durationSec,
        {
          "http.request.method": method,
          "server.address": parsed.hostname,
          "error.type": err instanceof Error ? err.name : "fetch_error"
        },
        { unit: "s" }
      );
      throw err;
    } finally {
      span?.end();
    }
  };
}
