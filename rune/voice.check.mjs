import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// Run directly against the added plugin in the distributable patch.
const patch = readFileSync(new URL('./2.6.3.patch', import.meta.url), 'utf8');
const source = patch.split('+++ b/packages/desktop/plugins/mod-voice/init.js')[1]
  .split('\ndiff --git')[0].split(/\r?\n/).filter(line => line.startsWith('+')).map(line => line.slice(1)).join('\n');
const commands = {}, calls = [], secrets = new Map([['api-key', 'test']]);
let input = [], captures = 0, config = { provider: 'mimo', endpoint: 'https://example.invalid/mimo', model: 'mimo-v2.5-asr' };
const services = {
  Store: { Value: () => ({ Get: () => config, Set: v => { config = v; } }) },
  Dialog: { SelectAsync: async () => input.shift(), PromptAsync: async () => input.shift() },
  System: { Now: () => 123 }, Toast: { Info() {}, Error: assert.fail },
  Secrets: { GetAsync: async k => secrets.get(k), SetAsync: async (k,v) => !!secrets.set(k,v), DeleteAsync: async k => secrets.delete(k) },
  Composer: { Active: () => true, InsertText() {} }, Tabs: { List: () => [{ active:true, server:'test', id:'s' }] },
  Audio: { StartCaptureAsync: async () => { captures++; return { StopAsync: async () => new Uint8Array(80) }; } },
  Http: { FetchAsync: async req => { calls.push(req); return { ok:true, status:200, json:{ text:'ok', choices:[{message:{content:'ok'}}] } }; } },
};
vm.runInNewContext(source, { module:{}, TextEncoder, require: () => ({ defineWindow: f => f({
  GetService: k => services[k], AddCommand: c => { commands[c.id] = c.run; },
}) }), task: { spawn: f => f() } });
async function select(provider, ...answers) {
  input = [provider, ...answers];
  await commands.settings();
  assert.equal(config.provider, provider);
}
await select('hex');
await commands.toggle();
await commands.toggle();
assert.equal(captures, 0);
assert.equal(calls.length, 0);
await select('openai', 'https://example.invalid/audio', 'whisper-1', '', 'second');
await select('hex');
await select('mimo', 'use');
await commands.toggle();
await commands.toggle();
assert.equal(calls[0].headers['api-key'], 'test');
await select('openai', 'use');
await commands.toggle();
await commands.toggle();
assert.equal(calls[1].headers.Authorization, 'Bearer second');
console.log('PASS: legacy migration, Hex isolation and both cloud profiles');
