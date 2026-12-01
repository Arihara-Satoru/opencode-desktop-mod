import assert from "node:assert/strict";
import test from "node:test";
import { bindUsageDashboard, loadChildUsage, loadDashboardView, loadPeriodUsage, loadSessionSteps, loadUserTurnIDs, openUsageDashboard, quotaMeters, readUsageSnapshot, requestTiming, summarizeSessionSteps, tokenUsage, usageByModel } from "./context-dashboard.mjs";
import { mountUsageToolbar } from "./context-toolbar.mjs";

const tokens = { input: 30, output: 10, reasoning: 5, cache: { read: 60, write: 10 } };

test("the footer waits for template adoption and skips detached or windowless composers", () => {
  const pending = [];
  const accessed = [];
  const ownerDocument = { defaultView: null };
  const controls = {
    dataset: { slot: "composer-controls" },
    parentElement: {},
    isConnected: false,
    get ownerDocument() { accessed.push(ownerDocument.defaultView); return ownerDocument; },
  };
  const track = { parentElement: controls };
  const mount = () => mountUsageToolbar(controls, track, undefined, undefined, undefined, undefined, undefined, effect => pending.push(effect));

  mount();
  assert.deepEqual(accessed, [], "Do not read the inert template's document during render");
  pending.shift()();
  assert.deepEqual(accessed, [], "Do not initialize an unmounted composer");

  mount();
  controls.isConnected = true;
  pending.shift()();
  assert.deepEqual(accessed, [null], "A windowless document is harmless");

  controls.isConnected = false;
  mount();
  controls.isConnected = true;
  const view = {};
  ownerDocument.defaultView = view;
  pending.shift()();
  assert.deepEqual(accessed, [null, view], "Read the adopted document only after insertion");
});

test("OpenCode token buckets: charge cache writes once and exclude outputs from the hit rate", () => {
  assert.deepEqual(tokenUsage(tokens), { input: 30, output: 10, reasoning: 5, read: 60, write: 10, total: 115, hit: 60 });
  assert.equal(tokenUsage({ input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } }).hit, undefined);
  assert.equal(tokenUsage({ ...tokens, cache: { write: 10 } }), undefined);
  assert.equal(tokenUsage({ ...tokens, cache: { read: 0, write: 0 } }).hit, 0);
});

test("generation speed uses the stream window and requires meaningful timestamps", () => {
  const time = { created: 1000, firstToken: 1500, streamed: 2000, completed: 4000 };
  assert.deepEqual(requestTiming({ time, tokens }), { first: 500, rate: 30 });
  assert.equal(requestTiming({ time: { ...time, streamed: 1540 }, tokens }).rate, undefined);
  assert.equal(requestTiming({ time: { ...time, firstToken: undefined }, tokens }).rate, undefined);
  assert.equal(requestTiming({ time, tokens, error: {} }).rate, undefined);
});

test("per-model usage combines variants and weights hit rate by input size", () => {
  assert.deepEqual(usageByModel([
    { model: { providerID: "fixture", id: "model", variant: "high" }, tokens },
    { model: { providerID: "fixture", id: "model", variant: "low" }, tokens: { ...tokens, input: 300, cache: { read: 0, write: 0 } } },
    { model: { providerID: "other", id: "model" }, tokens },
  ]), [{ key: "fixture/model", total: 430, hit: 15 }, { key: "other/model", total: 115, hit: 60 }]);
});

test("the footer uses its owning session, latest model and revert boundary", () => {
  const opened = [];
  const messages = [
    { id: "msg_1", type: "user" },
    { id: "msg_2", type: "compaction", status: "completed" },
    { id: "msg_3", type: "assistant", tokens, model: { id: "previous", providerID: "remote" } },
    { id: "msg_reverted", type: "user" },
  ];
  const session = { id: "ses_test", server: { data: { session: {
    get: () => ({ tokens, model: { id: "selected" }, revert: { messageID: "msg_reverted" } }),
    message: { list: () => messages },
  } } } };
  let capacity = 120;
  bindUsageDashboard({ id: "context", layout: { open: (...args) => opened.push(args) } });
  const getSnapshot = target => readUsageSnapshot(target, (list, revert) => {
    assert.equal(list, messages);
    assert.equal(revert, "msg_reverted");
    return list[2];
  }, (target, model) => {
    assert.equal(target, session);
    assert.equal(model.id, "previous");
    return { model: { limit: { context: capacity } } };
  }, new Set(["msg_1", "msg_reverted"]));
  assert.equal(getSnapshot({}), undefined);
  const view = getSnapshot(session);
  assert.equal(view.usage, 96);
  assert.equal(view.remaining, 5);
  assert.equal(view.total.hit, 60);
  assert.equal(view.turns, 1);
  assert.equal(view.compactions, 1);
  openUsageDashboard(session);
  assert.deepEqual(opened, [["context:main", session, { tab: "select" }]]);
  capacity = undefined;
  assert.equal(getSnapshot(session).capacity, undefined);
  messages.length = 0;
  assert.equal(getSnapshot(session).usage, undefined);
});

test("session turns include all user-message pages without loading more of the chat", async () => {
  const user = id => ({ id, type: "user" });
  const calls = [];
  const { signal } = new AbortController();
  const client = { message: { list: async (query, options) => {
    calls.push(query);
    assert.equal(options.signal, signal);
    return query.cursor ? { data: [user("msg_03"), user("msg_05")], cursor: { next: null } }
      : { data: [user("msg_01"), user("msg_03"), { id: "msg_02", type: "assistant" }], cursor: { next: "older" } };
  } } };
  const ids = await loadUserTurnIDs(client, "ses_test", signal);
  assert.deepEqual(calls, [
    { sessionID: "ses_test", type: "user", limit: 200, order: "asc" },
    { sessionID: "ses_test", type: "user", limit: 200, cursor: "older" },
  ]);
  const info = {};
  let loaded = [user("msg_05"), user("msg_07")];
  const session = { id: "ses_test", server: { data: { session: { get: () => info, message: { list: () => loaded } } } } };
  const snapshot = history => readUsageSnapshot(session, () => undefined, () => undefined, history);
  assert.equal(snapshot().turns, undefined, "Do not display a partial total while reading");
  assert.equal(snapshot(ids).turns, 4, "Include a live turn without counting duplicates");
  loaded = [user("msg_03"), ...loaded];
  assert.equal(snapshot(ids).turns, 4, "Scrolling back does not change total turns");
  info.revert = { messageID: "msg_04" };
  assert.equal(snapshot(ids).turns, 2, "Apply undo even if its boundary is outside the chat page");
});

test("turn pagination stops on session cancellation or a repeated cursor", async () => {
  const controller = new AbortController();
  let requests = 0;
  const page = { data: [], cursor: { next: "repeated" } };
  const client = { message: { list: async () => {
    requests++;
    controller.abort();
    return page;
  } } };
  await assert.rejects(loadUserTurnIDs(client, "ses_old", controller.signal), { name: "AbortError" });
  assert.equal(requests, 1);
  await assert.rejects(loadUserTurnIDs({ message: { list: async () => page } }, "ses_new", new AbortController().signal), /Repeated usage cursor/);
});

test("detail stats span paginated steps, merge live updates and exclude staged undo", async () => {
  const step = (id, created, firstToken, streamed, completed) => ({ id, type: "assistant", agent: "build",
    model: { id: "example", providerID: "local" }, time: { created, firstToken, streamed, completed }, tokens,
    content: [{ type: "text", text: "Do not retain message content" }] });
  const first = step("msg_1", 0, 500, 1500, 2000);
  const second = step("msg_2", 2000, 3000, 5000, 5000);
  const { signal } = new AbortController();
  const stored = await loadSessionSteps({ message: { list: async (query, options) => {
    assert.equal(options.signal, signal);
    assert.equal(query.type, "assistant");
    return query.cursor ? { data: [second], cursor: {} } : { data: [first], cursor: { next: "next" } };
  } } }, "ses_test", signal);
  assert.equal(stored.get("msg_1").content, undefined);
  const live = step("msg_2", 2000, 3000, 4000, 5000);
  const failed = { ...step("msg_3", 5000, 5100, 6000, 6000), error: {} };
  const result = summarizeSessionSteps(stored, [live, failed], "msg_4");
  assert.equal(result.steps, 3);
  assert.equal(result.samples, 2);
  assert.equal(result.generated, 30);
  assert.equal(result.rate, 15);
  assert.equal(result.endToEndRate, 6);
  assert.deepEqual(result.speedTrend, [
    { latest: 15, session: 15, endToEnd: 7.5, peak: 15 },
    { latest: 15, session: 15, endToEnd: 6, peak: 15 },
  ]);
  assert.equal(result.p50, 750);
  assert.equal(result.latestFirst, 1000);
  assert.deepEqual(result.context, [115, 115, 115]);
  assert.deepEqual(result.models, [{ agent: "build", model: "local/example", tokens: 345 }]);
  const reverted = summarizeSessionSteps(stored, [live], "msg_2");
  assert.equal(reverted.steps, 1);
  assert.deepEqual(reverted.speedTrend, result.speedTrend.slice(0, 1));
});

test("speed trends keep cumulative rates and peaks even when old chart points are trimmed", () => {
  const steps = Array.from({ length: 26 }, (_, index) => {
    const created = index * 7000;
    const streamMs = index === 0 ? 500 : 2000;
    return { id: `msg_${String(index).padStart(2, "0")}`, type: "assistant", tokens,
      time: { created, firstToken: created + 1000, streamed: created + 1000 + streamMs, completed: created + 1000 + streamMs + 500 } };
  });
  const { speedTrend, rate, endToEndRate, peak } = summarizeSessionSteps(new Map(), steps);
  assert.equal(speedTrend.length, 24);
  assert.deepEqual(speedTrend[0], { latest: 7.5, session: 10, endToEnd: 5, peak: 30 });
  assert.deepEqual(speedTrend.at(-1), { latest: 7.5, session: rate, endToEnd: endToEndRate, peak });
});

test("Token card uses local day and month boundaries and direct-child session totals", async () => {
  const { signal } = new AbortController();
  const starts = [];
  const now = new Date(2026, 10, 18, 17, 30);
  const client = { session: {
    stats: async (query, options) => {
      starts.push(query.from);
      assert.equal(query.to, now.getTime());
      assert.equal(options.signal, signal);
      return { tokens };
    },
    list: async (query, options) => {
      assert.equal(query.parentID, "ses_test");
      assert.equal(options.signal, signal);
      return { data: [{ id: "ses_child", parentID: "ses_test", title: "Explore", tokens }, { id: "ses_other", tokens }], cursor: {} };
    },
  } };
  await loadPeriodUsage(client, "day", signal, now);
  await loadPeriodUsage(client, "month", signal, now);
  assert.deepEqual(starts, [+new Date(2026, 10, 18), +new Date(2026, 10, 1)]);
  assert.deepEqual(await loadChildUsage(client, "ses_test", signal), [{ name: "Explore", tokens: 115 }]);
});

test("footer quotas match the selected provider and applicable budget", () => {
  const data = { go: { rolling: { percent: 76, resetsAt: 1234 }, weekly: { percent: 19 } }, budgets: [
    { coverage: "models", per: "model", limit: 20, spent: 19, models: [{ providerID: "opencode", modelID: "target", spent: 5 }] },
    { coverage: "all", per: "set", limit: 10, spent: 9 },
  ] };
  assert.deepEqual(quotaMeters(data, { providerID: "sub2api" }), []);
  assert.deepEqual(quotaMeters(data, { providerID: "opencode-go" }).map(row => row.remaining), [24, 81]);
  assert.deepEqual(quotaMeters(data, { providerID: "opencode", modelID: "target" }).map(row => row.remaining), [10, 75]);
});

test("dashboard reads only requested statistics through the owning server's native client", async () => {
  const now = new Date(2026, 10, 2, 12);
  const { signal } = new AbortController();
  const client = { session: { stats: async (query, options) => {
    assert.equal(options.signal, signal);
    assert.equal(query.to, now.getTime());
    assert.equal(query.from, new Date(2026, 9, 27, 0).getTime());
    assert.equal(query.tools, "none");
    assert.equal(query.timezone, Intl.DateTimeFormat().resolvedOptions().timeZone);
    return { activity: [], models: [] };
  } }, usage: { limits: async (query, options) => {
    assert.deepEqual(query, { location: { directory: "D:/target" } });
    assert.equal(options.signal, signal);
    return { data: null };
  } } };
  const session = { client, directory: "D:/target" };
  assert.equal((await loadDashboardView("activity", session, signal, now)).status, "ready");
  assert.deepEqual(await loadDashboardView("quota", session, signal), { status: "ready", data: null });
  assert.deepEqual(await loadDashboardView("quota", { client: {} }, signal), { status: "unsupported" });
});
