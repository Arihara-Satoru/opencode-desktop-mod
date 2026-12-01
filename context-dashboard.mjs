const metric = value => Number.isFinite(value) && value >= 0 ? value : undefined;
const count = value => Number.isSafeInteger(value) && value >= 0 ? value : undefined;

export function tokenUsage(tokens) {
  const input = count(tokens?.input);
  const output = count(tokens?.output);
  const reasoning = count(tokens?.reasoning);
  const read = count(tokens?.cache?.read);
  const write = count(tokens?.cache?.write);
  if ([input, output, reasoning, read, write].some(value => value === undefined)) return;
  const prompt = input + read + write;
  return { input, output, reasoning, read, write, total: prompt + output + reasoning,
    hit: prompt > 0 ? read / prompt * 100 : undefined };
}

export function usageByModel(models) {
  const groups = new Map();
  for (const { model, tokens } of models) {
    if (!model?.providerID || !model?.id) continue;
    // The server groups by model plus variant. Combine variants of the same
    // model before sorting, and calculate a weighted cache rate from totals.
    const key = `${model.providerID}/${model.id}`;
    const usage = tokenUsage(tokens);
    const group = groups.get(key) ?? { total: 0, prompt: 0, read: 0 };
    if (!usage) group.incomplete = true;
    else {
      group.total += usage.total;
      group.prompt += usage.input + usage.read + usage.write;
      group.read += usage.read;
    }
    groups.set(key, group);
  }
  return [...groups].map(([key, { total, prompt, read, incomplete }]) => ({
    key, total: incomplete ? undefined : total, hit: !incomplete && prompt > 0 ? read / prompt * 100 : undefined,
  })).sort((a, b) => (b.total ?? 0) - (a.total ?? 0));
}

export function requestTiming(message) {
  const { created, firstToken, streamed, completed } = message?.time ?? {};
  const tokens = tokenUsage(message?.tokens);
  const first = Number.isFinite(created) && Number.isFinite(firstToken) && firstToken >= created ? firstToken - created : undefined;
  const streamMs = (streamed ?? completed) - firstToken;
  return {
    first,
    rate: first != null && !message.error && tokens && tokens.output + tokens.reasoning > 0 &&
      Number.isFinite(streamMs) && streamMs >= 100
      ? (tokens.output + tokens.reasoning) * 1000 / streamMs : undefined,
  };
}

function projectStep(message) {
  return { id: message.id, type: "assistant", time: { ...message.time }, tokens: tokenUsage(message.tokens),
    model: message.model?.id ? { id: message.model.id, providerID: message.model.providerID } : undefined,
    agent: message.agent, timing: requestTiming(message) };
}

export async function loadSessionSteps(client, sessionID, signal) {
  const steps = new Map();
  await scanPages((query, options) => client.message.list(query, options), { sessionID, type: "assistant" }, signal, message => {
    if (message.type === "assistant") steps.set(message.id, projectStep(message));
  });
  return steps;
}

export function summarizeSessionSteps(history, messages, revert) {
  const steps = new Map(history);
  for (const message of messages) {
    if (message.type === "assistant") steps.set(message.id, projectStep(message));
  }
  const visible = [...steps.values()].filter(step => !revert || step.id < revert)
    .sort((a, b) => (a.time.created ?? 0) - (b.time.created ?? 0) || a.id.localeCompare(b.id));
  const models = new Map();
  const context = [], speedTrend = [], firstTimes = [];
  let generated = 0, streamMs = 0, endToEndMs = 0, peak;
  for (const step of visible) {
    const { agent, model, timing, time, tokens } = step;
    if (tokens) {
      context.push(tokens.total);
      if (model?.providerID) {
        const key = `${agent ?? ""}\0${model.providerID}/${model.id}`;
        const group = models.get(key) ?? { agent, model: `${model.providerID}/${model.id}`, tokens: 0 };
        group.tokens += tokens.total;
        models.set(key, group);
      }
    }
    if (timing.rate == null) continue;
    const end = time.streamed ?? time.completed;
    generated += tokens.output + tokens.reasoning;
    streamMs += end - time.firstToken;
    endToEndMs += Math.max(end, Number.isFinite(time.completed) ? time.completed : end) - time.created;
    firstTimes.push(timing.first);
    peak = Math.max(peak ?? 0, timing.rate);
    speedTrend.push({ latest: timing.rate, session: generated * 1000 / streamMs,
      endToEnd: generated * 1000 / endToEndMs, peak });
    if (speedTrend.length > 24) speedTrend.shift();
  }
  const latestFirst = firstTimes.at(-1);
  firstTimes.sort((a, b) => a - b);
  const mid = Math.floor(firstTimes.length / 2);
  const p50 = firstTimes.length % 2 ? firstTimes[mid] : (firstTimes[mid - 1] + firstTimes[mid]) / 2;
  const last = speedTrend.at(-1);
  return {
    steps: history ? visible.length : undefined,
    samples: firstTimes.length, speedTrend, context: context.slice(-60), latestFirst,
    generated, streamMs, endToEndMs, rate: last?.session, endToEndRate: last?.endToEnd,
    p50: Number.isFinite(p50) ? p50 : undefined, peak,
    models: [...models.values()].sort((a, b) => b.tokens - a.tokens),
  };
}

export const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
const whole = new Intl.NumberFormat();
export const decimal = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
export const usd = new Intl.NumberFormat(undefined, { currency: "USD", style: "currency", maximumFractionDigits: 4 });
export const show = (value, formatter = whole, suffix = "") => value == null ? "—" : `${formatter.format(value)}${suffix}`;
export const percent = value => show(value, decimal, "%");
export const speed = value => show(value, decimal, " tok/s");
export const duration = value => value == null ? "—" : value < 1000 ? show(value, whole, " ms") : show(value / 1000, decimal, " s");

async function scanPages(list, query, signal, visit) {
  const cursors = new Set();
  let cursor;
  do {
    signal.throwIfAborted();
    const page = await list({ ...query, limit: 200,
      ...(cursor ? { cursor } : { order: "asc" }) }, { signal });
    signal.throwIfAborted();
    if (!Array.isArray(page?.data) || !page.cursor) throw new Error("Invalid usage page");
    for (const entry of page.data) visit(entry);
    cursor = page.cursor.next;
    if (cursor && cursors.has(cursor)) throw new Error("Repeated usage cursor");
    if (cursor) cursors.add(cursor);
  } while (cursor);
}

// Keep IDs (not message contents) to merge live turns and apply staged undo.
export async function loadUserTurnIDs(client, sessionID, signal) {
  const ids = new Set();
  await scanPages((query, options) => client.message.list(query, options), { sessionID, type: "user" }, signal, message => {
    if (message.type === "user") ids.add(message.id);
  });
  return ids;
}

export async function loadChildUsage(client, sessionID, signal) {
  const children = new Map();
  await scanPages((query, options) => client.session.list(query, options), { parentID: sessionID }, signal, child => {
    if (child.parentID === sessionID) children.set(child.id, { name: child.title ?? child.agent ?? child.id, tokens: tokenUsage(child.tokens)?.total });
  });
  return [...children.values()].sort((a, b) => (b.tokens ?? 0) - (a.tokens ?? 0));
}

export function loadPeriodUsage(client, period, signal, now = new Date()) {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  if (period === "month") start.setDate(1);
  else if (period === "week") start.setDate(start.getDate() - 6);
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return client.session.stats({ from: start.getTime(), to: now.getTime(), timezone, tools: "none" }, { signal })
    .then(data => ({ data, start }));
}

function countSessionTurns(ids, messages, revert) {
  if (!ids) return;
  // Match the native visibleUserMessages filter, even when the undo boundary
  // is an assistant message or isn't in the currently loaded page.
  const beforeRevert = id => !revert || id < revert;
  let turns = 0;
  for (const id of ids) if (beforeRevert(id)) turns++;
  for (const message of messages) {
    if (message.type === "user" && !ids.has(message.id) && beforeRevert(message.id)) turns++;
  }
  return turns;
}

export function readUsageSnapshot(session, lastAssistant, resolveModel, userTurnIDs, stepHistory) {
  if (!session?.id) return;
  const data = session.server.data.session;
  const info = data.get(session.id);
  const messages = data.message.list(session.id);
  const revert = info?.revert?.messageID;
  const latest = lastAssistant(messages, revert);
  const current = tokenUsage(latest?.tokens);
  const model = latest?.model && resolveModel(session, latest.model)?.model;
  const limit = current && metric(model?.limit?.context);
  const capacity = limit > 0 ? limit : undefined;
  const boundary = revert ? messages.findIndex(message => message.id === revert) : messages.length;
  let compactions = 0;
  const rates = [];
  for (let index = boundary - 1; index >= 0; index--) {
    const message = messages[index];
    if (message.type === "compaction" && message.status === "completed") compactions++;
    if (message.type === "assistant" && rates.length < 12) {
      const { rate } = requestTiming(message);
      if (rate != null) rates.push(rate);
    }
  }
  return { current, capacity, usage: capacity ? Math.round(current.total / capacity * 100) : undefined,
    remaining: capacity ? Math.max(0, capacity - current.total) : undefined,
    total: tokenUsage(info?.tokens), cost: metric(info?.cost), model: model?.name ?? latest?.model?.id,
    timing: requestTiming(latest), rates: rates.reverse(), turns: countSessionTurns(userTurnIDs, messages, revert),
    compactions: boundary < 0 ? undefined : compactions,
    detail: stepHistory ? summarizeSessionSteps(stepHistory, messages, revert) : undefined };
}

// The original Context plugin registers its own tab; keep its native layout
// action available to the toolbar without placing anything above the composer.
let openDashboard;
export function bindUsageDashboard(ctx) {
  openDashboard = session => ctx.layout.open(`${ctx.id}:main`, session, { tab: "select" });
}

export const openUsageDashboard = session => openDashboard?.(session);

export function quotaMeters(data, selection) {
  const provider = selection?.providerID;
  if (provider === "opencode-go") {
    return [["rolling", "5h", "5 小时"], ["weekly", "周", "本周"], ["monthly", "月", "本月"]].flatMap(([key, short, label]) => {
      const meter = data?.go?.[key];
      const used = metric(meter?.percent);
      return used == null || used > 100 ? [] : [{ short, label, remaining: meter.limited ? 0 : 100 - used, resetsAt: meter.resetsAt }];
    });
  }
  if (provider !== "opencode" || !Array.isArray(data?.budgets)) return [];
  return data.budgets.flatMap((budget, index) => {
    const model = budget.models?.find(model => model.providerID === provider && model.modelID === (selection.id ?? selection.modelID));
    if (budget.coverage !== "all" && !model) return [];
    const limit = metric(budget.limit);
    const spent = metric(budget.per === "model" ? model?.spent : budget.spent);
    if (limit == null || spent == null) return [];
    const left = Math.max(0, limit - spent);
    return [{ short: "预算", label: `Console 预算 ${index + 1}`, remaining: limit > 0 ? left / limit * 100 : 0,
      resetsAt: budget.resetsAt, amount: `${show(left, usd)} / ${show(limit, usd)}` }];
  }).sort((a, b) => a.remaining - b.remaining);
}

// These extra dashboard requests run only on their selected view.
export function loadDashboardView(view, session, signal, now = new Date()) {
  const client = session?.client;
  if (view === "quota" && client?.usage?.limits) {
    const location = session.directory ? { directory: session.directory } : undefined;
    return client.usage.limits({ location }, { signal }).then(result => ({ status: "ready", data: result.data }));
  }
  if (view === "activity" && client?.session?.stats) {
    return loadPeriodUsage(client, "week", signal, now).then(result => ({ status: "ready", ...result }));
  }
  return Promise.resolve({ status: "unsupported" });
}

const styles = `
.oc-usage-dashboard { display:grid; gap:12px; min-width:0; color:var(--v2-text-text-base,var(--text-base)); font:inherit; font-size:12px; }
.oc-usage-dashboard h3 { margin:0; font-size:14px; font-weight:600; }
.oc-usage-dashboard nav { display:flex; gap:4px; flex-wrap:wrap; }
.oc-usage-dashboard button { padding:4px 9px; border-radius:6px; border:1px solid transparent; cursor:pointer; color:inherit; }
.oc-usage-dashboard button:hover,.oc-usage-dashboard button[aria-pressed="true"] { background:var(--v2-background-bg-layer-03,var(--surface-raised-base)); border-color:var(--v2-border-border-base,var(--border-base)); }
.oc-usage-dashboard .oc-usage-body { display:grid; gap:12px; padding:12px; border:1px solid var(--v2-border-border-base,var(--border-base)); border-radius:9px; }
.oc-usage-dashboard .oc-usage-grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,95px),1fr)); gap:12px; margin:0; }
.oc-usage-dashboard dt,.oc-usage-dashboard .oc-usage-note { color:var(--v2-text-text-muted,var(--text-weak)); }
.oc-usage-dashboard dd { margin:2px 0 0; font-variant-numeric:tabular-nums; font-weight:600; overflow-wrap:anywhere; }
.oc-usage-dashboard p { margin:0; }
.oc-usage-dashboard .oc-usage-chart { display:grid; grid-template-columns:repeat(7,minmax(0,1fr)); gap:4px; padding:0; margin:0; text-align:center; list-style:none; }
.oc-usage-dashboard .oc-usage-bar { height:42px; display:flex; align-items:end; justify-content:center; }
.oc-usage-dashboard .oc-usage-bar i { display:block; width:min(100%,26px); border-radius:3px; background:currentColor; opacity:.55; }
.oc-usage-dashboard .oc-usage-row { display:flex; flex-wrap:wrap; justify-content:space-between; column-gap:12px; padding:6px 0; border-bottom:1px solid var(--v2-border-border-base,var(--border-base)); overflow-wrap:anywhere; }
.oc-usage-dashboard .oc-usage-scroll { max-height:220px; overflow:auto; }
`;

function element(doc, tag, text, className) {
  const node = doc.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function cards(doc, rows) {
  const grid = element(doc, "dl", null, "oc-usage-grid");
  for (const [label, value] of rows) {
    const item = element(doc, "div");
    item.append(element(doc, "dt", label), element(doc, "dd", value));
    grid.append(item);
  }
  return grid;
}

function summary(doc, tokens, cost) {
  return cards(doc, [
    ["累计 Token", show(tokens?.total)], ["未缓存输入", show(tokens?.input)],
    ["输出 / 推理", `${show(tokens?.output)} / ${show(tokens?.reasoning)}`],
    ["缓存读 / 写", `${show(tokens?.read)} / ${show(tokens?.write)}`],
    ["累计缓存命中率", percent(tokens?.hit)], ["记录费用（USD）", show(metric(cost), usd)],
  ]);
}

const note = (doc, text) => element(doc, "p", text, "oc-usage-note");
const dateKey = date => [date.getFullYear(), ...[date.getMonth() + 1, date.getDate()].map(part => String(part).padStart(2, "0"))].join("-");

function activity(doc, { data, start }) {
  if (!data || !start || !Array.isArray(data.activity) || !Array.isArray(data.models)) return [note(doc, "服务端未返回统计数据。")];
  const byDay = new Map(data.activity.map(day => [day.date, count(day.steps) ?? 0]));
  const days = Array.from({ length: 7 }, (_, index) => {
    const date = new Date(start);
    date.setDate(date.getDate() + index);
    return { date, steps: byDay.get(dateKey(date)) ?? 0 };
  });
  const peak = Math.max(1, ...days.map(day => day.steps));
  const chart = element(doc, "ol", null, "oc-usage-chart");
  chart.setAttribute("aria-label", "按日统计的模型步骤数");
  for (const { date, steps } of days) {
    const label = date.toLocaleDateString(undefined, { month: "numeric", day: "numeric" });
    const item = element(doc, "li");
    item.title = `${label}：${show(steps)} 步`;
    item.setAttribute("aria-label", item.title);
    const bar = element(doc, "div", null, "oc-usage-bar");
    const fill = element(doc, "i");
    fill.style.height = `${steps / peak * 100}%`;
    bar.append(fill);
    item.append(bar, element(doc, "span", label));
    chart.append(item);
  }
  const models = element(doc, "div", null, "oc-usage-scroll");
  const entries = usageByModel(data.models);
  for (const { key, total, hit } of entries) {
    const row = element(doc, "div", null, "oc-usage-row");
    row.append(element(doc, "span", key), element(doc, "strong", `${show(total, compact)} Token · 缓存 ${percent(hit)}`));
    models.append(row);
  }
  return [note(doc, "当前服务器的跨会话统计 · 按本机时区汇总"), summary(doc, tokenUsage(data.tokens), data.cost),
    note(doc, "每日活动 · 模型步骤数"), chart, note(doc, "按模型用量"), entries.length ? models : note(doc, "这 7 天没有模型用量记录。")];
}

function quota(doc, data) {
  if (!data) return [note(doc, "当前连接未提供 OpenCode Go / Console 额度。第三方提供商的余额不会根据 Token 推算。")];
  const rows = [];
  const reset = value => Number.isFinite(value) && value > 0 && Number.isFinite(new Date(value).getTime()) ? ` · 重置 ${new Date(value).toLocaleString()}` : "";
  for (const [key, label] of [["rolling", "Go · 5 小时"], ["weekly", "Go · 周"], ["monthly", "Go · 月"]]) {
    const meter = data.go?.[key];
    const used = metric(meter?.percent);
    if (used == null || used > 100) continue;
    rows.push([label, `${meter.limited ? "已限额" : `剩余 ${percent(100 - used)}`}${reset(meter.resetsAt)}`]);
  }
  const budgets = Array.isArray(data.budgets) ? data.budgets : [];
  for (const [index, budget] of budgets.entries()) {
    const limit = metric(budget.limit);
    if (limit == null) continue;
    const label = `Console 预算 ${index + 1}`;
    const amounts = budget.per === "model" && Array.isArray(budget.models)
      ? budget.models.map(model => [model.name ?? model.modelID, metric(model.spent)])
      : [[null, budget.per === "model" ? undefined : metric(budget.spent)]];
    for (const [model, spent] of amounts) {
      const left = spent == null ? "剩余 —" : `剩余 ${show(Math.max(0, limit - spent), usd)}`;
      rows.push([model ? `${label} · ${model}` : label, `${left} / ${show(limit, usd)}${reset(budget.resetsAt)}`]);
    }
  }
  const list = element(doc, "dl", null, "oc-usage-scroll");
  list.style.margin = "0";
  for (const [label, value] of rows) {
    const row = element(doc, "div", null, "oc-usage-row");
    row.append(element(doc, "dt", label), element(doc, "dd", value));
    list.append(row);
  }
  return [note(doc, `OpenCode 账户额度${data.workspace?.name ? ` · ${data.workspace.name}` : ""} · 以服务端返回为准`),
    rows.length ? list : note(doc, "当前工作区没有可显示的 Go 额度或 Console 预算。")];
}

export function contextDashboard(readSession, readLatest, effect, cleanup, memo, doc = document) {
  const root = element(doc, "section", null, "oc-usage-dashboard");
  root.setAttribute("aria-label", "用量仪表盘");
  const css = element(doc, "style", styles);
  const header = element(doc, "h3", "用量仪表盘");
  const nav = element(doc, "nav");
  nav.setAttribute("aria-label", "用量视图");
  const body = element(doc, "div", null, "oc-usage-body");
  const views = [["session", "当前会话"], ["activity", "近 7 天"], ["quota", "额度"]];
  let view = "session";
  let request;
  const target = memo(() => {
    const session = readSession();
    return { key: session.key, id: session.id, directory: session.directory, server: session.server, client: session.server.client };
  }, undefined, { equals: (a, b) => !!a && a.key === b.key && a.id === b.id && a.directory === b.directory && a.server === b.server && a.client === b.client });
  const totals = memo(() => {
    const { id, server } = target();
    const info = id ? server.data.session.get(id) : undefined;
    return { tokens: tokenUsage(info?.tokens), cost: info?.cost };
  });
  const timing = memo(() => requestTiming(readLatest()), undefined, { equals: (a, b) => !!a && a.first === b.first && a.rate === b.rate });

  function renderSession() {
    const { tokens, cost } = totals();
    const { first, rate } = timing();
    body.replaceChildren(note(doc, "当前会话累计"), summary(doc, tokens, cost),
      note(doc, "最近有用量记录的模型步骤"), cards(doc, [["生成速度（估算）", speed(rate)], ["首 Token 延迟", duration(first)]]),
      note(doc, "命中率＝缓存读取 ÷（未缓存输入＋缓存读取＋缓存写入）。上下文占用见下方；记录费用不等于账单。"));
  }

  function renderView(session) {
    request?.abort();
    request = undefined;
    for (const button of nav.children) button.setAttribute("aria-pressed", String(button.dataset.view === view));
    if (view === "session") return renderSession();
    const selected = view;
    const controller = new AbortController();
    request = controller;
    const loading = note(doc, "正在读取…");
    loading.setAttribute("role", "status");
    body.replaceChildren(loading);
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]);
    const refresh = element(doc, "button", "刷新");
    refresh.type = "button";
    refresh.addEventListener("click", () => renderView(target()));
    Promise.resolve().then(() => {
      signal.throwIfAborted();
      return loadDashboardView(selected, session, signal);
    }).then(result => {
      if (controller.signal.aborted) return;
      const nodes = result.status === "unsupported" ? [note(doc, "当前服务器版本未提供此用量接口。")]
        : selected === "activity" ? activity(doc, result) : quota(doc, result.data);
      body.replaceChildren(...nodes, refresh);
    }).catch(() => {
      if (controller.signal.aborted) return;
      body.replaceChildren(note(doc, "读取失败。请检查当前服务器连接后重试。"), refresh);
    });
  }

  for (const [id, label] of views) {
    const button = element(doc, "button", label);
    button.type = "button";
    button.dataset.view = id;
    button.addEventListener("click", () => { view = id; renderView(target()); });
    nav.append(button);
  }
  root.append(css, header, nav, body);
  let previous = target();
  renderView(previous);
  effect(() => {
    const session = target();
    if (session === previous) return;
    previous = session;
    // Session switches (including server and directory changes) never carry
    // over the previous account's response or trigger hidden stats requests.
    if (view !== "session") {
      view = "session";
      renderView(session);
    }
  });
  effect(() => {
    // Keep tracking these values while another view is selected so the native
    // session store and timing memo follow the same session when it changes.
    totals();
    timing();
    if (view === "session") renderSession();
  });
  cleanup(() => request?.abort());
  return root;
}
