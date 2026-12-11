import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { resolvePanelSymbols, resolveTooltipSymbol, resolvePanelChunkImport } from "./bundle-symbols.mjs";
import { hasNativeGoals, supportsGoals } from "./goal-plugin/deploy.mjs";
import { createInboxDirectories } from "./inbox-sidebar-patch.mjs";
import { browserLinkItems, patchBrowserLinkMenu } from "./browser-link-menu-patch.mjs";
import { __ocMountUserMessageTime, patchUserMessageTime } from "./user-message-time-patch.mjs";

const cwd = path.dirname(fileURLToPath(import.meta.url));
const patcher = fs.readFileSync(path.join(cwd, "apply-mod.mjs"), "utf8");
{
  const footer = { style: { removeProperty(name) { delete this[name]; } } };
  const time = { dataset: {}, style: {}, removeAttribute(name) { if (name === "datetime") delete this.dateTime; } };
  const model = { textContent: "Build · Model" };
  const children = [model];
  const meta = { ownerDocument: { createElement: tag => { assert.equal(tag, "time"); return time; } },
    prepend: node => children.unshift(node) };
  let created = new Date(2026, 0, 2, 3, 4, 5).getTime();
  let update;
  __ocMountUserMessageTime(footer, meta, () => created, effect => { update = effect; effect(); });
  assert.deepEqual(children, [time, model], "Place send time before the native metadata");
  assert.equal(time.textContent, "2026-01-02 03:04:05");
  assert.equal(time.dateTime, new Date(created).toISOString());
  assert.equal(footer.style.opacity, "1", "Make send time visible without hover");
  created += 1000;
  update();
  assert.equal(time.textContent, "2026-01-02 03:04:06", "A reused message row must refresh the timestamp");
  for (created of [undefined, NaN, 1e20]) {
    update();
    assert.equal(time.hidden, true);
    assert.equal(time.dateTime, undefined);
    assert.equal(footer.style.opacity, undefined);
  }
  assert.throws(() => patchUserMessageTime("export {}"), /无法唯一定位/);
}
{
  const opened = [], errors = [];
  const shell = { openExternal: async url => { opened.push(url); } };
  const dialog = { showErrorBox: (...args) => errors.push(args) };
  const frame = { url: "oc://renderer/index.html", isDestroyed: () => false };
  const window = { webContents: { mainFrame: frame } };
  const linkURL = "https://example.com/path?q=one%20two#details";
  const properties = { frame, linkURL };
  const getItems = (params = properties) => browserLinkItems(params, window, "zh", shell, dialog);
  const [action] = getItems();
  assert.equal(action.label, "在默认浏览器中打开");
  assert.deepEqual(opened, [], "Only open on the explicit menu action");
  await action.click();
  assert.deepEqual(opened, [linkURL]);
  for (const href of ["", "https://", "https://[", "file:///C:/test.txt", "mailto:user@example.com", "opencode://session/test", "javascript:void(0)"]) {
    assert.deepEqual(getItems({ frame, linkURL: href }), [], "Only web links get the external-browser action");
  }
  assert.deepEqual(getItems({ ...properties, frame: { ...frame } }), [], "Ignore subframe links");
  window.webContents.mainFrame = { ...frame, url: "https://example.com/" };
  await action.click();
  assert.equal(opened.length, 1, "A menu cannot open a link after its originating frame is replaced");
  window.webContents.mainFrame = frame;
  shell.openExternal = async () => { throw new Error("browser not available"); };
  await getItems({ frame, linkURL: "http://example.com/" })[0].click();
  assert.equal(errors.length, 1, "Show a dialog if the system cannot open the link");

  const native = 'import{shell as s,dialog as d}from"electron";function getLocale(){return state.locale}let setup=run(function*(){let{default:m}=yield*load(()=>import(`electron-context-menu`));m({labels:{selectAll:`Select All`},append:(a,p)=>p.isEditable?spellcheck():[]})});';
  const patched = patchBrowserLinkMenu(native);
  assert.ok(patched.includes('labels:{selectAll:`Select All`}'), "Do not replace the native context menu options");
  const append = vm.runInNewContext(patched.slice(patched.indexOf("append:") + 7, patched.lastIndexOf("})}")), {
    URL, s: shell, d: dialog, getLocale: () => "en", spellcheck: () => [{ id: "nativeSpellcheck" }],
  });
  assert.deepEqual(Array.from(append(null, { ...properties, isEditable: true }, window), x => x.id),
    ["nativeSpellcheck", "ocOpenInDefaultBrowser"]);
  assert.equal(append(null, properties, window)[0].label, "Open in Default Browser");
  assert.throws(() => patchBrowserLinkMenu(native.replace("p.isEditable", "p.editable")), /无法唯一定位/);
}
{
  const entry = (key, directory, server = "local") => ({ key, server, session: { location: { directory } } });
  const mockStorage = new Map();
  const entries = [entry("pin", "C:/repo"), entry("a", "C:\\repo"), entry("b", "c:/repo/"),
    entry("other", "C:/other/repo"), entry("remote", "C:/repo", "remote")];
  const memo = fn => fn;
  const signal = value => [() => value, next => { value = next; }];
  const create = vm.runInNewContext(`(${createInboxDirectories})`, {
    localStorage: { getItem: key => mockStorage.get(key), setItem: (key, value) => mockStorage.set(key, value) },
  });
  const mount = () => create(() => entries, row => row.key === "pin", (read, compact) => ({ read, compact }), memo, signal);
  const inbox = mount();
  const [pins, repo, other, remote] = inbox.groups();
  assert.equal(inbox.groups().length, 4, "Group by directory and server, not by basename or provider project label");
  assert.equal(pins.rows().read()[0].key, "pin");
  assert.equal(repo.count, 2, "Normalize Windows spelling and path separators");
  assert.equal(repo.rows().compact, true, "Only directory rows use the compact native card");
  assert.equal(inbox.groups()[1], repo, "Keep directory section identity across reads");
  repo.onToggle();
  assert.equal(repo.expanded, false);
  assert.equal(inbox.visible().map(row => row.key).join(","), "pin,other,remote");
  assert.equal(other.expanded && remote.expanded, true);
  assert.equal(mount().groups()[1].expanded, false, "Remember the directory collapse across mounts");
  repo.onToggle();
  assert.equal(inbox.visible().map(row => row.key).join(","), "pin,a,b,other,remote");

  let draftTabs = [{ server: "remote", directory: "c:\\repo", draftID: "remote-draft" }];
  const draftInbox = create(() => entries, row => row.key === "pin", (read, compact) => ({ read, compact }), memo, signal, {
    list: () => draftTabs,
    rows: read => ({ read }),
    open: async target => { draftTabs = [{ ...target, draftID: "new-draft" }, ...draftTabs]; },
  });
  const [, localRepo, , remoteRepo] = draftInbox.groups();
  assert.equal(remoteRepo.rows()[0].read()[0].draftID, "remote-draft", "Match drafts by server and normalized directory");
  assert.equal(localRepo.rows()[0].read().length, 0);
  localRepo.onToggle();
  await localRepo.newSession();
  assert.equal(localRepo.expanded, true, "Opening a new draft expands its directory");
  assert.equal(localRepo.rows()[0].read()[0].draftID, "new-draft");
  assert.equal(draftTabs[0].server, "local");
  assert.equal(draftTabs[0].directory, "C:\\repo", "Pass the original directory path to the native draft action");
  draftTabs.push({ server: "local", directory: "/new/project", draftID: "draft-only" });
  const draftOnly = draftInbox.groups().find(group => group.label === "project");
  assert.equal(draftOnly.count, 1, "Create a directory group even when it contains only a draft");
}
const eventIsolation = patcher.slice(patcher.indexOf("  // 3. Isolate ephemeral"), patcher.indexOf("  // 4. Prefer native Inbox"));
for (const fixture of [
  { reducer: "function de(e){switch(e.type){default:return e}}", listener: "D=e.sdk.event.listen(e=>{events.push(e)})", param: "e" },
  { reducer: "function renamed(evt){switch(evt.type){default:return evt}}", listener: "sub=ctx.sdk.event.listen(evt=>{events.push(evt)})", param: "evt" },
]) {
  const earlier = fixture.param === "e" ? "function unrelated(x){switch(x.type){default:return x}};other=ctx.sdk.event.listen(x=>{});" : "";
  const patched = vm.runInNewContext(eventIsolation + ";out", { out: earlier + fixture.reducer + ";" + fixture.listener });
  assert.ok(patched.startsWith(earlier), "Legacy preferred anchors must leave earlier unrelated switches/listeners untouched");
  assert.equal((patched.match(/startsWith\?\.\("ses_btw_"\)/g) || []).length, 2);
  const guard = patched.slice(patched.indexOf(`if(${fixture.param}?`), patched.indexOf("return;") + 7);
  for (const [id, expected] of [["ses_btw_test", 0], ["generated-id", 0], ["normal", 1]]) {
    assert.equal(vm.runInNewContext(`(()=>{${guard}return 1})()`, {
      [fixture.param]: { data: { sessionID: id } }, window: { __oc_active_btw_sessions: new Set(["generated-id"]) },
    }) ?? 0, expected);
  }
}
const patchRoute = vm.runInNewContext(patcher.slice(patcher.indexOf("function patchSessionRouteBundle("), patcher.indexOf("function main(")) + ";patchSessionRouteBundle");
const nativeActions = 'function footer(){return nativeCopy()}function fork(){return sdk.api.session.fork({sessionID:id,before:messageID})}';
const routeFixture = 'let a=ctrl(s),b=virt({sessionID:s.identity.sessionID,scrollRef:a.scroller});e.setRevealMessage?.((t,r)=>{let i=r?items().findIndex(x=>is(x,`AssistantPart`)&&x.group.type===`part`&&x.group.ref.partID===r):-1,n=i>=0?i:e.projection.messageRowIndex().get(t);n!==void 0&&(flush(),v.scrollToIndex(n,{align:i>=0?`center`:`start`}))});' + nativeActions;
const patchedRoute = patchRoute(routeFixture);
assert.ok(patchedRoute.endsWith(nativeActions), "Native copy and fork code must remain byte-identical");
assert.ok(patchedRoute.includes("window.__oc_timeline_ctrl"));
assert.ok(patchedRoute.includes("window.__oc_virtual_scroll"));
assert.ok(!patchedRoute.includes("__oc_fork"));
assert.throws(() => resolvePanelSymbols("", "", "export{}"), /未写入补丁/);
for (const answer of ["answer()", "answer().answer"]) {
  const fixture = 'import{render as md}from"./content.js";create(md,{get text(){return ' + answer + '},class:`text-14-regular`})';
  assert.deepEqual(resolvePanelChunkImport(fixture, "Markdown"), { file: "content.js", external: "render" });
}
assert.throws(() => resolvePanelChunkImport('import{t as md}from"./markdown-grammar.js"', "Markdown"), /未写入补丁/);

const tooltipImpl = 'function inner(e){let t,n,r,[i,a]=split(e,[`children`,`inactive`,`triggerTabIndex`,`value`]);return render(i,a)}';
const tooltipWrapper = 'function outer(e){return component(Show,{get when(){return!e.inactive},get fallback(){return e.children},get children(){return component(inner,e)}})}';
const tooltipExports = 'export{component as cc,Show as sh,outer as tip}';
assert.equal(resolveTooltipSymbol(tooltipImpl + 'export{inner as tip}', "cc", "sh"), "tip", "Keep directly exported legacy Tooltip");
assert.equal(resolveTooltipSymbol(tooltipWrapper + tooltipImpl + tooltipExports, "cc", "sh"), "tip", "Resolve the public 2.2.6 wrapper, not its private implementation");
const renamedTooltip = (tooltipWrapper + tooltipImpl + tooltipExports).replaceAll("outer", "$public").replaceAll("inner", "$private").replaceAll("component", "$create").replaceAll("Show", "$show");
assert.equal(resolveTooltipSymbol(renamedTooltip, "cc", "sh"), "tip", "No hardcoded minifier names");
const publicTooltip = vm.runInNewContext(tooltipWrapper + ';outer', {
  component: (fn, props) => fn(props), Show: props => props.when ? props.children : props.fallback,
  inner: props => ({ wrapped: props.value }),
});
assert.equal(publicTooltip({ inactive: true, children: "native-child" }), "native-child", "Keep official inactive/fallback behavior");
assert.equal(publicTooltip({ value: "tooltip-content" }).wrapped, "tooltip-content");
for (const invalid of [tooltipImpl + tooltipExports, tooltipWrapper.replace("return!e.inactive", "return e.inactive") + tooltipImpl + tooltipExports,
  tooltipWrapper.replace("component(Show", "unknown(Show") + tooltipImpl + tooltipExports,
  tooltipWrapper + tooltipWrapper.replaceAll("outer", "other") + tooltipImpl + tooltipExports,
  tooltipWrapper + tooltipImpl + tooltipImpl.replaceAll("inner", "duplicate") + tooltipExports,
  tooltipWrapper + tooltipImpl + tooltipExports.replace("outer as tip", "outer as tip,inner as ambiguous")]) {
  assert.throws(() => resolveTooltipSymbol(invalid, "cc", "sh"), /未写入补丁/, "Reject unknown, private or ambiguous Tooltip structures");
}

function checkTimelineBridge(route, userRows) {
  const matches = [...route.matchAll(/window\.__oc_virtual_scroll=(\{M:([\w$]+),be:([\w$]+),unpin:\3,getRowIndex:[\s\S]*?\}),([\w$]+)\.setRevealMessage/g)];
  assert.equal(matches.length, 1, "Emit exactly one virtual-scroll bridge, not just match the native callback");
  if (userRows === undefined) {
    const nativeReveal = route.slice(matches[0].index + matches[0][0].length).match(/^\?\.\(\([\w$]+,[\w$]+\)=>\{[^}]+?\.scrollToIndex/);
    assert.ok(nativeReveal, "Find the original reveal callback next to the bridge");
    userRows = nativeReveal[0].includes("UserMessage");
  }
  const [, expression, virtualizer, flush, receiver] = matches[0];
  const lookup = expression.match(/([\w$]+)\(\)\.findIndex\(([\w$]+)=>([\w$]+)\(\2,[`'"]AssistantPart[`'"]\)/);
  assert.ok(lookup, "Use the native row lookup and type predicate");
  let flushed = 0;
  const instance = {};
  const rows = [
    { kind: "UserMessage", userMessageID: "msg", group: { type: "user" } },
    { kind: "AssistantPart", group: { type: "part", ref: { partID: "part" } } },
  ];
  const bridge = vm.runInNewContext(`(${expression})`, {
    [virtualizer]: instance, [flush]: () => { flushed++; },
    [receiver]: { projection: { messageRowIndex: () => new Map([["msg", 8], ["projected", 9]]) } },
    [lookup[1]]: () => rows, [lookup[3]]: (row, kind) => row.kind === kind,
  });
  assert.equal(bridge.M, instance);
  assert.equal(bridge.be, bridge.unpin);
  bridge.unpin();
  assert.equal(flushed, 1, "Call the resolved native anchor/scroll-adjustment flusher");
  assert.equal(bridge.getRowIndex("msg", "part"), 1, "Prefer the exact assistant part");
  assert.equal(bridge.getRowIndex("msg", "missing"), userRows ? 0 : 8, "Keep native user-row vs projection precedence");
  assert.equal(bridge.getRowIndex("msg"), userRows ? 0 : 8);
  assert.equal(bridge.getRowIndex("projected"), 9);
  assert.equal(bridge.getRowIndex("missing"), undefined);
}

checkTimelineBridge(patchedRoute, false);
// 2.2.5 renamed the callback's second parameter and prefers actual user rows.
const routeFixtureV225 = 'let a=ctrl(s),b=virt({sessionID:s.identity.sessionID,scrollRef:a.scroller});e.setRevealMessage?.((t,n)=>{if(!active())return;let i=n?items().findIndex(x=>is(x,`AssistantPart`)&&x.group.type===`part`&&x.group.ref.partID===n):-1,a=items().findIndex(x=>is(x,`UserMessage`)&&x.userMessageID===t),o=i>=0?i:a>=0?a:e.projection.messageRowIndex().get(t);o!==void 0&&(clearAnchor(),v.scrollToIndex(o,{align:i>=0?`center`:`start`}))});cleanup(()=>e.setRevealMessage?.(()=>{}));' + nativeActions;
for (const fixture of [routeFixtureV225, routeFixtureV225.replaceAll("(t,n)", "(messageID,$part)").replaceAll("=n?", "=$part?").replaceAll("===n)", "===$part)").replaceAll("===t)", "===messageID)").replaceAll(".get(t)", ".get(messageID)"), routeFixtureV225.replaceAll("items()", "r()")]) {
  const patched = patchRoute(fixture);
  assert.ok(patched.includes(fixture.slice(fixture.indexOf("e.setRevealMessage"))), "Leave native reveal, copy and fork code byte-identical");
  checkTimelineBridge(patched, true);
}
assert.throws(() => patchRoute(routeFixtureV225 + routeFixtureV225), /virtual|reveal/i, "Reject ambiguous reveal callbacks");
assert.throws(() => patchRoute(routeFixtureV225.replace("clearAnchor(),", "")), /virtual|flusher|reveal/i, "Never guess a missing flusher name");
assert.throws(() => patchRoute(routeFixtureV225 + 'other.setRevealMessage?.((id)=>jump(id))'), /virtual|reveal/i, "Reject additional unknown reveal callbacks, not known no-op cleanup");

async function checkCompanionSetup(main, panelName) {
  const start = main.indexOf("=e=>{window.__oc_app_ext=e;") + 1;
  assert.ok(start > 0, "Find the emitted companion setup");
  const tail = main.slice(start).match(/get id\(\)\{return`main`\}\}\)\}\}\)\}\)\}/);
  assert.ok(tail, "Find the end of emitted companion setup");
  const setup = main.slice(start, start + tail.index + tail[0].length);
  const lazy = setup.match(/let t=([\w$]+)\(\(\)=>([\w$]+)\(/);
  const preload = setup.match(/;([\w$]+)\(([\w$]+)\(\(\)=>void t\.preload\(\)\)\)/);
  const store = setup.match(/i=([\w$]+)\(e\),a=([\w$]+)\(/);
  const render = setup.match(/render:p=>([\w$]+)\(([\w$]+),/);
  const registries = [...setup.matchAll(/e\.add\(([\w$]+),/g)].map(m => m[1]);
  assert.ok(lazy && preload && store && render);
  assert.ok(!setup.includes('import(`./' + panelName + '`),import.meta.url'), "Never omit Vite's dependency-array argument");
  let initialized = 0, loaded = 0, rendered = 0;
  const contributions = [];
  const session = { id: "session-test" };
  const layoutCalls = [];
  const ext = {
    sessions: { current: () => session }, t: key => key,
    layout: { narrow: () => false, toggle: (...args) => layoutCalls.push(args), state: () => "visible" },
    add: (registry, value) => contributions.push([registry, typeof value === "function" ? value() : value]),
  };
  const sandbox = {
    window: {}, console,
    __load: async name => {
      loaded++;
      assert.ok(name === `./${panelName}` || name === "./sidebar-codex.js");
      return { initCompanion: actual => { assert.equal(actual, ext); initialized++; }, default: () => { rendered++; return "panel"; } };
    },
    [lazy[1]]: load => Object.assign(() => { rendered++; return "panel"; }, { preload: load }),
    // Model Vite's actual array contract rather than accepting any second arg.
    [lazy[2]]: (load, deps, url) => {
      assert.ok(Array.isArray(deps), "Vite dependency list must stay in argument 2, including []");
      assert.equal(url, "oc://renderer/assets/main.js");
      deps.map(dep => assert.equal(typeof dep, "string"));
      return load();
    },
    [preload[1]]: () => {}, [preload[2]]: callback => callback,
    [store[1]]: () => ({}), [store[2]]: fn => fn,
    [render[1]]: (component, props) => component(props),
    [render[2]]: props => props.children,
    __vite__mapDeps: entries => entries.map(n => `asset-${n}.js`),
  };
  registries.forEach(name => { sandbox[name] = name; });
  const setupFn = vm.runInNewContext(`(${setup.replaceAll("import.meta.url", '"oc://renderer/assets/main.js"').replaceAll("import(", "__load(")})`, sandbox);
  setupFn(ext);
  await new Promise(setImmediate);
  assert.equal(initialized, 1, "Initialize timeline and quote hooks exactly once");
  assert.equal(loaded, 2, "Load companion and sidebar");
  assert.equal(sandbox.window.__oc_app_ext, ext);
  const command = contributions.find(([, value]) => value.id === "ask")[1];
  const side = contributions.find(([, value]) => value.region === "side")[1];
  assert.equal(command.enabled, true);
  command.run("");
  assert.equal(layoutCalls[0][0], "btw:main");
  assert.equal(side.list({ open: [] }).length, 0);
  assert.equal(side.list({ open: ["main"] })[0].id, "main");
  assert.equal(side.render({ session }), "panel");
  assert.equal(rendered, 1, "The registered side panel must render");
}

// Both dependency shapes must execute, not just pass syntax validation.
for (const deps of ["[]", "__vite__mapDeps([1,2])"]) {
  await checkCompanionSetup(`setup=e=>{window.__oc_app_ext=e;let t=lazy(()=>preload(()=>import(\`./panel-test.js\`),${deps},import.meta.url));cleanup(onMount(()=>void t.preload()));preload(()=>import(\`./panel-test.js\`),${deps},import.meta.url).then(m=>m.initCompanion?.(e));import(\`./sidebar-codex.js\`).then(m=>{window.__oc_cx_sidebar=m});let n=e.layout,r=e.sessions,i=store(e),a=memo(()=>!!r.current());e.add(cmd,()=>({id:\`ask\`,enabled:!n.narrow()&&a(),run:()=>n.toggle(\`btw:main\`,r.current())}));e.add(side,{region:\`side\`,list:t=>t.open.length?[{id:\`main\`}]:[],render:p=>component(suspense,{get children(){return component(t,{btw:i,get session(){return p.session},get id(){return\`main\`}})}})})}`, "panel-test.js");
}

const asarIndex = process.argv.indexOf("--asar");
if (asarIndex >= 0) {
  const original = fs.readFileSync(process.argv[asarIndex + 1]);
  function archive(buffer) {
    const header = JSON.parse(buffer.subarray(16, 16 + buffer.readUInt32LE(12)));
    const offset = 8 + buffer.readUInt32LE(4);
    function node(file) {
      return file.split("/").reduce((parent, name) => parent?.files?.[name], header);
    }
    function bytes(file) {
      const entry = node(file);
      assert.ok(entry, `Missing archive entry: ${file}`);
      return buffer.subarray(offset + Number(entry.offset), offset + Number(entry.offset) + entry.size);
    }
    return { header, node, bytes, read: file => bytes(file).toString() };
  }
  const clean = archive(original);
  const assetsPath = "out/renderer/assets/";
  const assets = clean.node(assetsPath.slice(0, -1)).files;
  const mainName = Object.keys(assets).find(name => /^main-.*\.js$/.test(name));
  const main = clean.read(assetsPath + mainName);
  const panelName = main.slice(main.indexOf("slash:{name:`btw`") - 1000, main.indexOf("slash:{name:`btw`"))
    .match(/import\([`'"]\.\/(panel-[^`'"]+)[`'"]\)/)[1];
  const routeName = Object.keys(assets).find(name => /^route-.*\.js$/.test(name) && assets[name].size > 200000);
  const route = clean.read(assetsPath + routeName);
  const symbols = resolvePanelSymbols(clean.read(assetsPath + panelName), route, main);
  const exports = new Map(main.slice(main.lastIndexOf("export{") + 7).split("}")[0].split(",").map(entry => {
    const [internal, external = internal] = entry.trim().split(/\s+as\s+/);
    return [external, internal];
  }));

  // Execute the exact Solid shipped in the official bundle, not test doubles.
  const runtimeStart = main.search(/var [\w$]+=[\w$]+\(\{\$DEVCOMP:/);
  const templateStart = main.indexOf("function " + exports.get(symbols.template) + "(");
  const rootName = main.slice(runtimeStart, templateStart).match(/createRoot:\(\)=>([\w$]+)/)[1];
  const loaderName = main.slice(runtimeStart).match(/^var [\w$]+=([\w$]+)\(/)[1];
  const runtime = vm.runInNewContext(main.slice(runtimeStart, templateStart) + `;({root:${rootName},${["createSignal", "createMemo", "createEffect", "onCleanup", "For"].map(key => `${key}:${exports.get(symbols[key])}`).join(",")}})`, { [loaderName]: () => ({}) });
  let cleaned = false;
  runtime.root(dispose => {
    const [value, set] = runtime.createSignal(1);
    const doubled = runtime.createMemo(() => value() * 2);
    assert.equal(doubled(), 2);
    set(3);
    assert.equal(doubled(), 6);
    assert.deepEqual(Array.from(runtime.For({ each: [1, 2], children: n => n * 2 })()), [2, 4]);
    runtime.createEffect(() => value());
    runtime.onCleanup(() => { cleaned = true; });
    dispose();
  });
  assert.equal(cleaned, true);

  const parent = process.platform === "win32" ? path.join(os.homedir(), "AppData/Local/Temp/opencode") : os.tmpdir();
  const dir = fs.mkdtempSync(path.join(parent, "bundle-check-"));
  try {
    const target = path.join(dir, "app.asar");
    fs.copyFileSync(process.argv[asarIndex + 1], target);
    const configDirectory = path.join(dir, "isolated-config");
    const version = JSON.parse(clean.read("package.json")).version;
    const testGoals = supportsGoals(version);
    const jsonFile = path.join(configDirectory, "opencode.json");
    const jsonBefore = '{"model":"existing/model","providers":{"fixture":{"settings":{"apiKey":"{env:KEEP}"}}}}\n';
    if (testGoals) {
      fs.mkdirSync(configDirectory, { recursive: true });
      fs.writeFileSync(jsonFile, jsonBefore);
      fs.writeFileSync(path.join(configDirectory, "opencode.jsonc"), '{\n  // Keep higher-priority settings\n  "$schema": "https://opencode.ai/config.json",\n  "shell": "existing-shell"\n}\n');
    }
    const env = { ...process.env, OPENCODE_ASAR_PATH: target, OPENCODE_CONFIG_DIR: configDirectory,
      OPENCODE_MOD_CONFIG_PATH: "" };
    const apply = () => execFileSync(process.execPath, ["apply-mod.mjs", "--force"], { cwd, env, encoding: "utf8" });
    console.log(apply());
    const first = fs.readFileSync(target);
    apply();
    assert.deepEqual(fs.readFileSync(target), first);
    const patched = archive(first);
    if (version === "2.4.3") {
      const files = Object.keys(clean.node("out/main").files);
      const menu = files.find(name => name.endsWith(".js") && !clean.node(`out/main/${name}`).unpacked &&
        clean.read(`out/main/${name}`).includes("electron-context-menu"));
      assert.ok(menu, "Locate the 2.4.3 desktop context menu registration");
      const menuPath = `out/main/${menu}`;
      assert.equal(patched.read(menuPath), patchBrowserLinkMenu(clean.read(menuPath)), "Patch the native desktop menu in the ASAR");
    }
    const patchedMain = patched.read(assetsPath + mainName);
    const dashboardRoots = [];
    assert.ok(!patchedMain.includes("__ocUsagePill("), "Never restore the old above-composer pill");
    if (patchedMain.includes("__ocBindUsage(")) {
      const tabs = Object.keys(assets).filter(name => /^tab-.*\.js$/.test(name) &&
        patched.read(assetsPath + name).includes("__ocUsageDashboard("));
      assert.equal(tabs.length, 1, "Enhance only the registered native Context tab");
      const original = clean.read(assetsPath + tabs[0]);
      const enhanced = patched.read(assetsPath + tabs[0]);
      assert.equal(enhanced.slice(enhanced.indexOf("import{"))
        .replace(/[\w$]+\([\w$]+\.parentNode,__ocUsageDashboard\([^;]+?__ocUsageMemo\),[\w$]+\),/, ""), original,
      "Preserve all native Context content, including export and raw messages");
      const composer = Object.keys(assets).filter(name => name.endsWith(".js") && patched.read(assetsPath + name).includes("__ocMountUsage("));
      assert.equal(composer.length, 1, "Mount in the real composer only");
      const nativeComposer = patched.read(assetsPath + composer[0]);
      assert.match(nativeComposer, /get ocUsageSession\(\)\{return [\w$]+\.ocUsageSession\}/);
      assert.match(nativeComposer, /([\w$]+)\.ocUsageSession&&__ocMountUsage\([\w$]+,[\w$]+,\1\.ocUsageSession,/);
      const bridge = patched.read(assetsPath + routeName).match(/ocUsageSession:(\(\)=>([\w$]+)\.session\.data\.isChild\(\)\?void 0:\2\.view\(\)),/);
      assert.ok(bridge, "Use the mounted session belonging to the composer");
      let child = false;
      let active = { id: "first" };
      const readSession = vm.runInNewContext(bridge[1], { [bridge[2]]: { session: { data: { isChild: () => child } }, view: () => active } });
      assert.equal(readSession(), active);
      active = { id: "second" };
      assert.equal(readSession(), active, "Read the new session when the route is reused");
      child = true;
      assert.equal(readSession(), undefined);
      dashboardRoots.push(tabs[0], composer[0]);
    }
    if (["2.4.3", "2.4.4", "2.4.5", "2.5.1"].includes(version)) assert.equal(dashboardRoots.length, 2, "Install the dashboard and footer");
    const modelPickerRoots = Object.keys(assets).filter(name => name.endsWith(".js") && patched.read(assetsPath + name).includes("/*oc-model-picker*/"));
    if (["2.4.4", "2.4.5", "2.5.1"].includes(version)) assert.equal(modelPickerRoots.length, 2, "Patch and link both halves of the split model picker");
    if (version === "2.5.1") {
      const sends = modelPickerRoots.filter(name => patched.read(assetsPath + name).includes("__oc_prepare_long_text("));
      assert.equal(sends.length, 1, "Keep the send hook in the patched model picker chunk");
      const editor = patched.read(assetsPath + dashboardRoots[1]);
      assert.match(editor, /__oc_bind_long_text\([\w$]+,this\)/, "Bind long text in the same editor chunk as the usage footer");
      assert.doesNotMatch(editor, /__oc_prepare_long_text\(/);
    }
    console.log(execFileSync(process.execPath, ["--experimental-vm-modules", "module-link.check.mjs", target,
      panelName, mainName, routeName, "sidebar-codex.js", "chat-width.js", "voice-input.mjs", "long-text.mjs", ...dashboardRoots, ...modelPickerRoots], { cwd, encoding: "utf8" }));
    const fileContract = /openLocalFile:([\w$]+)=>void ([\w$]+)\.links\.open\(\{href:\1,session:([\w$]+)\.session\}\)/.test(main)
      && /\.toggleAttribute\([`'"]data-local-links[`'"],!![\w$]+\?\.openLocalFile\)/.test(main);
    assert.equal(patchedMain.includes('__ocBindFileRoot?.('), fileContract, "Bind only known native Markdown contracts");
    assert.equal(patchedMain.includes('__ocFileContext:()=>'), fileContract, "Keep the originating MountedSession, not the active project");
    if (fileContract) {
      const captured = patchedMain.match(/openLocalFile:(Object\.assign\(([\w$]+)=>void ([\w$]+)\.links\.open\(\{href:\2,session:([\w$]+)\.session\}\),\{__ocFileContext:\(\)=>\4\.session\}\))/);
      assert.ok(captured, "Capture the exact emitted native handler");
      const ownSession = { directory: "D:/old-session", server: { local: true } };
      const props = { session: ownSession };
      const nativeOpens = [];
      const handler = vm.runInNewContext(captured[1], {
        [captured[3]]: { links: { open: data => nativeOpens.push(data) } }, [captured[4]]: props,
      });
      assert.equal(handler.__ocFileContext(), ownSession);
      handler("remote.txt");
      assert.equal(nativeOpens[0].session, ownSession, "The original native fallback keeps its session");
      const rootBind = patchedMain.match(/window\.__ocBindFileRoot\?\.\(([\w$]+),\(\)=>([\w$]+)\?\.openLocalFile\?\.__ocFileContext\?\.\(\)\)/);
      assert.ok(rootBind);
      const root = {};
      let getSession;
      vm.runInNewContext(rootBind[0], { [rootBind[1]]: root, [rootBind[2]]: { openLocalFile: handler },
        window: { __ocBindFileRoot: (element, accessor) => { assert.equal(element, root); getSession = accessor; } } });
      assert.equal(getSession(), ownSession, "Execute the real Markdown root insertion");
      props.session = { directory: "D:/moved-session", server: { local: true } };
      assert.equal(getSession(), props.session, "Follow the owning provider, not a global current session");
    }
    for (const name of ["file-actions-main.mjs", "file-actions-core.mjs"]) {
      assert.equal(patched.read("out/main/" + name), fs.readFileSync(path.join(cwd, name), "utf8"));
    }
    assert.equal(patched.read(assetsPath + "file-actions.mjs"), fs.readFileSync(path.join(cwd, "file-actions.mjs"), "utf8"));
    assert.ok(patched.read("out/main/index.js").includes('import "./file-actions-main.mjs";'));
    assert.ok(patched.read("out/preload/index.cjs").includes('"__ocFiles"'));
    if (hasNativeGoals(version)) {
      const composer = Object.keys(assets).filter(name => name.endsWith(".js")).map(name => patched.read(assetsPath + name))
        .find(source => source.includes("__oc_prepare_long_text(") && source.includes(".data.session.prompt("));
      assert.ok(composer, "Keep long-text delivery on native-goal builds");
      assert.doesNotMatch(composer, /__oc_capture_goal|__oc_goal_metadata/);
      assert.ok(patchedMain.includes("opencode.goal"), "Preserve the native goal UI contract");
    }
    if (testGoals) {
      const composerName = Object.keys(assets).find(name => {
        if (!name.endsWith(".js")) return false;
        const source = clean.read(assetsPath + name);
        return source.includes(".data.session.prompt(") && source.includes("sessionDirectory:") && source.includes("images:");
      });
      const composer = patched.read(assetsPath + composerName);
      const native = clean.read(assetsPath + composerName);
      assert.equal(patched.read(assetsPath + "goal-composer.mjs"), fs.readFileSync(path.join(cwd, "goal-composer.mjs"), "utf8"));
      assert.equal((composer.match(/__oc_capture_goal\([\w$]+\.editor\?\.\(\),\{draft:/g) ?? []).length, 1);
      assert.equal((composer.match(/\.\.\.__oc_goal_metadata\(/g) ?? []).length, 1);
      // Execute the exact setEditor method against the actual Solid runtime.
      // Binding must wait until refs are attached and dispose on unmount.
      const method = composer.match(/setEditor\(([\w$]+)\)\{([\s\S]*?)\},restoreFocus:/);
      const locals = method[2].match(/^([\w$]+)=([\w$]+),([\w$]+)\.onEditor/);
      const lifecycle = method[2].match(/,([\w$]+)\(\(\)=>__oc_bind_goal\([\w$]+,this,\(\)=>([\w$]+)\.state,\1,([\w$]+)\)\)/);
      assert.ok(method && locals && lifecycle);
      let bound = 0, disposed = 0, attached = false;
      const node = {}, draft = {};
      const env = { [locals[1]]: undefined, [locals[3]]: { onEditor: value => assert.equal(value, node) },
        [lifecycle[2]]: { state: draft }, [lifecycle[1]]: runtime.createEffect, [lifecycle[3]]: runtime.onCleanup,
        __oc_bind_long_text: () => {}, __oc_bind_goal: (value, controller, getDraft, effect, cleanup) => {
          assert.equal(attached, true, "Do not search for a form while its native ref is detached");
          assert.equal(value, node); assert.equal(getDraft(), draft); assert.equal(controller.kind, "native");
          bound++; cleanup(() => { disposed++; });
        },
      };
      const setEditor = vm.runInNewContext(`({${method[0].replace(/,restoreFocus:$/, "")}}).setEditor`, env);
      let stop;
      runtime.root(dispose => { stop = dispose; setEditor.call({ kind: "native" }, node); assert.equal(bound, 0); attached = true; });
      assert.equal(bound, 1); stop(); assert.equal(disposed, 1);
      // Shell and slash-command delivery stay byte-for-byte native.
      for (const kind of ["shell", "command"]) {
        const start = native.lastIndexOf("async function ", native.indexOf(`await e.api.${kind}(`));
        const end = native.indexOf("async function ", start + 1);
        if (start >= 0 && end > start) assert.ok(composer.includes(native.slice(start, end)), `Keep native ${kind} sender`);
      }
    }
    await checkCompanionSetup(patchedMain, panelName);
    // Execute the real companion module and initializer with the official Solid
    // primitives; only DOM/services are isolated. The setup test above stubs it.
    const panelSource = patched.read(assetsPath + panelName);
    if (symbols.Markdown) assert.match(panelSource, new RegExp(`${symbols.Markdown} as Markdown`), "Import the exact native Markdown component");
    const startupWindow = new EventTarget();
    let observers = 0, intervals = 0;
    const styleElements = new Map();
    const startupDocument = Object.assign(new EventTarget(), {
      head: { appendChild: el => styleElements.set(el.id, el) }, body: {},
      getElementById: id => styleElements.get(id), createElement: () => ({}), querySelector: () => null,
    });
    const startup = vm.runInNewContext(panelSource.replace(/import\s*\{[^}]*\}\s*from\s*["'][^"']+["'];?/g, "")
      .replace("export function initCompanion", "function initCompanion").replace(/export\s*\{\s*BtwPanel as default\s*\};?/, "") + ';({initCompanion})', {
      ...runtime, window: startupWindow, document: startupDocument, Element: class {},
      MutationObserver: class { observe() { observers++; } },
      localStorage: { getItem: () => null, setItem() {} },
      setInterval: () => { intervals++; }, requestAnimationFrame: fn => fn(), setTimeout, clearTimeout,
    });
    const toggles = [];
    const startupExt = { sessions: { current: () => undefined }, layout: { toggle: (...args) => toggles.push(args) } };
    startup.initCompanion(startupExt);
    startup.initCompanion(startupExt);
    assert.equal(observers, 2, "Start both real selection and timeline observers once");
    assert.equal(intervals, 1, "Start real timeline polling once");
    assert.equal(typeof startupWindow.__oc_btw_slash, "function");
    startupWindow.__oc_btw_slash("", { id: "startup-session" });
    assert.equal(toggles[0][0], "btw:main");
    if (main.includes('`sidebar.inbox.working.placement`')) {
      assert.ok(patchedMain.includes("__ocDirectories.groups()"), "Group the native Inbox");
      assert.ok(patchedMain.includes("__ocDirectories.visible()"), "Keep shortcut order in sync with visible directory rows");
      assert.match(patchedMain, /open:target=>[\w$]+\.newDraft\(target\)/, "Use the native draft action for directory creation");
      assert.match(patchedMain, /label:\(\)=>[\w$]+\.t\(`command\.session\.new`\)/, "Resolve the localized label in the sidebar controller");
      const legacyMount = patchedMain.match(/([\w$]+)\(([\w$]+),__ocInboxDirectoryHeader\(([\w$]+)\(([\w$]+),\{get when\(\)\{return!([\w$]+)\.unlabeled\},get children\(\)\{return \3\(([\w$]+),\{[\s\S]{0,500}?\}\}\),\5,\1\),null\)/);
      const directMount = patchedMain.match(/([\w$]+)\(([\w$]+),__ocInboxDirectoryHeader\(([\w$]+)\.unlabeled\?null:([\w$]+)\(([\w$]+),\{get id\(\)\{return`[^`]+`\},get label\(\)\{return \3\.label\}[\s\S]{0,220}?\}\),\3,\1\),null\)/);
      assert.ok(legacyMount || directMount, "Mount the directory button without looking up translations in the row's DOM scope");
      const [mount, insert, dom, component, show, section, heading] = legacyMount ??
        [directMount[0], directMount[1], directMount[2], directMount[4], null, directMount[3], directMount[5]];
      const node = () => ({ children: [], append(...children) { this.children.push(...children); }, setAttribute(key, value) { this[key] = value; }, addEventListener(key, fn) { this[key] = fn; } });
      const host = node();
      let opened = 0;
      const headerHelper = patchedMain.match(/__ocInboxDirectoryHeader=(function inboxDirectoryHeader\([\s\S]+?\n\});/)?.[1];
      assert.ok(headerHelper);
      const props = { label: "repo", newSessionLabel: "新建会话", async newSession() { opened++; } };
      const scope = {
        [insert]: (parent, child) => parent.append(child), [dom]: host,
        [component]: (render, props) => render(props),
        [heading]: () => node(),
        document: { createElement: node },
      };
      if (show) scope[show] = props => props.when ? props.children : undefined;
      const renderHeader = vm.runInNewContext(`const __ocInboxDirectoryHeader=${headerHelper};${section}=>{${mount}}`, scope);
      renderHeader(props);
      const button = host.children[0].children[1];
      assert.equal(button["aria-label"], "新建会话 · repo");
      button.click();
      assert.equal(opened, 1);
      renderHeader({ unlabeled: true });
      assert.equal(host.children[1] ?? null, null, "Do not add a header to the pins or the show-more row");
      assert.ok(!patchedMain.includes('id:`drafts`,get label(){return'), "Remove the standalone Drafts section in the sidebar");
      const inboxModel = patchedMain.match(/([\w$]+)=([\w$]+)\(\(\)=>\{let [\w$]+=([\w$]+)\.entries\(\),[\w$]+=new Map\(([\w$]+)\(([\w$]+)\.state\)\.map\(\([\w$]+,[\w$]+\)=>\[([\w$]+)\([\w$]+\),[\w$]+\]\)\),[^;]+;return\{needs:[^;]+?\}\}\)(?=,__ocWorkingRefs)/);
      assert.ok(inboxModel, "Find the patched official Inbox model");
      const [, model, memo, inbox, pinRefs, pins, pinKey] = inboxModel;
      const archived = inboxModel[0].match(/filter\(entry=>entry.status===`working`&&!([\w$]+)\(entry\)\)\.toSorted\(([\w$]+)\)/);
      const waiting = inboxModel[0].match(/\.filter\(([\w$]+)\)\.toSorted\(\([\w$]+,[\w$]+\)=>\([\w$]+\.since\?\?1\/0\)/);
      const recentLimit = inboxModel[0].match(/([\w$]+)\.recentExpanded\?[\w$]+:[\w$]+\.filter\(\(entry,index\)=>index<([\w$]+)/);
      assert.ok(archived && waiting && recentLimit, "Resolve the patched model's native dependencies");
      const row = (key, updated, status = "ready", archived = false) => ({ key, status, ctx: { sdk: { scope: "local" } }, session: { time: { updated, created: updated, idle: updated, archived: archived ? 1 : undefined } } });
      const pinned = row("pin", 4, "working");
      const active = row("active", 2);
      const entries = [pinned, row("newer", 3), active, row("older", 1), row("archived", 5, "working", true)];
      const state = { recentExpanded: false, archivedExpanded: true };
      const cutoffs = inboxModel[0].match(/\.serverCutoffs\?\.\[[\w$]+\.ctx\.sdk\.scope\][\s\S]+?&&([\w$]+)\([\w$]+\.session,[\w$]+\.since,[\w$]+\([\w$]+\)\)[\s\S]+?\.selected\([\w$]+\)\|\|([\w$]+)\([\w$]+\.session,/);
      const cutoffFns = cutoffs?.slice(1).map(name => {
        const fn = main.slice(main.indexOf(`function ${name}(`)).match(/^function [\w$]+\([^)]*\)\{[^{}]*\}/)?.[0];
        assert.ok(fn, `Locate native cutoff function ${name}`);
        return fn;
      }) ?? [];
      if (main.includes('`serverCutoffs`')) assert.ok(cutoffs, "Keep native server cutoffs for settled and archived sessions");
      const readModel = vm.runInNewContext(`${cutoffFns.join("\n")}\nconst ${inboxModel[0]};${model}`, {
        [memo]: fn => fn, [inbox]: { entries: () => entries, selected: item => item === active },
        [pinRefs]: () => [pinned], [pins]: {}, [pinKey]: item => item.key,
        [archived[1]]: item => Boolean(item.session.time.archived), [archived[2]]: () => 0,
        [waiting[1]]: item => item.status === "input" || item.status === "approval",
        [recentLimit[1]]: state, [recentLimit[2]]: 2,
      });
      const keys = items => items.map(item => item.key).join(",");
      assert.equal(keys(readModel().recent), "pin,newer,active");
      assert.equal(keys(readModel().working), "pin");
      active.status = "working";
      active.since = 100;
      assert.equal(keys(readModel().recent), "pin,newer,active", "Starting work keeps the session in place above");
      assert.equal(keys(readModel().working), "pin,active", "Working is an extra view, including pinned runs");
      assert.equal(keys(readModel().archived), "archived");
      active.status = "done";
      assert.equal(keys(readModel().recent), "pin,newer,active");
      assert.equal(keys(readModel().working), "pin", "Completion only drops the working copy");
      entries.find(item => item.key === "older").status = "working";
      assert.equal(keys(readModel().recent), "pin,newer,active,older", "A run beyond the recent limit remains visible above");
      assert.equal(readModel().more, false, "Do not offer more if every session is already displayed");
      if (cutoffs) {
        state.serverCutoffs = { local: 10 };
        assert.equal(keys(readModel().recent), "pin,active,older", "Old settled rows respect the cutoff, but existing Working rows stay visible");
        assert.equal(keys(readModel().archived), "", "Old archived sessions respect the cutoff too");
      }
      assert.match(patchedMain, /return \[\.\.\.new Set\(\[.*?\.\.\.__ocDirectories\.visible\(\)/);
      assert.equal([...patchedMain.matchAll(/rows:\(\)=>[\w$]+\((?:\(\)=>[\w$]+\(\)\.working|[\w$]+),false,true\)/g)].length, 2);
      if (main.includes(".setRemovedSessionSuccessor(")) {
        const navigation = patchedMain.match(/([\w$]+)=(\(\)=>\{let ([\w$]+)=([\w$]+)\(\),([\w$]+)=([\w$]+)\(\);return \[\.\.\.new Set\(\[\.\.\.\3\.current,\.\.\.\3\.needs,\.\.\.__ocDirectories\.visible\(\),[\s\S]{0,300}?\.map\([\w$]+=>[\w$]+\.key\)\)\]\})/);
        assert.ok(navigation, "Find the shared navigation and successor order");
        const [, navigationKey, navigate, , modelRead, , workingRead] = navigation;
        const callback = patchedMain.match(/\.setRemovedSessionSuccessor\((([\w$]+)=>\{let ([\w$]+)=[\w$]+=>[\s\S]{0,300}?if\(!([\w$]+)\|\|!\3\(\4\.entry\)\)return!1;let [\w$]+=new Set\(([\w$]+)\(\)\),[\w$]+=([\w$]+)\(\4\.keys,\4\.entry\.key,[\s\S]{0,300}?return!![\w$]+&&[\s\S]{0,150}?return [\w$]+\?\(([\w$]+)\.open\([\w$]+\),!0\):!1\})\)/);
        assert.ok(callback && callback[5] === navigationKey, "The native successor reads the same patched navigation order");
        const [, successorCallback, , , snapshot, , successorName, inboxApi] = callback;
        const successorAt = patchedMain.indexOf(`function ${successorName}(`);
        const successor = patchedMain.slice(successorAt).match(/^function [\w$]+\([^)]*\)\{[^{}]*\}/)?.[0];
        assert.ok(successor);
        const a = { key: "a", server: "local", session: { id: "a" } };
        const hidden = { key: "hidden" };
        const next = { key: "next" };
        const otherRun = { key: "other-run" };
        const byKey = new Map([a, hidden, next, otherRun].map(row => [row.key, row]));
        let directories = [a, hidden, next];
        let openedKey;
        const side = navigate.match(/\.\.\.([\w$]+)\(\)\?\[\]:/)[1];
        const expanded = navigate.match(/([\w$]+)\.archivedExpanded/)?.[1];
        const archiveRows = navigate.match(/\?\[\]:[\w$]+,\.\.\.([\w$]+)\(\),\.\.\.[\w$]+\(\)\?/)?.[1];
        assert.ok(expanded || archiveRows, "Keep the official archived row selector in navigation");
        const peek = { key: "open-archived" };
        let archivedVisible = [];
        const runtime = vm.runInNewContext(`${successor};const ${navigationKey}=${navigate};({keys:${navigationKey},remove:${successorCallback}})`, {
          [modelRead]: () => ({ current: [], needs: [], archived: [] }), [workingRead]: () => [next, otherRun],
          [side]: () => true,
          ...(expanded ? { [expanded]: { archivedExpanded: false } } : { [archiveRows]: () => archivedVisible }),
          __ocDirectories: { visible: () => directories },
          [snapshot]: { entry: a, keys: ["a", "hidden", "next", "other-run"] },
          [inboxApi]: { byKey: () => byKey, open: row => { openedKey = row.key; } },
        });
        assert.equal(runtime.keys().join(","), "a,hidden,next,other-run", "Prefer the upper row for a duplicated running session");
        directories = [next];
        assert.equal(runtime.remove({ server: "local", sessionIDs: ["a"] }), true);
        assert.equal(openedKey, "next", "Archiving the current session skips rows in collapsed directory groups");
        if (!expanded) {
          archivedVisible = [peek];
          assert.equal(runtime.keys().join(","), "next,open-archived,other-run", "Keep the selected archived row in navigation while Archived is collapsed");
        }
      }
      for (const pattern of [/onArchive:\(\)=>void [\w$]+\.archive\([\w$]+\(\)\)/, /onUnarchive:\(\)=>void [\w$]+\.unarchive\([\w$]+\(\)\)/, /\.plural\(`sidebar\.inbox\.elapsed\.days`,Math\.floor/]) {
        const native = main.match(pattern)?.[0];
        assert.ok(native && patchedMain.includes(native), `Keep native Inbox behavior: ${pattern}`);
      }
      assert.match(patchedMain, /if\([\w$]+\.__ocDirectory\)\{[^{}]+\.hidden=true\}return/, "Hide the repeated label only on grouped cards");
      assert.ok(!patchedMain.includes("host.className='oc-cx-host-container"), "Do not replace the official Inbox with the legacy sidebar");
    } else {
    assert.ok(patchedMain.includes("host.className='oc-cx-host-container"), "Do not silently skip legacy Codex sidebar injection");
    const sidebarAt = patchedMain.indexOf("host.className='oc-cx-host-container");
    const sidebarStart = patchedMain.lastIndexOf("(()=>{var ", sidebarAt);
    // settings has its own IIFE: find the actual final return, not that closure.
    const sidebarReturn = patchedMain.indexOf("return ", patchedMain.indexOf("cxStart=m=>", sidebarAt));
    const sidebarFinish = patchedMain.indexOf("})()", sidebarReturn) + 4;
    const sidebarCode = patchedMain.slice(sidebarStart, sidebarFinish);
    const deps = sidebarCode.match(/var deps=\{servers:([\w$]+)(\(\))?,tabsStore:([\w$]+),tabs:([\w$]+),current:\(\)=>([\w$]+)\(\),tabKey:([\w$]+),serverKey:([\w$]+)\.key,settings:\(\(\)=>\{try\{return ([\w$]+)\(\)/);
    const expr = sidebarCode.match(/orig=([\w$]+)\(([\w$]+),\{/);
    const template = sidebarCode.match(/^\(\(\)=>\{var ([\w$]+)=([\w$]+)\(\)/);
    const insert = sidebarCode.match(/return ([\w$]+)\(\w+,\[host,origWrap\]\)/);
    assert.ok(deps && expr && template && insert, "Resolve injected sidebar bindings");
    let mounted, cleaned = false, mountedHost, originalWrap;
    const nativeTabs = [{ id: "one" }], nativeStore = {}, nativeServers = {};
    const bindings = {
      [deps[1]]: deps[2] ? () => nativeServers : nativeServers, [deps[3]]: nativeStore, [deps[4]]: nativeTabs,
      [deps[5]]: () => nativeTabs[0], [deps[6]]: tab => tab.id, [deps[7]]: { key: s => s.id }, [deps[8]]: () => ({}),
      [expr[1]]: (component, props) => props === undefined ? component() : ({ component, props }), [expr[2]]: () => {},
      [template[2]]: () => ({}), [insert[1]]: (target, content) => { if (Array.isArray(content)) originalWrap = content[1]; },
      __oc_cx_onCleanup: fn => { bindings.dispose = fn; },
      document: { createElement: () => ({ style: {} }) },
      window: { __oc_cx_sidebar: { mount(host, deps) { mountedHost = host; mounted = deps; return () => { cleaned = true; }; } } },
    };
    const globalProvider = main.match(/\{use:([\w$]+),provider:[\w$]+\}=[\w$]+\(\{name:`Global`,init:/)?.[1];
    if (globalProvider) {
      assert.equal(deps[1], globalProvider, "Use the real Global hook, not a shadowed layout local");
      assert.equal(deps[2], "()");
    }
    vm.runInNewContext(sidebarCode, bindings);
    assert.equal(mounted.tabs, nativeTabs);
    assert.equal(mounted.tabsStore, nativeStore);
    assert.equal(mounted.servers, nativeServers);
    assert.equal(mounted.current(), nativeTabs[0]);
    assert.equal(mounted.tabKey(nativeTabs[0]), "one");
    assert.ok(mountedHost.className.includes("oc-cx-host-container"));
    assert.equal(originalWrap.style.display, "contents", "Native sidebar visible until first usable snapshot");
    assert.equal(mountedHost.style.display, "none");
    mounted.onReady(true);
    assert.equal(originalWrap.style.display, "none");
    assert.equal(mountedHost.style.display, "");
    mounted.onReady(false);
    assert.equal(originalWrap.style.display, "contents", "Restore the native sidebar if the adapter becomes unavailable");
    bindings.dispose();
    assert.equal(cleaned, true, "Dispose sidebar on native container cleanup");

    // Run the shipped adapter too: a successful mount alone cannot prove that
    // a changed Global context API can still supply projects/history.
    const adapterSource = fs.readFileSync(path.join(cwd, "cx-sidebar.js"), "utf8")
      .replace("export function mount", "function mount")
      .replace("  injectStyle();", '  host.check={api};render=(model)=>{host.model=model;};');
    const adapterScope = {
      document: Object.assign(new EventTarget(), { documentElement: { lang: "en" } }), window: new EventTarget(),
      localStorage: { getItem: () => null, setItem() {} }, setInterval: () => 1, clearInterval() {},
      setTimeout, clearTimeout, AbortController,
    };
    const adapterMount = vm.runInNewContext(adapterSource + ';mount', adapterScope);
    const adapterHost = { style: {}, classList: { add() {} }, addEventListener() {}, querySelectorAll: () => [], isConnected: true };
    const context = {
      isLocal: true, projects: { used: () => [{ id: "native-project", name: "Native project", worktree: "/native", sandboxes: [] }] },
      data: { session: { list: () => [] } },
      sdk: { connection: { status: () => "connected" }, api: { session: { list: async () => ({
        data: [{ id: "native-session", title: "Native session", projectID: "native-project", location: { directory: "/native" }, time: { created: 1 } }], cursor: {},
      }) } } },
    };
    const connection = { id: "native-server" };
    const lookup = key => { assert.equal(key, "native-server"); return context; };
    const hasModernContext = /serverCtx\([\w$]+\)\{return/.test(main);
    const adapterDispose = adapterMount(adapterHost, { ...mounted, tabs: [], current: () => undefined,
      servers: { servers: { list: () => [connection] }, ...(hasModernContext ? { serverCtx: lookup } : { ensureServerCtx: () => context }) },
    });
    await adapterHost.check.api.refresh();
    const adapterSnapshot = adapterHost.check.api.snapshot();
    assert.equal(adapterSnapshot.servers[0]?.projects[0]?.worktree, "/native", "Read actual project data, not just mount an empty shell");
    assert.equal(adapterSnapshot.servers[0]?.sessions[0]?.id, "native-session", "Read history through the official context API shape");
    adapterDispose();
    }
    const result = patched.read(assetsPath + routeName);
    const withoutUsage = result.replace(/ocUsageSession:\(\)=>([\w$]+)\.session\.data\.isChild\(\)\?void 0:\1\.view\(\),/, "");
    const timelineRoute = patchRoute(route);
    const hasUserTime = result.includes("__ocMountUserMessageTime(");
    if (version === "2.4.3") assert.ok(hasUserTime, "Render send times in the native user footer");
    assert.equal(withoutUsage, hasUserTime ? patchUserMessageTime(timelineRoute) : timelineRoute,
      "The usage bridge and user timestamp must be the only changes on top of the existing route patch");
    checkTimelineBridge(result);
    assert.ok(result.includes("ui.message.forkMessage"), "Keep official fork action");
    const copyFooter = route.match(/function [\w$]+\(e\)\{(?:(?!function [\w$]+\(e\)\{)[\s\S])*?ui\.message\.copyResponse[\s\S]*?\}\}/)?.[0];
    assert.ok(copyFooter && result.includes(copyFooter), "Do not inject into assistant footer");
    const nativeQuoteAt = route.indexOf("data-component=timeline-quote");
    if (nativeQuoteAt >= 0) {
      const nativeQuoteStart = route.lastIndexOf("var ", nativeQuoteAt);
      const nativeQuoteEndMatch = route.slice(nativeQuoteAt).match(/[\w$]+\(\[`mousedown`\]\);/);
      const nativeQuoteEnd = nativeQuoteEndMatch ? nativeQuoteAt + nativeQuoteEndMatch.index : -1;
      assert.ok(nativeQuoteStart >= 0 && nativeQuoteEnd > nativeQuoteAt, "Resolve native quote toolbar/controller boundaries");
      assert.ok(result.includes(route.slice(nativeQuoteStart, nativeQuoteEnd)), "Keep the entire official quote toolbar/controller byte-identical");
    }
    let checked = 0;
    function walk(tree, prefix = "") {
      for (const [name, entry] of Object.entries(tree.files || {})) {
        const file = prefix + name;
        if (entry.files) { walk(entry, file + "/"); continue; }
        const old = clean.node(file);
        if (old?.offset === entry.offset && old?.size === entry.size || !/\.m?js$|\.cjs$/.test(name)) continue;
        const bytes = patched.bytes(file);
        assert.equal(crypto.createHash("sha256").update(bytes).digest("hex"), entry.integrity.hash);
        const tempFile = path.join(dir, `${checked++}-${name}`);
        fs.writeFileSync(tempFile, bytes);
        execFileSync(process.execPath, ["--check", tempFile]);
        const source = bytes.toString();
        for (const match of source.matchAll(/(?:from\s*|import\s*\(?\s*)["'`](\.[^"'`]+)["'`]/g)) {
          assert.ok(patched.node(path.posix.normalize(path.posix.join(path.posix.dirname(file), match[1]))), `Missing import ${match[1]} in ${file}`);
        }
        // Existence alone is insufficient: stale aliases can name unrelated functions.
        for (const match of source.matchAll(/import\s*\{([^}]+)\}\s*from\s*["']\.\/main-[^"']+["']/g)) {
          for (const entry of match[1].split(",").filter(s => s.trim())) {
            assert.ok(exports.has(entry.trim().split(/\s+as\s+/)[0]), `Unknown main export: ${entry}`);
          }
        }
      }
    }
    walk(patched.header);
    const configFile = path.join(configDirectory, "opencode.jsonc");
    assert.equal(fs.existsSync(configFile), testGoals, "Only supported clients receive goal registration");
    if (fs.existsSync(configFile)) {
      const { parse } = await import("./goal-plugin/dist/jsonc.mjs");
      const config = parse(fs.readFileSync(configFile, "utf8"));
      assert.equal(fs.readFileSync(jsonFile, "utf8"), jsonBefore, "Dual config installation must not modify the other file");
      assert.equal(config.shell, "existing-shell");
      assert.equal(config.plugins.length, 1);
      const plugin = config.plugins[0];
      assert.ok(plugin.startsWith(configDirectory.replaceAll("\\", "/")), "Deploy only into the isolated configuration directory");
      assert.equal(fs.existsSync(path.join(plugin, "node_modules")), false);
      assert.equal(fs.existsSync(path.join(plugin, "server.mjs")), true);
      execFileSync(process.execPath, ["--check", path.join(plugin, "server.mjs")]);
      console.log(execFileSync(process.execPath, ["apply-mod.mjs", "--restore", "--force"], { cwd, env, encoding: "utf8" }));
      assert.equal(parse(fs.readFileSync(configFile, "utf8")).plugins.length, 0);
      assert.equal(fs.readFileSync(jsonFile, "utf8"), jsonBefore, "Dual config restore must not modify the other file");
      assert.ok(fs.existsSync(path.join(plugin, "server.mjs")), "Restore does not delete plugin storage or deployment files");
    } else {
      console.log(execFileSync(process.execPath, ["apply-mod.mjs", "--restore", "--force"], { cwd, env, encoding: "utf8" }));
    }
    assert.deepEqual(fs.readFileSync(target), original);
    console.log(`Official ASAR integration passed: ${checked} changed scripts, real module linking, integrity, native fork/quote/footer, Solid runtime, real companion startup, sidebar data and idempotence.`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
console.log("Bundle checks passed: native actions preserved, virtual-scroll bridge execution/row precedence, unknown symbols rejected, empty/mapped Vite dependencies and companion setup/render.");
