const filter = /\.\.\.([\w$]+)\.groups\.flatMap\(([\w$]+)=>\{let ([\w$]+)=\2\.items\.filter\(([\w$]+)=>!([\w$]+)\.has\(([\w$]+)\(\4\)\)\);return \3\.length>0\?\[\{\.\.\.\2,items:\3\}\]:\[\]\}\)/g;
const rows = /([\w$]+)\(\)\.flatMap\(([\w$]+)=>\2\.items\.map\(([\w$]+)=>\(\{id:([\w$]+)\(\3\),item:\3,group:\2\}\)\)\)/g;
const memoRows = /([\w$]+)\(\)\.flatMap\(([\w$]+)=>\2\.items\.map\(([\w$]+)=>\{let ([\w$]+)=([\w$]+)\.get\(([\w$]+)\(\3\)\);return \4\?\.item===\3&&\4\.section===\2\.category&&\4\.title===\2\.title\?\4:\{id:\6\(\3\),item:\3,section:\2\.category,title:\2\.title\}\}\)\)/g;
const workspaceRows = /([\w$]+)\(\)\.flatMap\(([\w$]+)=>\2\.items\.map\(([\w$]+)=>\{let ([\w$]+)=([\w$]+)\.get\(([\w$]+)\(\3\)\);return \4\?\.item===\3&&\4\.section===\2\.key&&\4\.list===\2\.list&&\4\.workspace===\2\.workspace\?\4:\{id:\6\(\3\),item:\3,section:\2\.key,list:\2\.list,workspace:\2\.workspace\}\}\)\)/g;
const flatProviderRows = new RegExp(workspaceRows.source.replace('&&\\4\\.workspace===\\2\\.workspace', '').replace(',workspace:\\2\\.workspace', ''), 'g');
const splitInput = /,([\w$]+)=new Set\(\[\.\.\.[\w$]+,\.\.\.[\w$]+\.map\([\w$]+\)\]\),([\w$]+)=([\w$]+)\(([\w$]+)\.groups\.map\(([\w$]+)=>\(\{\.\.\.\5,items:\5\.items\.filter\(([\w$]+)=>!\1\.has\([\w$]+\(\6\)\)\)\}\)\)\)(?=,[\w$]+=new Set|;return\[)/g;
const splitRows = source => [...source.matchAll(workspaceRows), ...source.matchAll(flatProviderRows)];

export function patchSplitModelPicker(dialog, readChunk) {
  const mappings = splitRows(dialog);
  if (!dialog.includes('dialog.model.group.free') || !mappings.length) return;
  const [mapping] = mappings;
  const [originalRows, sections, section, item, row, cache, modelKey] = mapping;
  const beforeRows = dialog.slice(0, mapping.index);
  const controller = beforeRows.match(new RegExp(`${escapeRegExp(sections)}=[\\w$]+\\(\\(\\)=>([\\w$]+)\\(\\{groups:`))?.[1];
  const list = rowList(beforeRows);
  const selected = /([\w$]+)=\(\)=>[\w$]+\(([\w$]+)\.model\.id\),[\w$]+=\(\)=>\2\.attrs\[`data-active`\]/g;
  const favorites = favoriteCalls(dialog, modelKey);
  const imports = [...dialog.matchAll(/import\s*\{([^}]+)\}\s*from\s*["'`]\.\/([^"'`]+)["'`]/g)];
  const dependency = imports.flatMap(([, names, file]) => names.split(',').flatMap(entry => {
    const [exported, local = exported] = entry.trim().split(/\s+as\s+/);
    return controller && local === controller ? [{ exported, file }] : [];
  }));
  if (mappings.length !== 1 || !list || [...dialog.matchAll(selected)].length !== 1 || favorites.length !== 1 || dependency.length !== 1) {
    throw new Error('无法安全定位新版模型选择器的分组或导航，未写入补丁。');
  }
  const { exported, file } = dependency[0];
  const helper = readChunk(file);
  const fn = helper?.match(/export\{([^}]+)\}/)?.[1].split(',').find(entry => entry.split(/\s+as\s+/).at(-1) === exported)?.split(/\s+as\s+/)[0];
  const splits = helper ? [...helper.matchAll(splitInput)] : [];
  if (!fn || splits.length !== 1 || !helper.slice(helper.lastIndexOf('function ', splits[0].index), splits[0].index).startsWith(`function ${fn}(`)) {
    throw new Error('无法安全定位新版模型选择器的 Free 分组，未写入补丁。');
  }
  // Keep the native row shape and memo comparison in both the nested (2.4.4)
  // and flat (2.4.5) layouts. Only the row identity becomes section-scoped.
  const key = `${modelKey}(${item})`;
  const patchedRows = originalRows
    .replace(`let ${row}=${cache}.get(${key});`, () => `let __oc_row=JSON.stringify([${section}.key,${key}]),${row}=${cache}.get(__oc_row);`)
    .replace(`{id:${key},`, '{id:__oc_row,');
  return {
    file,
    helper: helper.replace(splitInput, ',$2=$3($4.groups)/*oc-model-picker*/'),
    dialog: dialog.replace(originalRows, () => `${patchedRows}/*oc-model-picker*/`)
      .replace(selected, (all, binding, row) => all.replace(`${row}.model.id`, `${modelKey}(${row}.model.item)`))
      .replace(favorites[0][0], favoriteNavigation(list, favorites[0])),
  };
}

const escapeRegExp = value => value.replaceAll('$', '\\$');
const rowList = prefix => prefix.match(/([\w$]+)=[\w$]+\([\w$]+=>\{let [\w$]+=new Map\([\w$]+\.map\([\w$]+=>\[[\w$]+\.id,[\w$]+\]\)\);return $/)?.[1];
function favoriteCalls(source, modelKey) {
  const pattern = /([\w$]+)\?\.setActive\(([\w$]+)\(([\w$]+)\)\),([\w$]+)\(\{type:`keyboard`,id:\2\(\3\),repeat:!1\}\)/g;
  return [...source.matchAll(pattern)].filter(match => match[2] === modelKey);
}

function favoriteNavigation(list, [, widget, key, item, dispatch]) {
  return () => `(()=>{let __oc_rows=${list}(),__oc_active=${widget}?.active()?.id,__oc_model=${key}(${item}),__oc_id=(__oc_rows.find(row=>row.id===__oc_active&&${key}(row.item)===__oc_model)??__oc_rows.find(row=>${key}(row.item)===__oc_model))?.id;__oc_id&&${widget}?.setActive(__oc_id),${dispatch}({type:\`keyboard\`,id:__oc_id,repeat:!1})})()`;
}

export function isModelPickerChunk(source) {
  return source.includes('dialog.model.recent') &&
    (source.includes('/*oc-model-picker*/') || [...source.matchAll(filter)].length > 0 ||
      (source.includes('dialog.model.group.free') && splitRows(source).length > 0));
}

// Keep shortcut sections independent from the configured provider lists.
export function patchModelPicker(source) {
  if (source.includes('/*oc-model-picker*/')) return source;
  const filters = [...source.matchAll(filter)];
  const mappings = [...source.matchAll(rows)], memoMappings = [...source.matchAll(memoRows)];
  if (!source.includes('dialog.model.recent') || filters.length !== 1 || mappings.length + memoMappings.length !== 1) {
    throw new Error('无法安全定位模型选择器分组与行标识，未写入补丁。');
  }
  if (memoMappings.length) {
    const mapping = memoMappings[0];
    const modelKey = mapping[6];
    const list = rowList(source.slice(0, mapping.index));
    const selected = /([\w$]+)=\(\)=>[\w$]+\(([\w$]+)\.model\.id\),[\w$]+=\(\)=>\2\.attrs\[`data-active`\]/g;
    const favorites = favoriteCalls(source, modelKey);
    if (!list || [...source.matchAll(selected)].length !== 1 || favorites.length !== 1) {
      throw new Error('无法安全定位模型选择器的当前模型或收藏导航，未写入补丁。');
    }
    const [favoriteCall] = favorites[0];
    return source.replace(filter, '...$1.groups.filter(group=>group.items.length>0)/*oc-model-picker*/')
      .replace(memoRows, '$1().flatMap($2=>$2.items.map($3=>{let __oc_row=JSON.stringify([$2.category,$6($3)]),$4=$5.get(__oc_row);return $4?.item===$3&&$4.section===$2.category&&$4.title===$2.title?$4:{id:__oc_row,item:$3,section:$2.category,title:$2.title}}))')
      .replace(selected, (all, binding, row) => all.replace(`${row}.model.id`, `${modelKey}(${row}.model.item)`))
      .replace(favoriteCall, favoriteNavigation(list, favorites[0]));
  }
  return source
    .replace(filter, '...$1.groups.filter(group=>group.items.length>0)/*oc-model-picker*/')
    .replace(rows, '$1().flatMap($2=>$2.items.map($3=>({id:JSON.stringify([$2.category,$4($3)]),item:$3,group:$2})))');
}
