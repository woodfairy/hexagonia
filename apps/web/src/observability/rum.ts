const HEX: readonly string[] = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, "0"));
const ST_TRACE_RE = /traceparent\s*;\s*desc\s*=\s*"?00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})"?/i;
const TRACE_ID_RE = /^[0-9a-f]{32}$/i;
const UUID_SEG = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NUM_OR_HEX_SEG = /^(?:\d+|[0-9a-f]{16,})$/i;
const MIXED_ALNUM_SEG = /^(?=.*[a-z])(?=.*\d)[a-z0-9_-]{8,}$/i;
const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const BEARER_RE = /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi;
const JWT_RE = /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g;
const TOKEN_RE = /\b(?:mrns|mrnw|mrn|tide|sk|pk|tok|pat|ghp|glpat)_[A-Za-z0-9_-]{6,}\b/gi;
const QUERY_RE = /\?[^\s)'"`<>]+/g;

export interface RumWindowLike {
  location?: { origin?: string; pathname?: string; hostname?: string };
  addEventListener?: (event: string, listener: (ev: unknown) => void) => void;
  removeEventListener?: (event: string, listener: (ev: unknown) => void) => void;
}

export interface RumDocumentLike {
  visibilityState?: string;
  addEventListener?: (event: string, listener: (ev: unknown) => void) => void;
  removeEventListener?: (event: string, listener: (ev: unknown) => void) => void;
}

export interface RumNavigatorLike {
  sendBeacon?: (url: string, data?: BodyInit | null) => boolean;
}

export interface RumPerformanceObserverEntry {
  name?: string;
  startTime?: number;
  responseStart?: number;
  value?: number;
  hadRecentInput?: boolean;
  interactionId?: number;
  duration?: number;
}

export interface RumPerformanceObserverLike {
  observe(options: Record<string, unknown>): void;
  disconnect(): void;
}

export type RumPerformanceObserverCtor = new (
  callback: (list: { getEntries(): readonly RumPerformanceObserverEntry[] }) => void
) => RumPerformanceObserverLike;

export interface RumConfig {
  app?: string;
  release?: string;
  apiPrefix?: string;
  vitalsEndpoint?: string;
  errorsEndpoint?: string;
  maxErrorsPerSession?: number;
  routeResolver?: (pathname: string) => string;
  window?: RumWindowLike;
  document?: RumDocumentLike;
  navigator?: RumNavigatorLike;
  PerformanceObserver?: RumPerformanceObserverCtor;
  fetch?: typeof fetch;
}

export interface TracedResponse extends Response {
  traceId: string | null;
  traceContext: {
    traceId: string | null;
    clientTraceId: string | null;
    serverTraceId: string | null;
    serverTiming: string | null;
  };
}

export type RumErrorKind = "error" | "unhandledrejection";

export interface RumHandle {
  tracedFetch(input: RequestInfo | URL, init?: RequestInit): Promise<TracedResponse>;
  recordError(
    err: unknown,
    extra?: { traceId?: string; route?: string; kind?: RumErrorKind }
  ): boolean;
  flushVitals(): boolean;
  getLastTraceId(): string | null;
  setRouteResolver(fn: (pathname: string) => string): void;
  destroy(): void;
}

function randHex(bytes: number): string {
  const buf = new Uint8Array(bytes);
  if (typeof globalThis.crypto?.getRandomValues === "function") {
    globalThis.crypto.getRandomValues(buf);
  } else {
    for (let i = 0; i < buf.length; i += 1) {
      buf[i] = Math.floor(Math.random() * 256);
    }
  }
  let out = "";
  for (let i = 0; i < buf.length; i += 1) {
    out += HEX[buf[i]!]!;
  }
  return out;
}

export function generateTraceparent(): { traceId: string; spanId: string; header: string } {
  const traceId = randHex(16);
  const spanId = randHex(8);
  return { traceId, spanId, header: `00-${traceId}-${spanId}-01` };
}

export function parseServerTimingTraceId(header: string | null | undefined): string | null {
  if (typeof header !== "string") return null;
  const m = ST_TRACE_RE.exec(header);
  return m?.[1] ? m[1].toLowerCase() : null;
}

export function normalizeRouteTemplate(pathname: string): string {
  const clean = String(pathname || "/").split(/[?#]/)[0] ?? "/";
  const normalized =
    clean
      .split("/")
      .map((seg) =>
        seg.includes("@") ||
        seg.length > 24 ||
        UUID_SEG.test(seg) ||
        NUM_OR_HEX_SEG.test(seg) ||
        MIXED_ALNUM_SEG.test(seg)
          ? ":id"
          : seg
      )
      .join("/") || "/";
  return normalized.slice(0, 256);
}

export function redactPii(text: unknown): string {
  return String(text ?? "")
    .replace(QUERY_RE, "")
    .replace(JWT_RE, "[redacted]")
    .replace(BEARER_RE, "Bearer [redacted]")
    .replace(TOKEN_RE, "[redacted]")
    .replace(EMAIL_RE, "[redacted]");
}

function sendJsonBeacon(
  nav: RumNavigatorLike | undefined,
  fetchFn: typeof fetch | undefined,
  url: string,
  payload: Record<string, unknown>
): boolean {
  const json = JSON.stringify(payload);
  try {
    if (nav && typeof nav.sendBeacon === "function") {
      const body = typeof Blob === "function" ? new Blob([json], { type: "application/json" }) : json;
      if (nav.sendBeacon(url, body)) return true;
    }
    if (typeof fetchFn === "function") {
      void fetchFn(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: json,
        keepalive: true,
        credentials: "same-origin"
      }).catch(() => undefined);
      return true;
    }
  } catch {
    // Fail-open in browser/test environments.
  }
  return false;
}

export function initRum(config: RumConfig = {}): RumHandle {
  const win: RumWindowLike | undefined =
    config.window ?? (typeof globalThis.window !== "undefined" ? (globalThis.window as unknown as RumWindowLike) : undefined);
  const doc: RumDocumentLike | undefined =
    config.document ?? (typeof globalThis.document !== "undefined" ? (globalThis.document as unknown as RumDocumentLike) : undefined);
  const nav: RumNavigatorLike | undefined =
    config.navigator ?? (typeof globalThis.navigator !== "undefined" ? (globalThis.navigator as unknown as RumNavigatorLike) : undefined);
  const PerfObs: RumPerformanceObserverCtor | undefined =
    config.PerformanceObserver ??
    (typeof globalThis.PerformanceObserver === "function"
      ? (globalThis.PerformanceObserver as unknown as RumPerformanceObserverCtor)
      : undefined);
  const baseFetch: typeof fetch | undefined =
    config.fetch ??
    (typeof globalThis.fetch === "function" ? globalThis.fetch.bind(globalThis) : undefined);

  const app = config.app ?? "web";
  const release = config.release ?? "dev";
  const apiPrefix = config.apiPrefix ?? "/api/";
  const vitalsEndpoint = config.vitalsEndpoint ?? "/_rum/v1/vitals";
  const errorsEndpoint = config.errorsEndpoint ?? "/_rum/v1/errors";
  const maxErrors = config.maxErrorsPerSession ?? 20;
  let routeResolver = config.routeResolver ?? normalizeRouteTemplate;

  let lastTraceId: string | null = null;
  let errorCount = 0;
  const seenErrors = new Set<string>();
  const vitals: Record<string, number> = {};
  const observers: RumPerformanceObserverLike[] = [];
  let vitalsDirty = false;
  let destroyed = false;

  // CLS session window state (max gap 1s, max window 5s)
  let clsMax = 0;
  let clsSession = 0;
  let clsFirst = 0;
  let clsPrev = 0;

  // O(1) INP worst-interaction scalar
  let inpWorst = 0;

  const currentRoute = (): string => String(routeResolver(win?.location?.pathname ?? "/")).slice(0, 256);

  function observe(
    type: string,
    opts: Record<string, unknown>,
    handler: (entry: RumPerformanceObserverEntry) => void
  ): void {
    if (typeof PerfObs !== "function") return;
    try {
      const obs = new PerfObs((list) => {
        for (const entry of list.getEntries()) handler(entry);
      });
      obs.observe({ type, buffered: true, ...opts });
      observers.push(obs);
    } catch {
      // Unsupported PerformanceObserver entry type — ignore gracefully.
    }
  }

  observe("navigation", {}, (e) => {
    const responseStart = e.responseStart;
    const ttfb = typeof responseStart === "number" && responseStart >= 0 ? Math.round(responseStart) : null;
    if (ttfb !== null && ttfb >= 0) {
      vitals.TTFB = ttfb;
      vitalsDirty = true;
    }
  });

  observe("paint", {}, (e) => {
    if (e.name === "first-contentful-paint" && typeof e.startTime === "number") {
      vitals.FCP = Math.round(e.startTime);
      vitalsDirty = true;
    }
  });

  observe("largest-contentful-paint", {}, (e) => {
    if (typeof e.startTime === "number") {
      vitals.LCP = Math.round(e.startTime);
      vitalsDirty = true;
    }
  });

  observe("layout-shift", {}, (e) => {
    if (e.hadRecentInput) return;
    const startTime = typeof e.startTime === "number" ? e.startTime : 0;
    if (clsSession > 0 && (startTime - clsPrev > 1000 || startTime - clsFirst > 5000)) {
      clsSession = 0;
      clsFirst = startTime;
    }
    if (clsSession === 0) clsFirst = startTime;
    clsPrev = startTime;
    clsSession += e.value || 0;
    if (clsSession > clsMax) {
      clsMax = clsSession;
      vitals.CLS = Number(clsMax.toFixed(4));
      vitalsDirty = true;
    }
  });

  observe("event", { durationThreshold: 40 }, (e) => {
    if (!e.interactionId || typeof e.duration !== "number" || e.duration <= inpWorst) return;
    inpWorst = e.duration;
    vitals.INP = Math.round(inpWorst);
    vitalsDirty = true;
  });

  function flushVitals(): boolean {
    if (destroyed || !vitalsDirty || Object.keys(vitals).length === 0) return false;
    vitalsDirty = false;
    return sendJsonBeacon(nav, baseFetch, vitalsEndpoint, {
      app,
      release,
      route: currentRoute(),
      vitals: { ...vitals },
      ...(lastTraceId ? { trace_id: lastTraceId } : {})
    });
  }

  function recordError(
    err: unknown,
    extra: { traceId?: string; route?: string; kind?: RumErrorKind } = {}
  ): boolean {
    if (destroyed || errorCount >= maxErrors) return false;
    const errObj = err && typeof err === "object" ? (err as Record<string, unknown>) : null;
    const name = String(errObj?.name || "Error").slice(0, 64);
    const kind: RumErrorKind =
      extra.kind ?? (name.toLowerCase() === "unhandledrejection" ? "unhandledrejection" : "error");
    const message = redactPii(errObj?.message ?? err ?? "Unknown error").slice(0, 300);
    const stack =
      typeof errObj?.stack === "string"
        ? redactPii(errObj.stack.split("\n").slice(0, 6).join("\n")).slice(0, 1000)
        : undefined;
    const errTraceId = typeof errObj?.traceId === "string" ? errObj.traceId : undefined;
    const traceId = extra.traceId ?? errTraceId ?? lastTraceId ?? undefined;
    const route = String(extra.route ?? currentRoute()).slice(0, 256);
    const fp = `${kind}|${name}|${message}|${route}`;
    if (seenErrors.has(fp)) return false;
    seenErrors.add(fp);
    errorCount += 1;
    return sendJsonBeacon(nav, baseFetch, errorsEndpoint, {
      app,
      release,
      route,
      kind,
      name,
      message,
      ...(stack ? { stack } : {}),
      ...(traceId ? { trace_id: traceId } : {})
    });
  }

  const onVis = (): void => {
    if (doc?.visibilityState === "hidden") flushVitals();
  };
  const onHide = (): void => {
    flushVitals();
  };
  const onErr = (ev: unknown): void => {
    const e = ev && typeof ev === "object" ? (ev as { error?: unknown; message?: unknown }) : {};
    recordError(e.error ?? { name: "Error", message: String(e.message || "Script error") }, {
      kind: "error"
    });
  };
  const onRej = (ev: unknown): void => {
    const e = ev && typeof ev === "object" ? (ev as { reason?: unknown }) : {};
    recordError(
      e.reason instanceof Error
        ? e.reason
        : { name: "UnhandledRejection", message: String(e.reason ?? "Rejected") },
      { kind: "unhandledrejection" }
    );
  };

  doc?.addEventListener?.("visibilitychange", onVis);
  win?.addEventListener?.("pagehide", onHide);
  win?.addEventListener?.("error", onErr);
  win?.addEventListener?.("unhandledrejection", onRej);

  async function tracedFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<TracedResponse> {
    if (typeof baseFetch !== "function") {
      throw new TypeError("fetch is unavailable");
    }
    const origin = win?.location?.origin ?? "http://localhost";
    const rawUrl =
      typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const parsed = new URL(rawUrl, origin);
    const isApi = parsed.origin === origin && parsed.pathname.startsWith(apiPrefix);
    let clientTraceId: string | null = null;
    let nextInit: RequestInit = init;
    if (isApi) {
      const tp = generateTraceparent();
      clientTraceId = tp.traceId;
      const inputHeaders =
        typeof input === "object" && input !== null && "headers" in input
          ? (input as Request).headers
          : undefined;
      const headers = new Headers(init.headers ?? inputHeaders);
      if (!headers.has("traceparent")) headers.set("traceparent", tp.header);
      nextInit = { ...init, headers };
    }
    try {
      const response = (await baseFetch(input, nextInit)) as TracedResponse;
      const xTrace = response.headers?.get?.("x-trace-id")?.trim();
      const serverTiming = response.headers?.get?.("server-timing") ?? null;
      const serverTraceId =
        (xTrace && TRACE_ID_RE.test(xTrace) ? xTrace.toLowerCase() : null) ??
        parseServerTimingTraceId(serverTiming);
      const traceId = serverTraceId ?? clientTraceId;
      if (traceId) lastTraceId = traceId;
      response.traceId = traceId;
      response.traceContext = { traceId, clientTraceId, serverTraceId, serverTiming };
      return response;
    } catch (err) {
      if (clientTraceId) {
        lastTraceId = clientTraceId;
        if (err && typeof err === "object") {
          (err as { traceId?: string }).traceId = clientTraceId;
        }
      }
      throw err;
    }
  }

  function destroy(): void {
    if (destroyed) return;
    destroyed = true;
    for (const obs of observers) obs.disconnect?.();
    observers.length = 0;
    doc?.removeEventListener?.("visibilitychange", onVis);
    win?.removeEventListener?.("pagehide", onHide);
    win?.removeEventListener?.("error", onErr);
    win?.removeEventListener?.("unhandledrejection", onRej);
  }

  return {
    tracedFetch,
    recordError,
    flushVitals,
    getLastTraceId: () => lastTraceId,
    setRouteResolver(fn) {
      routeResolver = fn;
    },
    destroy
  };
}

let activeHexagoniaRum: RumHandle | null = null;

function isTestEnvironment(): boolean {
  if (typeof import.meta !== "undefined") {
    const env = (import.meta as { env?: Record<string, unknown> }).env;
    if (env?.MODE === "test" || env?.VITEST) return true;
  }
  return false;
}

export function resolveHexagoniaRumApp(
  win?: RumWindowLike,
  env?: Record<string, unknown>
): string {
  const envApp = typeof env?.VITE_RUM_APP === "string" ? env.VITE_RUM_APP.trim() : "";
  if (envApp) return envApp;
  let host = (win?.location?.hostname ?? "").trim().toLowerCase();
  if (!host && win?.location?.origin) {
    try {
      host = new URL(win.location.origin).hostname.toLowerCase();
    } catch {
      host = "";
    }
  }
  if (host === "hexabeta" || host.startsWith("hexabeta.")) {
    return "hexabeta-web";
  }
  return "hexagonia-web";
}

export function initHexagoniaRum(config: RumConfig = {}): RumHandle | null {
  if (activeHexagoniaRum) {
    return activeHexagoniaRum;
  }
  const hasExplicitWindow = config.window !== undefined;
  if (!hasExplicitWindow && (typeof window === "undefined" || isTestEnvironment())) {
    return null;
  }
  const env =
    typeof import.meta !== "undefined"
      ? ((import.meta as { env?: Record<string, unknown> }).env ?? {})
      : {};
  const release =
    config.release ??
    (typeof env.VITE_APP_RELEASE === "string" && env.VITE_APP_RELEASE.trim()
      ? env.VITE_APP_RELEASE.trim()
      : "dev");
  const effectiveWin =
    config.window ??
    (typeof globalThis.window !== "undefined"
      ? (globalThis.window as unknown as RumWindowLike)
      : undefined);

  activeHexagoniaRum = initRum({
    app: resolveHexagoniaRumApp(effectiveWin, env),
    release,
    apiPrefix: "/api/",
    ...config
  });
  return activeHexagoniaRum;
}

export function getHexagoniaRum(): RumHandle | null {
  return activeHexagoniaRum;
}

export async function tracedApiFetch(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response & { traceId?: string | null }> {
  const rum = activeHexagoniaRum;
  if (rum) {
    return rum.tracedFetch(input, init);
  }
  return fetch(input, init);
}

export function resetHexagoniaRumForTest(): void {
  activeHexagoniaRum?.destroy();
  activeHexagoniaRum = null;
}
