import { compact, decimal, show, percent, speed, duration, usd, quotaMeters, loadUserTurnIDs, loadSessionSteps, loadChildUsage, loadPeriodUsage, tokenUsage, readUsageSnapshot, openUsageDashboard } from "./context-dashboard.mjs";

const groups = [["speed", "生成速度"], ["tokens", "Token 与缓存"], ["quota", "账户额度"], ["context", "上下文窗口"]];
const speedModes = {
  session: { label: "会话解码", trend: "会话累计解码速率", value: stats => stats?.detail?.rate },
  endToEnd: { label: "端到端速率", trend: "会话累计端到端速率", value: stats => stats?.detail?.endToEndRate },
  latest: { label: "最新解码", trend: "最近步骤解码速率", value: stats => stats?.detail?.speedTrend.at(-1)?.latest ?? stats?.rates.at(-1) ?? stats?.timing.rate },
  peak: { label: "解码峰值", trend: "会话解码峰值走势", value: stats => stats?.detail?.peak },
};
const speedModeKey = "opencode-desktop-mod.usage-speed-mode";
const styles = `
.oc-usage-strip,.oc-usage-pop { --usage-text:var(--v2-text-text-base,#26272a); --usage-muted:var(--v2-text-text-muted,#626770); --usage-line:var(--v2-border-border-base,#e4e5e8); --usage-hover:var(--v2-background-bg-layer-02,#f5f6f7); --usage-blue:var(--v2-state-fg-info,light-dark(#2362a3,#8fc3ff)); --usage-amber:var(--v2-state-fg-warning,light-dark(#8c5a13,#f1bd67)); --usage-red:var(--v2-state-fg-danger,light-dark(#a63e39,#ff9f96)); color:var(--usage-text); font:inherit; font-size:12px; font-variant-numeric:tabular-nums; }
.oc-usage-strip { display:flex; flex:none; align-items:center; gap:1px; margin-inline-end:7px; white-space:nowrap; line-height:1; }
.oc-usage-strip[hidden],.oc-usage-strip button[hidden] { display:none; }
.oc-usage-strip button,.oc-usage-pop button { appearance:none; border:0; background:transparent; color:inherit; font:inherit; cursor:pointer; }
.oc-usage-strip button { display:inline-flex; flex:none; align-items:center; gap:4px; height:26px; padding:0 4px; border-radius:6px; }
.oc-usage-strip button:hover,.oc-usage-strip button:not([data-kind=toggle])[aria-expanded=true],.oc-usage-pop button:hover { background:var(--usage-hover); }
.oc-usage-strip button:focus-visible,.oc-usage-pop button:focus-visible { outline:1px solid var(--usage-blue); outline-offset:-1px; }
.oc-usage-strip svg { width:14px; height:14px; flex:none; color:var(--usage-muted); }
.oc-usage-strip button[data-kind=toggle],.oc-usage-strip button[data-kind=all] { width:20px; justify-content:center; padding:0; }
.oc-usage-strip button[data-kind=toggle] svg { width:12px; height:12px; }
.oc-usage-strip[data-density=compact] :is(.oc-usage-unit,[data-kind=quota] .oc-usage-extra),.oc-usage-strip[data-density=icons] .oc-usage-value { display:none; }
.oc-usage-strip[data-density=icons] button:not([data-kind=toggle]) { width:23px; justify-content:center; padding:0; }
.oc-usage-strip:not([data-density=single]) button[data-kind=all],.oc-usage-strip[data-density=single] button:not(:is([data-kind=toggle],[data-kind=all])) { display:none; }
.oc-usage-strip button[data-kind=toggle][aria-expanded=false] svg { transform:rotate(180deg); }
.oc-usage-strip b,.oc-usage-pop b { font-weight:650; }
.oc-usage-strip .oc-usage-muted,.oc-usage-pop .oc-usage-muted { color:var(--usage-muted); }
.oc-usage-strip .oc-usage-accent,.oc-usage-pop .oc-usage-accent { color:var(--usage-blue); }
.oc-usage-strip svg.oc-usage-ring { color:var(--usage-blue); transform:rotate(-90deg); }
.oc-usage-strip svg.oc-usage-ring[data-tone=warning] { color:var(--usage-amber); }
.oc-usage-strip svg.oc-usage-ring[data-tone=danger] { color:var(--usage-red); }
.oc-usage-strip svg.oc-usage-ring circle:first-child { stroke:var(--usage-line); }
.oc-usage-pop { position:fixed; inset:auto; margin:0; box-sizing:border-box; width:min(370px,calc(100vw - 16px)); max-height:calc(100vh - 16px); overflow:auto; overscroll-behavior:contain; padding:0; border:1px solid var(--usage-line); border-radius:12px; line-height:1.4; background:var(--v2-background-bg-base,light-dark(#fff,#212225)); box-shadow:var(--v2-elevation-floating,0 8px 28px #1112); }
.oc-usage-pop header { position:sticky; z-index:1; top:0; background:inherit; padding:11px 13px 10px; display:flex; align-items:center; justify-content:space-between; gap:8px; border-bottom:1px solid var(--usage-line); }
.oc-usage-pop header strong { font-size:13px; font-weight:650; }
.oc-usage-pop header button { padding:3px 6px; border-radius:5px; color:var(--usage-blue); white-space:nowrap; }
.oc-usage-pop section { padding:10px 13px; display:grid; gap:8px; }
.oc-usage-pop section+section { border-top:1px solid var(--usage-line); }
.oc-usage-pop p,.oc-usage-pop dl,.oc-usage-pop dd { margin:0; }
.oc-usage-pop dl { display:grid; gap:5px; }
.oc-usage-pop dl div { display:flex; justify-content:space-between; gap:8px; align-items:baseline; }
.oc-usage-pop dt { color:var(--usage-muted); }
.oc-usage-pop dd { text-align:end; font-weight:550; overflow-wrap:anywhere; }
.oc-usage-pop .oc-usage-hero { display:flex; flex-wrap:wrap; justify-content:space-between; align-items:baseline; gap:6px 10px; }
.oc-usage-pop .oc-usage-hero b { font-size:26px; letter-spacing:-.035em; line-height:1.1; }
.oc-usage-pop .oc-usage-badge { color:var(--usage-blue); background:color-mix(in srgb,var(--usage-blue) 10%,transparent); padding:3px 6px; border-radius:5px; font-weight:600; }
.oc-usage-pop .oc-usage-breakdown { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:6px; padding-block:8px; border-block:1px solid var(--usage-line); }
.oc-usage-pop .oc-usage-breakdown div { display:grid; gap:3px; }
.oc-usage-pop .oc-usage-breakdown dd { text-align:start; font-size:14px; }
.oc-usage-pop .oc-usage-cluster { display:grid; gap:5px; padding-top:7px; border-top:1px solid var(--usage-line); min-width:0; }
.oc-usage-pop .oc-usage-chart { display:block; width:100%; height:34px; color:var(--usage-blue); }
.oc-usage-pop .oc-usage-heading { display:flex; align-items:baseline; justify-content:space-between; flex-wrap:wrap; gap:4px 8px; }
.oc-usage-pop .oc-usage-grid { grid-template-columns:repeat(2,minmax(0,1fr)); column-gap:12px; }
.oc-usage-pop .oc-usage-grid div { display:grid; }
.oc-usage-pop .oc-usage-grid dd { text-align:start; font-size:14px; }
.oc-usage-pop .oc-usage-speed-options { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:5px; }
.oc-usage-pop .oc-usage-speed-options button { display:grid; gap:3px; padding:5px 7px; border-radius:6px; text-align:start; box-shadow:inset 0 0 0 1px var(--usage-line); }
.oc-usage-pop .oc-usage-speed-options button b { font-size:14px; overflow-wrap:anywhere; }
.oc-usage-pop .oc-usage-speed-options button[aria-pressed=true] { background:color-mix(in srgb,var(--usage-blue) 10%,transparent); box-shadow:inset 0 0 0 1px var(--usage-blue); color:var(--usage-blue); }
.oc-usage-pop .oc-usage-list { max-height:112px; overflow:auto; }
.oc-usage-pop .oc-usage-list dt { overflow-wrap:anywhere; }
.oc-usage-pop .oc-usage-list dd { white-space:nowrap; }
.oc-usage-pop .oc-usage-bars div { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:2px 8px; }
.oc-usage-pop .oc-usage-bars .oc-usage-meter { grid-column:1/-1; width:100%; height:3px; }
.oc-usage-pop .oc-usage-actions { display:flex; flex-wrap:wrap; gap:5px; align-items:center; }
.oc-usage-pop .oc-usage-actions button { background:var(--usage-hover); padding:3px 7px; border-radius:5px; white-space:nowrap; }
.oc-usage-pop .oc-usage-actions button[aria-pressed=true] { box-shadow:inset 0 0 0 1px var(--usage-line); color:var(--usage-blue); }
.oc-usage-pop .oc-usage-actions button:disabled { opacity:.55; cursor:default; }
.oc-usage-pop .oc-usage-meter { display:flex; height:6px; overflow:hidden; border-radius:4px; background:var(--usage-line); }
.oc-usage-pop .oc-usage-meter i { height:100%; flex:none; background:var(--usage-blue); }
.oc-usage-pop .oc-usage-meter i:nth-child(2) { opacity:.55; }
.oc-usage-pop .oc-usage-meter i:nth-child(3) { background:var(--usage-muted); opacity:.75; }
.oc-usage-pop .oc-usage-meter i:nth-child(4) { background:var(--usage-muted); opacity:.45; }
`;

function node(doc, tag, text, className) {
  const value = doc.createElement(tag);
  if (text != null) value.textContent = text;
  if (className) value.className = className;
  return value;
}

function icon(doc, kind) {
  const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.35");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  if (kind === "context" || kind === "quota") {
    svg.classList.add("oc-usage-ring");
    svg.setAttribute("stroke-width", "2.2");
    for (let layer = 0; layer < 2; layer++) {
      const ring = doc.createElementNS(svg.namespaceURI, "circle");
      for (const [name, value] of [["cx", "8"], ["cy", "8"], ["r", "5.9"], ["pathLength", "100"]]) ring.setAttribute(name, value);
      svg.append(ring);
    }
  } else {
    const path = doc.createElementNS(svg.namespaceURI, "path");
    path.setAttribute("d", {
      speed: "M1 8h3l2-4 3 8 2-4h4",
      tokens: "M13 4c0 1.2-2.3 2.2-5 2.2S3 5.2 3 4s2.3-2.2 5-2.2 5 1 5 2.2ZM3 4v8c0 1.2 2.3 2.2 5 2.2s5-1 5-2.2V4M3 8c0 1.2 2.3 2.2 5 2.2s5-1 5-2.2",
      toggle: "m6 4 4 4-4 4",
      all: "M2 13.5h12M4 11V8m4 3V3m4 8V6",
    }[kind]);
    svg.append(path);
  }
  return svg;
}

function rows(doc, fields) {
  const list = node(doc, "dl");
  for (const [label, value] of fields) {
    const row = node(doc, "div");
    row.append(node(doc, "dt", label), node(doc, "dd", value));
    list.append(row);
  }
  return list;
}

function meter(doc, values) {
  const bar = node(doc, "div", null, "oc-usage-meter");
  bar.setAttribute("aria-hidden", "true");
  for (const value of values) {
    const part = node(doc, "i");
    part.style.width = `${Math.min(100, Math.max(0, value))}%`;
    bar.append(part);
  }
  return bar;
}

function sparkline(doc, values, label) {
  const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", "oc-usage-chart");
  svg.setAttribute("viewBox", "0 0 300 34");
  svg.setAttribute("preserveAspectRatio", "none");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", `${label}：${values.map(value => show(value, decimal)).join("、")}`);
  const min = Math.min(...values), span = Math.max(...values) - min || 1;
  const points = values.map((value, index) => `${1 + 298 * index / (values.length - 1)},${30 - 26 * (value - min) / span}`);
  const area = doc.createElementNS(svg.namespaceURI, "polygon");
  area.setAttribute("points", `1,34 ${points.join(" ")} 299,34`);
  area.setAttribute("fill", "currentColor");
  area.setAttribute("opacity", ".12");
  const line = doc.createElementNS(svg.namespaceURI, "polyline");
  line.setAttribute("points", points.join(" "));
  line.setAttribute("fill", "none");
  line.setAttribute("stroke", "currentColor");
  line.setAttribute("stroke-width", "1.5");
  line.setAttribute("vector-effect", "non-scaling-stroke");
  svg.append(area, line);
  return svg;
}

function renderDetail(doc, kind, stats, quotas, quotaStatus, options) {
  const section = node(doc, "section");
  const { current, total, timing = {}, rates = [], capacity, usage, remaining, turns, turnStatus, compactions, model, cost, detail } = stats ?? {};
  let container = section;
  const hero = (value, label, accent = false) => {
    const line = node(doc, "div", null, "oc-usage-hero");
    line.append(node(doc, "b", value), node(doc, "span", label, accent ? "oc-usage-badge" : "oc-usage-muted"));
    section.append(line);
  };
  const fields = (values, className) => {
    const list = rows(doc, values);
    if (className) list.className = className;
    container.append(list);
  };
  const note = value => container.append(node(doc, "p", value, "oc-usage-muted"));
  const cluster = (title, label) => {
    container = node(doc, "div", null, "oc-usage-cluster");
    section.append(container);
    if (title) {
      const heading = node(doc, "div", null, "oc-usage-heading");
      heading.append(node(doc, "b", title));
      if (label) heading.append(node(doc, "span", label, "oc-usage-muted"));
      container.append(heading);
    }
  };
  const actions = (...items) => {
    const group = node(doc, "div", null, "oc-usage-actions");
    for (const [action, label, pressed, disabled] of items) {
      const button = node(doc, "button", label);
      button.type = "button";
      button.dataset.action = action;
      button.disabled = !!disabled;
      if (pressed != null) button.setAttribute("aria-pressed", String(pressed));
      group.append(button);
    }
    container.append(group);
  };
  const countLabel = `${show(turns)} 轮 · ${show(detail?.steps)} 步`;
  const historyNote = () => {
    if (options.history === "loading") note("正在读取会话步骤…");
    if (options.history === "error") actions(["refresh-steps", "重试读取会话步骤"]);
  };
  if (kind === "speed") {
    const mode = options.speedMode;
    const metric = speedModes[mode];
    hero(speed(metric.value(stats)), `${metric.label} · 估算`);
    const trend = detail?.speedTrend.map(sample => sample[mode]) ?? (mode === "latest" ? rates : []);
    if (trend.length > 1) section.append(sparkline(doc, trend, `${metric.trend}（tok/s）`));
    else if (options.history === "ready") note("至少需要两次速度记录才能绘制趋势。");
    cluster();
    const choices = node(doc, "div", null, "oc-usage-speed-options");
    choices.setAttribute("role", "group");
    choices.setAttribute("aria-label", "速度显示口径");
    for (const [key, metric] of Object.entries(speedModes)) {
      const button = node(doc, "button");
      button.type = "button";
      button.dataset.action = `speed-${key}`;
      button.setAttribute("aria-pressed", String(key === mode));
      button.append(node(doc, "span", metric.label), node(doc, "b", speed(metric.value(stats))));
      choices.append(button);
    }
    container.append(choices);
    cluster();
    fields([["首 Token（P50 / 最新）", `${duration(detail?.p50)} / ${duration(detail?.latestFirst ?? timing.first)}`],
      ["解码 / 端到端耗时", `${duration(detail?.streamMs || undefined)} / ${duration(detail?.endToEndMs || undefined)}`],
      ["样本输出（含推理）", detail?.samples ? show(detail.generated, undefined, " tok") : "—"],
      ["会话样本", `${countLabel} · ${show(detail?.samples)} 次采样`]]);
    historyNote();
    note("速率按有计时数据的步骤计算；耗时为各步骤之和。");
  } else if (kind === "tokens") {
    hero(show(total?.total), `缓存命中 ${percent(total?.hit)}`, total?.hit != null);
    if (total?.total > 0) {
      section.append(meter(doc, [total.read, total.input + total.write, total.output + total.reasoning].map(value => value / total.total * 100)));
    }
    const breakdown = rows(doc, [["缓存读取", show(total?.read, compact)], ["未缓存输入", show(total?.input, compact)], ["输出", show(total?.output, compact)]]);
    breakdown.className = "oc-usage-breakdown";
    section.append(breakdown);
    fields([["今日用量", options.day?.status === "loading" ? "读取中…" : show(options.day?.value, compact, " tok")],
      ["本月用量", options.month?.status === "loading" ? "读取中…" : show(options.month?.value, compact, " tok")]], "oc-usage-grid");
    note("今日及本月统计：当前服务器 · 本机时区");
    if ([options.day, options.month].some(result => result?.status === "error")) actions(["refresh-tokens", "重试读取用量"]);
    cluster("智能体与模型拆分", "当前会话 · 未撤回步骤");
    if (detail?.models.length) fields(detail.models.map(row => [row.agent ? `${row.agent} · ${row.model}` : row.model, show(row.tokens, compact, " tok")]), "oc-usage-list");
    else if (options.history === "ready") note("暂无带模型用量的步骤。");
    historyNote();
    if (options.children?.value?.length) {
      cluster("子会话用量", "直接子会话 · 单独计量");
      fields(options.children.value.map(row => [row.name, show(row.tokens, compact, " tok")]), "oc-usage-list");
    } else if (options.children?.status === "error") actions(["refresh-children", "重试读取子会话"]);
    cluster("底栏缓存显示");
    actions(...[["total", "仅总量"], ["both", "总量 + 命中"], ["hit", "仅命中"]].map(([mode, label]) => [`cache-${mode}`, label, options.cacheMode === mode]));
    cluster();
    fields([["缓存写入 / 推理", `${show(total?.write)} / ${show(total?.reasoning)}`], ["最近一步命中率", percent(current?.hit)], ["会话记录费用", show(cost, usd)]]);
  } else if (kind === "context") {
    if (model) section.append(node(doc, "p", model, "oc-usage-muted"));
    hero(usage == null ? "—" : `${percent(usage)} 已用`, `${show(current?.total, compact)} / ${show(capacity, compact)} tok · 剩 ${show(remaining, compact)}`);
    if (capacity) section.append(meter(doc, [current.total / capacity * 100]));
    if (options.compact) {
      const label = { sending: "正在提交…", queued: "已提交压缩", busy: "会话运行中" }[options.compact] ?? "压缩上下文";
      actions(["compact", label, null, options.compact !== "ready" && options.compact !== "error"]);
    }
    if (options.compact === "error") note("提交压缩失败，可重试。");
    fields([["对话轮次", turnStatus === "loading" ? "读取中…" : show(turns)], ["模型步骤", show(detail?.steps)], ["已加载历史中的压缩", show(compactions)]]);
    if (turnStatus === "error") note("未能读取完整轮次，重新打开此详情可重试。");
    cluster("最新一步 Token 构成");
    if (current?.total > 0) {
      const buckets = [["缓存读取", current.read], ["未缓存输入", current.input], ["缓存写入", current.write], ["输出及推理", current.output + current.reasoning]];
      const values = buckets.map(([, value]) => value / current.total * 100);
      actions(["context-list", "清单", !options.contextBars], ["context-bars", "条形", options.contextBars]);
      const breakdown = rows(doc, buckets.map(([label, value], index) => [label, `${show(value, compact, " tok")} · ${percent(values[index])}`]));
      if (options.contextBars) {
        breakdown.className = "oc-usage-bars";
        values.forEach((value, index) => breakdown.children[index].append(meter(doc, [value])));
      }
      container.append(breakdown);
    } else note("最近没有带 Token 记录的模型步骤。");
    note("OpenCode 未提供按对话、系统提示词、技能和工具等分类的精确 Token 数据。");
    cluster();
    fields([["会话累计缓存命中率", percent(total?.hit)]]);
    const context = detail?.context ?? [];
    cluster("上下文趋势", `${context.length} 次记录`);
    if (context.length > 1) container.append(sparkline(doc, context, "最近步骤 Token 占用"));
    else if (options.history === "ready") note("至少需要两次 Token 记录才能绘制趋势。");
    historyNote();
  } else if (quotas.length) {
    for (const item of quotas) {
      fields([[item.label, `剩余 ${percent(item.remaining)}`]]);
      section.append(meter(doc, [item.remaining]));
      if (item.amount) note(item.amount);
      if (item.resetsAt > 0 && Number.isFinite(new Date(item.resetsAt).getTime())) note(`重置 ${new Date(item.resetsAt).toLocaleString()}`);
    }
  } else {
    note(quotaStatus === "loading" ? "正在读取 OpenCode 额度…" : quotaStatus === "error" ? "额度读取失败。可在仪表盘内刷新。" : "当前模型没有可读取的账户额度。");
  }
  return section;
}

function controlsWidth(track, style) {
  const widths = Array.from(track.children).map(child => child.getBoundingClientRect().width).filter(width => width > 0);
  return widths.reduce((a, b) => a + b, 0) + Math.max(0, widths.length - 1) * (parseFloat(style.columnGap) || 0);
}

export function mountUsageToolbar(controls, track, readSession, isNormal, readModel, lastAssistant, resolveModel, effect, cleanup, memo, signal) {
  // Solid clones the composer from a template. Its ownerDocument has no
  // window until the clone is inserted into the renderer's document.
  effect(() => attachUsageToolbar(controls, track, readSession, isNormal, readModel, lastAssistant, resolveModel, effect, cleanup, memo, signal));
}

function attachUsageToolbar(controls, track, readSession, isNormal, readModel, lastAssistant, resolveModel, effect, cleanup, memo, signal) {
  if (!controls?.isConnected || controls.dataset.slot !== "composer-controls" || track?.parentElement !== controls || !controls.parentElement) return;
  const doc = controls.ownerDocument;
  const win = doc.defaultView;
  if (!win?.ResizeObserver || !win.MutationObserver || !doc.body) return;
  const footer = controls.parentElement;
  const strip = node(doc, "div", null, "oc-usage-strip");
  const pop = node(doc, "div", null, "oc-usage-pop");
  if (!pop.showPopover) return;
  strip.hidden = true;
  strip.dataset.density = "single";
  strip.setAttribute("role", "group");
  strip.setAttribute("aria-label", "会话用量");
  pop.setAttribute("popover", "manual");
  pop.setAttribute("role", "region");
  const css = node(doc, "style", styles);
  const events = new AbortController();
  const on = (target, name, run, options = {}) => target.addEventListener(name, run, { ...options, signal: events.signal });
  const buttons = new Map();
  let stats, session, quotas = [], quotaStatus, selected, anchor, pinned, openTimer, closeTimer, frame;
  let collapsed = false;
  let visible = false;
  const [turnHistory, setTurnHistory] = signal();
  const [turnRefresh, refreshTurns] = signal(0);
  const [details, setDetails] = signal();
  const [compactResult, setCompactResult] = signal();
  let cacheMode = "both", contextBars = false;
  let speedMode = "latest";
  try {
    const saved = win.localStorage.getItem(speedModeKey);
    if (Object.hasOwn(speedModes, saved)) speedMode = saved;
  } catch { /* Storage may be unavailable. */ }
  const heading = node(doc, "header");
  const caption = node(doc, "strong");
  const jump = node(doc, "button", "仪表盘 ↗");
  jump.type = "button";
  heading.append(caption, jump);
  pop.append(heading);

  function close(restore = false) {
    clearTimeout(openTimer);
    clearTimeout(closeTimer);
    const trigger = anchor;
    if (trigger) {
      pop.hidePopover();
      trigger.setAttribute("aria-expanded", "false");
    }
    selected = anchor = undefined;
    pinned = false;
    if (restore) trigger?.focus({ preventScroll: true });
  }

  function place() {
    if (!anchor) return;
    const rect = anchor.getBoundingClientRect();
    if (!rect.width) return close();
    const left = Math.min(win.innerWidth - pop.offsetWidth - 8, rect.left + rect.width / 2 - pop.offsetWidth / 2);
    const above = rect.top - 15;
    const below = win.innerHeight - rect.bottom - 15;
    // Constrain tall cards to one side of the footer so they never cover the
    // neighboring hover targets or the send button.
    const useAbove = above >= below;
    pop.style.maxHeight = `${Math.max(0, useAbove ? above : below)}px`;
    const top = useAbove ? rect.top - pop.offsetHeight - 7 : rect.bottom + 7;
    pop.style.left = `${Math.max(8, left)}px`;
    pop.style.top = `${Math.max(8, top)}px`;
  }

  function updateDetail() {
    if (!selected) return;
    const kinds = selected === "all" ? groups.map(([kind]) => kind) : [selected];
    const focus = pop.contains(doc.activeElement) ? doc.activeElement.dataset.action : undefined;
    const scroll = pop.scrollTop;
    const values = details()?.values;
    const options = { history: values?.steps?.status, day: values?.day, month: values?.month,
      children: values?.children, cacheMode, contextBars, speedMode, compact: compactState() };
    caption.textContent = groups.find(([kind]) => kind === selected)?.[1] ?? "会话用量";
    pop.setAttribute("aria-label", caption.textContent);
    for (const section of Array.from(pop.children).slice(1)) section.remove();
    pop.append(...kinds.map(kind => renderDetail(doc, kind, stats, quotas, quotaStatus, options)));
    if (focus) Array.from(pop.querySelectorAll("[data-action]")).find(button => button.dataset.action === focus && !button.disabled)?.focus({ preventScroll: true });
    place();
    pop.scrollTop = scroll;
  }

  function requestDetail(key) {
    const scope = details();
    if (!scope) return;
    const { client, id } = scope.target;
    const entry = scope.values[key];
    // Reuse data across hovers. Live steps come from the native store; period
    // totals and child sessions are refreshed the next time the card opens.
    if (entry?.status === "loading" || (entry?.status === "ready" && Date.now() - entry.at < 60000)) return;
    let load;
    if (key === "steps" && client?.message?.list) load = signal => loadSessionSteps(client, id, signal);
    if (key === "children" && client?.session?.list) load = signal => loadChildUsage(client, id, signal);
    if (["day", "month"].includes(key) && client?.session?.stats) load = signal =>
      loadPeriodUsage(client, key, signal).then(({ data }) => tokenUsage(data?.tokens)?.total);
    if (!load) return;
    const controller = new AbortController();
    scope.requests.set(key, controller);
    const publish = result => setDetails(current => current?.requests === scope.requests
      ? { ...current, values: { ...current.values, [key]: result } } : current);
    publish({ status: "loading", value: entry?.value });
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]);
    Promise.resolve().then(() => {
      signal.throwIfAborted();
      return load(signal);
    }).then(value => {
      signal.throwIfAborted();
      publish({ status: "ready", value, at: Date.now() });
    }).catch(() => {
      if (!controller.signal.aborted) publish({ status: "error", value: entry?.value });
    }).finally(() => {
      if (scope.requests.get(key) === controller) scope.requests.delete(key);
    });
  }

  function requestTokenDetails() {
    for (const key of ["day", "month", "children"]) requestDetail(key);
  }

  function compactState() {
    const target = turnTarget();
    const data = target?.data;
    if (!data?.compact) return;
    const info = data.get(target.id);
    if (!info || info.revert || info.time?.archived || !stats?.turns) return;
    const result = compactResult();
    if (result?.target === target && result.status === "sending") return "sending";
    if (data.pending?.list(target.id).some(item => item.type === "compaction")) return "queued";
    if (data.status?.(target.id) === "running") return "busy";
    return result?.target === target && result.status === "error" ? "error" : "ready";
  }

  function requestCompaction() {
    if (!["ready", "error"].includes(compactState())) return;
    const target = turnTarget();
    setCompactResult({ target, status: "sending" });
    Promise.resolve().then(() => {
      if (target !== turnTarget()) return;
      return target.data.compact({ sessionID: target.id });
    }).then(() => {
      if (target === turnTarget()) setCompactResult(undefined);
    }).catch(() => {
      if (target === turnTarget()) setCompactResult({ target, status: "error" });
    });
  }

  function open(kind, button, lock) {
    clearTimeout(openTimer);
    clearTimeout(closeTimer);
    if (anchor === button && pinned && lock) return close();
    const wasOpen = !!anchor;
    const changed = selected !== kind;
    anchor?.setAttribute("aria-expanded", "false");
    selected = kind;
    anchor = button;
    pinned = lock;
    button.setAttribute("aria-expanded", "true");
    if (!wasOpen) pop.showPopover();
    if (changed) {
      pop.scrollTop = 0;
      if ((kind === "context" || kind === "all") && turnHistory()?.status === "error") refreshTurns(value => value + 1);
      requestDetail("steps");
      if (kind === "tokens" || kind === "all") requestTokenDetails();
    }
    updateDetail();
  }

  function enter(kind, button) {
    clearTimeout(closeTimer);
    clearTimeout(openTimer);
    if (pinned || anchor === button) return;
    openTimer = setTimeout(() => open(kind, button, false), anchor ? 65 : 210);
  }

  function leave() {
    clearTimeout(openTimer);
    clearTimeout(closeTimer);
    if (anchor && !pinned && !pop.contains(doc.activeElement)) closeTimer = setTimeout(() => close(), 145);
  }

  function addButton(kind, label) {
    const button = node(doc, "button");
    button.type = "button";
    button.dataset.kind = kind;
    button.setAttribute("aria-label", label);
    button.setAttribute("aria-expanded", "false");
    const glyph = icon(doc, kind);
    if (kind === "toggle") {
      button.append(glyph);
      strip.append(button);
      on(button, "click", () => {
        collapsed = !collapsed;
        close();
        layout();
      });
      return button;
    }
    const value = node(doc, "span", null, "oc-usage-value");
    const primary = node(doc, "b");
    const unit = node(doc, "span", null, "oc-usage-unit");
    const extra = node(doc, "span", null, "oc-usage-extra oc-usage-muted");
    value.append(primary, unit, extra);
    button.append(glyph, value);
    strip.append(button);
    buttons.set(kind, { button, glyph, primary, unit, extra });
    on(button, "pointerenter", event => { if (event.pointerType !== "touch") enter(kind, button); });
    on(button, "pointerleave", leave);
    on(button, "click", event => {
      open(kind, button, true);
      if (!event.detail && anchor === button) jump.focus({ preventScroll: true });
    });
    return button;
  }

  function layout() {
    if (!visible || !footer.isConnected) return;
    const footerStyle = win.getComputedStyle(footer);
    const outerWidth = footer.clientWidth - (parseFloat(footerStyle.paddingLeft) || 0) - (parseFloat(footerStyle.paddingRight) || 0);
    const reserved = Array.from(footer.children).filter(child => child !== controls && child !== strip).reduce((total, child) => total + child.getBoundingClientRect().width, 0);
    const controlStyle = win.getComputedStyle(controls);
    const margins = (parseFloat(controlStyle.marginLeft) || 0) + (parseFloat(controlStyle.marginRight) || 0);
    const available = outerWidth - reserved - margins - controlsWidth(track, win.getComputedStyle(track)) - 10;
    strip.hidden = false;
    const density = (collapsed ? ["icons", "single"] : ["full", "compact", "icons", "single"]).find(candidate => {
      strip.dataset.density = candidate;
      return strip.getBoundingClientRect().width <= available;
    });
    strip.hidden = !density;
    toggle.setAttribute("aria-label", collapsed ? "展开用量指标" : "收起用量指标");
    toggle.setAttribute("aria-expanded", String(!collapsed));
    if (anchor && !anchor.getBoundingClientRect().width) close();
    place();
  }

  function scheduleLayout() {
    if (frame != null) return;
    frame = win.requestAnimationFrame(() => { frame = undefined; layout(); });
  }

  function updateStrip() {
    const speedMetric = speedModes[speedMode];
    const rate = speedMetric.value(stats);
    const remaining = quotas[0]?.remaining;
    const context = stats?.usage;
    const set = (kind, label, primary, unit = "", extra = "") => {
      const item = buttons.get(kind);
      item.primary.textContent = primary;
      item.unit.textContent = unit;
      item.extra.textContent = extra;
      item.button.setAttribute("aria-label", `${label} ${primary}${unit}${extra}`);
    };
    set("speed", `生成速度 · ${speedMetric.label}`, show(rate, decimal), rate == null ? "" : " tok/s");
    buttons.get("speed").button.title = `${speedMetric.label} ${speed(rate)}`;
    set("tokens", "累计 Token · 缓存命中率", cacheMode === "hit" ? percent(stats?.total?.hit) : show(stats?.total?.total, compact),
      cacheMode !== "hit" && stats?.total ? " tok" : "", cacheMode !== "both" || stats?.total?.hit == null ? "" : ` · ${percent(stats.total.hit)}`);
    set("quota", "剩余额度", quotas.length ? `${quotas[0].short} ${percent(remaining)}` : "—", "", quotas[1] ? ` · ${quotas[1].short} ${percent(quotas[1].remaining)}` : "");
    buttons.get("quota").button.hidden = !quotas.length;
    set("context", "上下文占用", percent(context), "", stats?.turns != null ? ` · ${show(stats.turns)}轮` : "");
    for (const [kind, value, tone] of [["quota", remaining, remaining <= 15 ? "danger" : remaining <= 35 ? "warning" : "normal"],
      ["context", context, context >= 90 ? "danger" : context >= 75 ? "warning" : "normal"]]) {
      const { glyph } = buttons.get(kind);
      glyph.dataset.tone = tone;
      glyph.lastChild.setAttribute("stroke-dasharray", `${Math.min(100, value ?? 0)} 100`);
      glyph.lastChild.setAttribute("opacity", value ? "1" : "0");
    }
    scheduleLayout();
    updateDetail();
  }

  const toggle = addButton("toggle", "收起用量指标");
  addButton("all", "查看用量详情");
  for (const [kind, label] of groups) addButton(kind, label);
  buttons.get("tokens").extra.classList.add("oc-usage-accent");
  controls.after(strip);
  doc.body.append(css, pop);
  on(jump, "click", () => { close(); openUsageDashboard(session); });
  on(pop, "pointerdown", () => {
    // A user interacting with the card should not lose it to a hover timer
    // when a button is redrawn or the card changes height after a fetch.
    clearTimeout(openTimer);
    clearTimeout(closeTimer);
    if (anchor) pinned = true;
  });
  on(pop, "click", event => {
    const action = event.target.closest("[data-action]")?.dataset.action;
    if (!action) return;
    if (action.startsWith("speed-")) {
      const mode = action.slice(6);
      if (!Object.hasOwn(speedModes, mode) || mode === speedMode) return;
      speedMode = mode;
      try { win.localStorage.setItem(speedModeKey, mode); } catch { /* In-memory selection still works. */ }
      updateStrip();
    }
    if (action.startsWith("cache-")) { cacheMode = action.slice(6); updateStrip(); }
    if (action === "context-list" || action === "context-bars") { contextBars = action === "context-bars"; updateDetail(); }
    if (action === "refresh-steps") requestDetail("steps");
    if (action === "refresh-tokens") requestTokenDetails();
    if (action === "refresh-children") requestDetail("children");
    if (action === "compact") requestCompaction();
  });
  on(pop, "pointerenter", () => clearTimeout(closeTimer));
  on(pop, "pointerleave", leave);
  on(pop, "focusin", () => clearTimeout(closeTimer));
  on(pop, "focusout", () => queueMicrotask(leave));
  on(doc, "pointerdown", event => { if (anchor && !strip.contains(event.target) && !pop.contains(event.target)) close(); }, { capture: true });
  on(doc, "keydown", event => {
    if (event.key === "Escape" && anchor) {
      const restore = pop.contains(doc.activeElement);
      close(restore);
      if (restore || strip.contains(doc.activeElement)) {
        event.preventDefault();
        event.stopPropagation();
      }
    }
  }, { capture: true });
  on(win, "resize", scheduleLayout);
  on(win, "blur", () => close());
  const resize = new win.ResizeObserver(scheduleLayout);
  const observeControls = () => {
    resize.disconnect();
    resize.observe(footer);
    for (const child of [...track.children, ...footer.children]) if (![strip, controls].includes(child)) resize.observe(child);
    scheduleLayout();
  };
  observeControls();
  const mutation = new win.MutationObserver(observeControls);
  mutation.observe(footer, { childList: true });
  mutation.observe(track, { childList: true });

  const active = memo(() => isNormal() ? readSession() : undefined);
  const identity = memo(() => { const value = active(); return value?.id ? value.key : undefined; });
  effect(() => {
    const key = identity();
    close();
    visible = !!key;
    strip.hidden = true;
  });
  const turnTarget = memo(() => {
    const value = active();
    if (!value?.id) return;
    return { key: value.key, id: value.id, client: value.server.client, data: value.server.data.session };
  }, undefined, { equals: (a, b) => a?.key === b?.key && a?.id === b?.id && a?.client === b?.client && a?.data === b?.data });
  effect(() => {
    const target = turnTarget();
    const requests = new Map();
    cleanup(() => { for (const controller of requests.values()) controller.abort(); });
    setDetails(target ? { target, requests, values: {} } : undefined);
    setCompactResult(undefined);
    if (target && speedMode !== "latest") {
      queueMicrotask(() => {
        if (!events.signal.aborted && target === turnTarget()) requestDetail("steps");
      });
    }
  });
  let previousTurnTarget, previousRevert;
  effect(() => {
    const target = turnTarget();
    const revert = target?.data.get(target.id)?.revert?.messageID;
    // Clearing a staged undo may also mean it was committed on the server.
    if (target === previousTurnTarget && previousRevert && !revert) {
      refreshTurns(value => value + 1);
      setDetails(current => {
        if (current?.target !== target) return current;
        current.requests.get("steps")?.abort();
        return { ...current, values: { ...current.values, steps: undefined } };
      });
      queueMicrotask(() => {
        if (!events.signal.aborted && target === turnTarget() && (selected || speedMode !== "latest")) requestDetail("steps");
      });
    }
    previousTurnTarget = target;
    previousRevert = revert;
  });
  effect(() => {
    const target = turnTarget();
    turnRefresh();
    if (!target?.client?.message?.list) return setTurnHistory(undefined);
    const controller = new AbortController();
    cleanup(() => controller.abort());
    setTurnHistory({ target, status: "loading" });
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]);
    loadUserTurnIDs(target.client, target.id, signal).then(ids => {
      if (!controller.signal.aborted) setTurnHistory({ target, ids, status: "ready" });
    }).catch(() => {
      if (!controller.signal.aborted) setTurnHistory({ target, status: "error" });
    });
  });
  const scope = memo(() => {
    const value = active();
    const provider = value?.id ? readModel()?.providerID : undefined;
    if (provider !== "opencode-go" && provider !== "opencode") return;
    return { data: value.server.data, directory: value.directory };
  }, undefined, { equals: (a, b) => a?.data === b?.data && a?.directory === b?.directory });
  const quotaData = memo(() => {
    const target = scope();
    return target?.data.location?.usage?.limits(target.directory ? { directory: target.directory } : undefined);
  });
  const [readFailure, setFailure] = signal();
  effect(() => {
    const target = scope();
    const usage = target?.data.location?.usage;
    if (!usage) return;
    let current = true;
    cleanup(() => { current = false; });
    Promise.resolve().then(() => current && usage.sync(target.directory ? { directory: target.directory } : undefined))
      .catch(() => { if (current) setFailure(target); });
  });
  effect(() => {
    session = active();
    const history = turnHistory();
    const turnScope = turnTarget();
    const turns = history?.target === turnScope ? history : undefined;
    const detailsScope = details();
    const steps = detailsScope?.target === turnScope ? detailsScope?.values.steps?.value : undefined;
    stats = readUsageSnapshot(session, lastAssistant, resolveModel, turns?.ids, steps);
    // Track status even before the Context card is opened.
    compactState();
    if (stats) stats.turnStatus = turns?.status;
    const data = quotaData();
    const target = scope();
    quotas = target ? quotaMeters(data, readModel()) : [];
    quotaStatus = data !== undefined || !target ? "ready" : readFailure() === target ? "error" : "loading";
    updateStrip();
  });

  cleanup(() => {
    close();
    events.abort();
    resize.disconnect();
    mutation.disconnect();
    if (frame != null) win.cancelAnimationFrame(frame);
    strip.remove();
    pop.remove();
    css.remove();
  });
}
