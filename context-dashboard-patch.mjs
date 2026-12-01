// Pass the route's MountedSession through the real composer. The footer owns
// the control and its lifecycle; no document-wide composer search is needed.
export function patchContextDashboard(main, route, composer, readAsset, mainFile, composerFile, symbols) {
  const one = (source, pattern) => {
    const matches = [...source.matchAll(pattern)];
    if (matches.length !== 1) throw new Error(`用量面板契约不匹配（${matches.length} 处）`);
    return matches[0];
  };
  const [, lastAssistant] = one(main, /\blastAssistantWithUsage:\(\)=>([\w$]+),/g);
  const [, resolveModel] = one(main, /\blet [\w$]+=([\w$]+)\([\w$]+\.session,[\w$]+\.model\)\?\.model,[\w$]+=[\w$]+\.tokens\.input\+[\w$]+\.tokens\.output/g);
  const entry = one(main, /([\w$]+)=([\w$]+)=>\{let [\w$]+=[\w$]+\(\(\)=>[\w$]+\(\(\)=>import\(`\.\/(tab-[\w-]+\.js)`\),[^;]+;[^;]+;let [\w$]+=\{id:`main`,get title\(\)\{return \2\.t\(`tab\.title`\)\},draggable:!1,first:!0,fallback:!0/g);
  const [, setup, ctx, tabName] = entry;
  one(main, new RegExp(`\\bcontext:\\{\\.\\.\\.[\\w$]+,windowEntry:[\\w$]+\\(${setup.replaceAll('$', '\\$')}\\)\\}`, 'g'));
  const anchorEnd = entry.index + `${setup}=${ctx}=>{`.length;
  const tab = readAsset(tabName);
  if (!tab?.includes('data-slot=session-usage-content') || !tab.includes('`stats.cacheTokens`')) throw new Error("缺少原生用量面板");
  const [, props, stats] = one(tab, /function [\w$]+\(([\w$]+)\)\{let [\w$]+=[\w$]+\(\),[^;]+;[\w$]+\(\(\)=>\1\.session\);[\s\S]+?\b([\w$]+)=\[\{label:`stats\.session`/g);
  const [, latest] = one(tab, /\{label:`stats\.lastActivity`,value:\(\)=>[\w$]+\(\)\.time\(([\w$]+)\(\)\?\.message\.time\.created\)\}\]/g);
  const grid = one(tab, new RegExp(`([\\w$]+)\\(([\\w$]+),([\\w$]+)\\([\\w$]+,\\{each:${stats.replaceAll('$', '\\$')},children:`, 'g'));
  const imports = `import { ${symbols.createEffect} as __ocUsageEffect, ${symbols.onCleanup} as __ocUsageCleanup, ${symbols.createMemo} as __ocUsageMemo } from "./${mainFile}";\n`;
  const routeMount = one(route, /([\w$]+),\{get model\(\)\{return ([\w$]+)\.model\.composer\},borderUnderlay:!0,get readOnly\(\)\{return \2\.model\.queue\.undoing\(\)\}/g);
  const routeModule = one(route, new RegExp(`import\\{([^}]+)\\}from"\\./${composerFile.replaceAll('.', '\\.')}"`, 'g'));
  const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const exported = id => one(main.slice(main.lastIndexOf("export{")), new RegExp(`[,\\{]${escape(id)}(?: as ([\\w$]+))?(?=[,}])`, "g"))[1] ?? id;
  const external = routeModule[1].split(',').find(name => name.endsWith(` as ${routeMount[1]}`))?.split(' as ')[0];
  if (!external) throw new Error("缺少会话输入框导出");
  const [, wrapper] = one(composer.slice(composer.lastIndexOf('export{')), new RegExp(`[,\\{]([\\w$]+) as ${escape(external)}(?=[,}])`, 'g'));
  const wrapperProps = one(composer, new RegExp(`function ${escape(wrapper)}\\(([\\w$]+)\\)\\{(?:(?!\\bfunction )[\\s\\S])+?\\(([\\w$]+),\\{get controller\\(\\)\\{return \\1\\.model\\},get borderUnderlay\\(\\)`, 'g'));
  const baseProps = one(composer, /function ([\w$]+)\(([\w$]+)\)\{let [^;]+?=\2\.controller\.state,[^;]+?=\2\.controller\.view,[\s\S]+?([\w$]+)=[\w$]+\(\(\)=>\2\.controller\.mode\(\)\)/g);
  if (baseProps[1] !== wrapperProps[2] || !composer.includes('data-slot=composer-controls') || !composer.includes('data-slot=composer-actions')) throw new Error("无法验证输入框工具栏");
  const mount = one(composer, /([\w$]+)\.addEventListener\(`scroll`,[\w$]+\);var [\w$]+=[\w$]+;typeof [\w$]+==`function`\?[\w$]+\([\w$]+,\1\):[\w$]+=\1;var [\w$]+=[\w$]+;return typeof [\w$]+==`function`\?[\w$]+\([\w$]+,([\w$]+)\):[\w$]+=\2,/g);
  if (mount.index < baseProps.index || mount.index >= wrapperProps.index) throw new Error("无法验证输入框工具栏挂载点");
  const mountAt = mount.index + mount[0].lastIndexOf(";return ") + ";return ".length;
  const wrapperAnchor = wrapperProps[0].lastIndexOf("{get controller()");
  const wrapperAt = wrapperProps.index + wrapperAnchor + 1;
  const patchedComposer = composer.slice(0, mountAt) +
    `${baseProps[2]}.ocUsageSession&&__ocMountUsage(${mount[1]},${mount[2]},${baseProps[2]}.ocUsageSession,()=>${baseProps[3]}()===\`normal\`,()=>${baseProps[2]}.controller.model.selection.key(),__ocUsageLast,__ocUsageModel,__ocUsageEffect,__ocUsageCleanup,__ocUsageMemo,__ocUsageSignal),` + composer.slice(mountAt, wrapperAt) +
    `get ocUsageSession(){return ${wrapperProps[1]}.ocUsageSession},` + composer.slice(wrapperAt);
  return {
    main: 'import { bindUsageDashboard as __ocBindUsage } from "./context-dashboard.mjs";\n' +
      main.slice(0, anchorEnd) + `__ocBindUsage(${ctx});` + main.slice(anchorEnd),
    route: route.slice(0, routeMount.index + routeMount[1].length + 2) +
      `ocUsageSession:()=>${routeMount[2]}.session.data.isChild()?void 0:${routeMount[2]}.view(),` +
      route.slice(routeMount.index + routeMount[1].length + 2),
    composer: imports + `import { ${symbols.createSignal} as __ocUsageSignal, ${exported(lastAssistant)} as __ocUsageLast, ${exported(resolveModel)} as __ocUsageModel } from "./${mainFile}";\n` +
      'import { mountUsageToolbar as __ocMountUsage } from "./context-toolbar.mjs";\n' + patchedComposer,
    tabName,
    tab: imports + 'import { contextDashboard as __ocUsageDashboard } from "./context-dashboard.mjs";\n' +
      tab.slice(0, grid.index) + `${grid[1]}(${grid[2]}.parentNode,__ocUsageDashboard(()=>${props}.session,()=>${latest}()?.message,__ocUsageEffect,__ocUsageCleanup,__ocUsageMemo),${grid[2]}),` + tab.slice(grid.index),
  };
}
