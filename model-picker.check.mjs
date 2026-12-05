import assert from 'node:assert/strict';
import vm from 'node:vm';
import { isModelPickerChunk, patchModelPicker, patchSplitModelPicker } from './model-picker-patch.mjs';

const fixture = 'const label="dialog.model.recent";function $(e){return e.provider+":"+e.id}function group(e){let t=new Set(e.favorites.map($)),n=e.recent.filter(e=>!t.has($(e))),r=new Set([...t,...n.map($)]);return[...e.favorites.length>0?[{category:`favorite`,title:e.titles.favorite,items:e.favorites}]:[],...n.length>0?[{category:`recent`,title:e.titles.recent,items:n}]:[],...e.groups.flatMap(e=>{let t=e.items.filter(e=>!r.has($(e)));return t.length>0?[{...e,items:t}]:[]})]}function rows(C){return C().flatMap(e=>e.items.map(t=>({id:$(t),item:t,group:e})))}';
const patched = patchModelPicker(fixture);
assert.equal(isModelPickerChunk(fixture), true);
assert.equal(isModelPickerChunk(patched), true);
assert.equal(isModelPickerChunk('export default {"dialog.model.recent":"最近使用"}'), false, 'Translation chunks are not model picker code');
assert.equal(patchModelPicker(patched), patched);
const api = vm.runInNewContext(patched + ';({group,rows})');
const a = { provider: 'one', id: 'a' }, b = { provider: 'one', id: 'b' }, c = { provider: 'two', id: 'a' };
for (const favorites of [[], [a]]) {
  for (const recent of [[], [a, b, c]]) {
    const groups = [{ category: 'one', items: [a, b] }, { category: 'two', items: [c] }, { category: 'empty', items: [] }];
    const output = api.group({ groups, favorites, recent, titles: { favorite: 'Favorites', recent: 'Recent' } });
    assert.equal(output.find(g => g.category === 'one'), groups[0]);
    assert.equal(output.find(g => g.category === 'two'), groups[1]);
    assert.ok(!output.some(g => g.category === 'empty'));
    const rows = api.rows(() => output);
    assert.equal(new Set(rows.map(row => row.id)).size, rows.length);
    for (const row of rows) assert.ok([a, b, c].includes(row.item));
    assert.equal(output.find(g => g.category === 'recent')?.items.length ?? 0, recent.length - (favorites.length && recent.length ? 1 : 0));
  }
}
assert.throws(() => patchModelPicker('unknown'), /未写入补丁/);
assert.throws(() => patchModelPicker(fixture + fixture), /未写入补丁/);
const memoFixture = fixture.slice(0, fixture.indexOf('function rows')) +
  'function picker(C,b,s,widget,dispatch){let list=b(e=>{let t=new Map(e.map(e=>[e.id,e]));return C().flatMap(e=>e.items.map(n=>{let r=t.get($(n));return r?.item===n&&r.section===e.category&&r.title===e.title?r:{id:$(n),item:n,section:e.category,title:e.title}}))},[]),favorite=e=>{widget?.setActive($(e)),dispatch({type:`keyboard`,id:$(e),repeat:!1})},selected=e=>{let i=()=>s(e.model.id),a=()=>e.attrs[`data-active`];return i()};return{list,favorite,selected}}';
const pick = vm.runInNewContext(patchModelPicker(memoFixture) + ';picker');
let active, dispatched;
const picker = pick(() => [{ category: 'recent', items: [a] }, { category: 'one', items: [a, b] }],
  (reduce, previous) => () => previous = reduce(previous), key => key === 'one:a',
  { active: () => ({ id: active }), setActive: id => { active = id; } }, event => { dispatched = event; });
const memoItems = picker.list();
assert.equal(new Set(memoItems.map(row => row.id)).size, 3);
assert.equal(picker.list()[1], memoItems[1], 'Keep native row memoization');
assert.ok(picker.selected({ model: memoItems[1], attrs: {} }), 'Selection compares the underlying model key');
active = memoItems[1].id;
picker.favorite(a);
assert.equal(active, memoItems[1].id, 'Keep keyboard focus on the same duplicate row');
assert.equal(dispatched.id, active);

// 2.4.4 splits section construction and row rendering across two chunks.
const helper = `
const key=e=>e.provider+":"+e.id;
function split(groups){return {groups:groups.map(g=>({...g,items:g.items.filter(e=>!e.free)})),free:groups.flatMap(g=>g.items.filter(e=>e.free))}}
function sections(e){let a=e.searching?void 0:new Set(e.groups.flatMap(g=>g.items.map(key))),f=e.favorites.filter(e=>a?.has(key(e))),n=new Set(f.map(key)),r=e.recent.filter(e=>a?.has(key(e))&&!n.has(key(e))),l=new Set([...n,...r.map(key)]),s=split(e.groups.map(g=>({...g,items:g.items.filter(e=>!l.has(key(e)))}))),m=new Set;return [...f.length?[{key:"favorite",list:"favorite",items:f}]:[],...r.length?[{key:"recent",list:"recent",items:r}]:[],...s.groups.map(g=>({key:g.category,items:g.items})),{key:"free",list:"free",items:s.free}]}
export{sections as p};`;
const dialog = `import{p as build}from"./sections.js";
const title="dialog.model.group.free",recent="dialog.model.recent";
function key(e){return e.provider+":"+e.id}
function dialog(input,memo,match,widget,dispatch){let groups=memo(()=>build({groups:input.groups,favorites:input.favorites,recent:input.recent,searching:input.searching})),rows=memo(e=>{let t=new Map(e.map(e=>[e.id,e]));return groups().flatMap(e=>e.items.map(n=>{let r=t.get(key(n));return r?.item===n&&r.section===e.key&&r.list===e.list&&r.workspace===e.workspace?r:{id:key(n),item:n,section:e.key,list:e.list,workspace:e.workspace}}))},[]),favorite=e=>{widget?.setActive(key(e)),dispatch({type:\`keyboard\`,id:key(e),repeat:!1})},selected=e=>{let i=()=>match(e.model.id),a=()=>e.attrs[\`data-active\`];return i()};return{rows,favorite,selected}}`;
const free = { provider: 'one', id: 'free', free: true }, hidden = { provider: 'one', id: 'hidden' };
const flatDialog = dialog.replace('&&r.workspace===e.workspace', '').replace(',workspace:e.workspace', '');
const flatHelper = helper.replace(',m=new Set;return [', ';return[');
for (const [source, sections, workspace] of [[dialog, helper, true], [flatDialog, flatHelper, false]]) {
  assert.ok(isModelPickerChunk(source));
  assert.throws(() => patchSplitModelPicker(source, () => undefined), /未写入补丁/);
  const splitPicker = patchSplitModelPicker(source, file => file === 'sections.js' ? sections : undefined);
  const build = vm.runInNewContext(splitPicker.helper.replace('export{sections as p};', 'sections'));
  const makeDialog = vm.runInNewContext(splitPicker.dialog.replace(/^import[^\n]+/, '') + ';dialog', { build });
  const input = { groups: [{ category: 'one', items: [a, b, free] }], favorites: [a, hidden], recent: [a, free, hidden] };
  const splitDialog = makeDialog(input, (reduce, previous = undefined) => () => previous = reduce(previous),
    key => key === 'one:a', { active: () => ({ id: active }), setActive: id => { active = id; } }, event => { dispatched = event; });
  const splitItems = splitDialog.rows();
  assert.equal(splitItems.map(row => `${row.section}:${row.item.id}`).join(','), 'favorite:a,recent:free,one:a,one:b,free:free');
  assert.equal(new Set(splitItems.map(row => row.id)).size, splitItems.length);
  assert.equal(Object.hasOwn(splitItems[2], 'workspace'), workspace, 'Keep the native row shape');
  assert.equal(splitDialog.rows()[2], splitItems[2]);
  assert.ok(splitDialog.selected({ model: splitItems[2], attrs: {} }));
  active = splitItems[0].id;
  input.favorites = [hidden];
  splitDialog.favorite(a);
  assert.equal(dispatched.id, splitDialog.rows().find(row => row.section === 'recent' && row.item === a).id);
  input.searching = true;
  assert.equal(splitDialog.rows().map(row => row.section).join(','), 'one,one,free');
}
console.log('Model picker checks passed');
