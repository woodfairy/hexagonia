import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  generateTraceparent,
  initHexagoniaRum,
  initRum,
  normalizeRouteTemplate,
  parseServerTimingTraceId,
  redactPii,
  resetHexagoniaRumForTest,
  resolveHexagoniaRumApp,
  type RumDocumentLike,
  type RumNavigatorLike,
  type RumPerformanceObserverEntry,
  type RumPerformanceObserverLike,
  type RumWindowLike
} from "../src/observability/rum";

function createMockBrowser(pathname = "/rooms/550e8400-e29b-41d4-a716-446655440000") {
  const listeners = {
    win: new Map<string, Array<(ev: unknown) => void>>(),
    doc: new Map<string, Array<(ev: unknown) => void>>()
  };
  const observers: Array<{
    type: string | null;
    disconnected: boolean;
    trigger: (entries: RumPerformanceObserverEntry[]) => void;
  }> = [];
  const beacons: Array<{ url: string; blob: BodyInit | null | undefined }> = [];

  const mkEmitter = (map: Map<string, Array<(ev: unknown) => void>>) => ({
    addEventListener(ev: string, fn: (payload: unknown) => void) {
      const list = map.get(ev) ?? [];
      list.push(fn);
      map.set(ev, list);
    },
    removeEventListener(ev: string, fn: (payload: unknown) => void) {
      const list = map.get(ev) ?? [];
      map.set(
        ev,
        list.filter((f) => f !== fn)
      );
    },
    emit(ev: string, payload?: unknown) {
      for (const fn of map.get(ev) ?? []) fn(payload);
    }
  });

  const win: RumWindowLike & { emit: (ev: string, payload?: unknown) => void } = {
    location: { origin: "https://hexagonia.pwnhub.me", pathname },
    ...mkEmitter(listeners.win)
  };
  const doc: RumDocumentLike & {
    visibilityState: string;
    emit: (ev: string, payload?: unknown) => void;
  } = {
    visibilityState: "visible",
    ...mkEmitter(listeners.doc)
  };
  const nav: RumNavigatorLike = {
    sendBeacon(url, blob) {
      beacons.push({ url, blob });
      return true;
    }
  };

  class MockPerformanceObserver implements RumPerformanceObserverLike {
    type: string | null = null;
    disconnected = false;
    constructor(
      private readonly cb: (list: { getEntries(): readonly RumPerformanceObserverEntry[] }) => void
    ) {}
    observe(opts: Record<string, unknown>) {
      this.type = typeof opts.type === "string" ? opts.type : null;
      observers.push(this);
    }
    disconnect() {
      this.disconnected = true;
    }
    trigger(entries: RumPerformanceObserverEntry[]) {
      this.cb({ getEntries: () => entries });
    }
  }

  async function readBeaconJson(idx: number) {
    const b = beacons[idx]!;
    const text =
      typeof b.blob === "string"
        ? b.blob
        : b.blob instanceof Blob
          ? await b.blob.text()
          : String(b.blob ?? "");
    return { url: b.url, body: JSON.parse(text) as Record<string, unknown> };
  }

  return { win, doc, nav, MockPerformanceObserver, observers, beacons, readBeaconJson };
}

describe("@pwnhub/rum browser observability", () => {
  it("initializes safely and silently in Node/SSR/test environments without throwing", () => {
    resetHexagoniaRumForTest();
    expect(initHexagoniaRum()).toBeNull();

    const rum = initRum();
    expect(rum.getLastTraceId()).toBeNull();
    expect(rum.flushVitals()).toBe(false);
    expect(() => rum.destroy()).not.toThrow();
  });

  it("redacts PII/tokens/query strings and normalizes high-cardinality route segments", () => {
    const tp = generateTraceparent();
    expect(tp.header).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);
    expect(
      parseServerTimingTraceId(
        'traceparent;desc="00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01", app;dur=4.2'
      )
    ).toBe("4bf92f3577b34da6a3ce929d0e0e4736");

    expect(
      normalizeRouteTemplate(
        "/rooms/550e8400-e29b-41d4-a716-446655440000/players/42?session=secret123"
      )
    ).toBe("/rooms/:id/players/:id");
    expect(
      normalizeRouteTemplate("/users/alice@example.com/invite/room-9999/settings")
    ).toBe("/users/:id/invite/:id/settings");

    const sample =
      "Request https://hexagonia.pwnhub.me/api/rooms?token=topsecret failed for captain@example.com with Bearer abc.def.ghi and eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig12345 and sk_live_1234567890abcdef and mrn_secret123456 and tide_token987654";
    const cleaned = redactPii(sample);
    expect(cleaned).not.toContain("topsecret");
    expect(cleaned).not.toContain("captain@example.com");
    expect(cleaned).not.toContain("abc.def.ghi");
    expect(cleaned).not.toContain("eyJhbGciOiJIUzI1NiJ9");
    expect(cleaned).not.toContain("sk_live_1234567890abcdef");
    expect(cleaned).not.toContain("mrn_secret123456");
    expect(cleaned).not.toContain("tide_token987654");
  });

  it("propagates W3C traceparent strictly to same-origin /api/* and correlates Server-Timing / X-Trace-Id", async () => {
    const env = createMockBrowser("/rooms/123");
    const seen: Array<{ url: string; headers: Headers }> = [];
    const fakeFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      seen.push({ url, headers: new Headers(init?.headers) });
      if (url.includes("offline")) {
        throw new TypeError("network down");
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: {
          "x-trace-id": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
          "server-timing":
            'traceparent;desc="00-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa-1111111111111111-01", app;dur=6.1'
        }
      });
    };

    const rum = initRum({
      app: "hexagonia-web",
      release: "test-sha",
      window: env.win,
      document: env.doc,
      navigator: env.nav,
      PerformanceObserver: env.MockPerformanceObserver,
      fetch: fakeFetch
    });

    const resp = await rum.tracedFetch("/api/rooms/mine");
    expect(seen[0]!.headers.get("traceparent")).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);
    expect(resp.traceId).toBe("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
    expect(rum.getLastTraceId()).toBe("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");

    // External origin and static asset paths must NOT receive traceparent
    await rum.tracedFetch("https://www.google.com/recaptcha/api/siteverify");
    expect(seen[1]!.headers.get("traceparent")).toBeNull();
    await rum.tracedFetch("/assets/main.js");
    expect(seen[2]!.headers.get("traceparent")).toBeNull();

    // Network failure attaches client traceId onto error
    let caught: (Error & { traceId?: string }) | undefined;
    try {
      await rum.tracedFetch("/api/offline");
    } catch (err) {
      caught = err as Error & { traceId?: string };
    }
    expect(caught?.traceId).toMatch(/^[0-9a-f]{32}$/);

    rum.destroy();
  });

  it("captures Web Vitals and PII-redacted global errors, failing open when /_rum returns 404", async () => {
    const env = createMockBrowser("/matches/550e8400-e29b-41d4-a716-446655440000");
    const rum = initRum({
      app: "hexagonia-web",
      release: "abc1234",
      window: env.win,
      document: env.doc,
      navigator: env.nav,
      PerformanceObserver: env.MockPerformanceObserver,
      fetch: async () =>
        new Response("ok", {
          status: 200,
          headers: { "x-trace-id": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" }
        })
    });

    await rum.tracedFetch("/api/rooms/mine");

    const byType = (t: string) => env.observers.find((o) => o.type === t)!;
    byType("navigation").trigger([{ responseStart: 42.3 }]);
    byType("paint").trigger([{ name: "first-contentful-paint", startTime: 210.4 }]);
    byType("largest-contentful-paint").trigger([{ startTime: 980.6 }]);
    byType("layout-shift").trigger([
      { hadRecentInput: false, startTime: 100, value: 0.02 },
      { hadRecentInput: true, startTime: 200, value: 0.5 },
      { hadRecentInput: false, startTime: 400, value: 0.03 }
    ]);
    byType("event").trigger([
      { interactionId: 1, duration: 55 },
      { interactionId: 2, duration: 120 }
    ]);

    env.doc.visibilityState = "hidden";
    env.doc.emit("visibilitychange");

    expect(env.beacons).toHaveLength(1);
    const vitals = await env.readBeaconJson(0);
    expect(vitals.url).toBe("/_rum/v1/vitals");
    expect(vitals.body).toEqual({
      app: "hexagonia-web",
      release: "abc1234",
      route: "/matches/:id",
      vitals: { TTFB: 42, FCP: 210, LCP: 981, CLS: 0.05, INP: 120 },
      trace_id: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
    });

    const err = new TypeError("failed https://hexagonia.pwnhub.me/x?secret=1 for bob@example.com");
    err.stack = "TypeError: failed\n    at boot (https://hexagonia.pwnhub.me/app.js?tok=xyz:1:1)";
    env.win.emit("error", { error: err });
    // Duplicate error fingerprint is deduplicated
    env.win.emit("error", { error: err });
    env.win.emit("unhandledrejection", { reason: new Error("timeout Bearer secret-jwt-token") });

    expect(env.beacons).toHaveLength(3);
    const err1 = await env.readBeaconJson(1);
    expect(err1.url).toBe("/_rum/v1/errors");
    expect(err1.body.kind).toBe("error");
    expect(String(err1.body.message)).not.toContain("bob@example.com");
    expect(String(err1.body.message)).not.toContain("?secret=");
    expect(String(err1.body.stack)).not.toContain("tok=xyz");
    expect(err1.body.trace_id).toBe("bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb");

    const err2 = await env.readBeaconJson(2);
    expect(err2.url).toBe("/_rum/v1/errors");
    expect(err2.body.kind).toBe("unhandledrejection");
    expect(String(err2.body.message)).not.toContain("secret-jwt-token");

    rum.destroy();
    expect(env.observers.every((o) => o.disconnected)).toBe(true);

    // Fail-open when sendBeacon is unavailable and /_rum returns 404
    const fallbackRum = initRum({
      app: "hexagonia-web",
      window: env.win,
      document: env.doc,
      navigator: { sendBeacon: () => false },
      fetch: async () => new Response("Not Found", { status: 404 })
    });
    expect(fallbackRum.recordError(new Error("silent 404 test"))).toBe(true);
    fallbackRum.destroy();
  });

  it("resolves hexabeta-web on hexabeta.* origins and hexagonia-web on hexagonia.* origins", async () => {
    expect(
      resolveHexagoniaRumApp({ location: { origin: "https://hexabeta.pwnhub.me", hostname: "hexabeta.pwnhub.me" } })
    ).toBe("hexabeta-web");
    expect(
      resolveHexagoniaRumApp({ location: { origin: "https://hexagonia.pwnhub.me", hostname: "hexagonia.pwnhub.me" } })
    ).toBe("hexagonia-web");
    expect(
      resolveHexagoniaRumApp(
        { location: { origin: "https://hexabeta.pwnhub.me" } },
        { VITE_RUM_APP: "custom-app" }
      )
    ).toBe("custom-app");

    resetHexagoniaRumForTest();
    const env = createMockBrowser("/");
    env.win.location = { origin: "https://hexabeta.pwnhub.me", hostname: "hexabeta.pwnhub.me", pathname: "/" };
    const rum = initHexagoniaRum({
      window: env.win,
      document: env.doc,
      navigator: env.nav,
      PerformanceObserver: env.MockPerformanceObserver
    });
    expect(rum).not.toBeNull();
    rum!.recordError(new Error("beta error"));
    const beacon = await env.readBeaconJson(0);
    expect(beacon.url).toBe("/_rum/v1/errors");
    expect(beacon.body.app).toBe("hexabeta-web");
    resetHexagoniaRumForTest();
  });
});

describe("apps/web/nginx.conf observability & proxy hygiene", () => {
  it("preserves X-Forwarded-Proto, forwards trace headers, and emits structured JSON logs without query strings", () => {
    const confPath = fileURLToPath(new URL("../nginx.conf", import.meta.url));
    const conf = readFileSync(confPath, "utf8");

    // Balanced braces
    const opens = (conf.match(/\{/g) ?? []).length;
    const closes = (conf.match(/\}/g) ?? []).length;
    expect(opens).toBe(closes);
    expect(opens).toBeGreaterThanOrEqual(6);

    // X-Forwarded-Proto map preserves upstream proto with $scheme fallback; no raw $scheme clobber
    expect(conf).toContain("map $http_x_forwarded_proto $hexagonia_forwarded_proto");
    expect(conf).not.toMatch(/proxy_set_header\s+X-Forwarded-Proto\s+\$scheme;/);
    expect(conf.match(/proxy_set_header\s+X-Forwarded-Proto\s+\$hexagonia_forwarded_proto;/g)?.length).toBe(2);

    // Both /api/ and /ws forward traceparent, tracestate, CF-Ray, X-Request-Id
    expect(conf.match(/proxy_set_header\s+traceparent\s+\$http_traceparent;/g)?.length).toBe(2);
    expect(conf.match(/proxy_set_header\s+tracestate\s+\$http_tracestate;/g)?.length).toBe(2);
    expect(conf.match(/proxy_set_header\s+CF-Ray\s+\$http_cf_ray;/g)?.length).toBe(2);
    expect(conf.match(/proxy_set_header\s+X-Request-Id\s+\$http_x_request_id;/g)?.length).toBe(2);

    // Structured JSON logging with escape=json, required fields, and NO query strings ($request_uri/$args)
    expect(conf).toContain("log_format hexagonia_json escape=json");
    expect(conf).toContain('"service":"hexagonia-web"');
    expect(conf).toContain('"uri":"$uri"');
    expect(conf).toContain('"upstream_status":"$upstream_status"');
    expect(conf).toContain('"upstream_response_time":"$upstream_response_time"');
    expect(conf).toContain('"cf_ray":"$http_cf_ray"');
    expect(conf).toContain('"traceparent":"$http_traceparent"');
    expect(conf).not.toContain("$request_uri");
    expect(conf).not.toContain("$args");
    expect(conf).not.toContain("$query_string");

    // Skips 2xx/3xx /healthz noise while keeping 4xx/5xx errors logged
    expect(conf).toContain('map "$status:$uri" $hexagonia_access_log');
    expect(conf).toContain("access_log /dev/stdout hexagonia_json if=$hexagonia_access_log;");

    // Graceful 204 fallback for /_rum/ when host PORT edge is not in front of this container
    expect(conf).toMatch(/location\s+\^~\s+\/_rum\/\s*\{\s*access_log\s+off;\s*return\s+204;\s*\}/);
  });
});
