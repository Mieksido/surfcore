import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
const entry = process.env.SURFCORE_TEST_INSTALL ? pathToFileURL(path.resolve(process.env.SURFCORE_TEST_INSTALL, 'index.js')) : new URL('../index.js', import.meta.url);
import { writeModelConfig } from '../kernel/voice/model-runtime.js';

async function listen(server) {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${server.address().port}`;
}
const close = server => new Promise(resolve => server.close(resolve));

test('kernel start follows the selected voice even when its saved mode and the open dialog are stale', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'surfcore-selected-voice-'));
  const state = path.join(dir, 'state');
  fs.mkdirSync(state);
  const env = { LOCALAPPDATA: dir, XDG_DATA_HOME: dir, SURFCORE_STATE_DIR: state, SURFCORE_PACKS_DIR: path.join(dir, 'packs') };
  const oldEnv = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
  Object.assign(process.env, env);
  const dummy = http.createServer();
  const localService = http.createServer();
  const host = http.createServer();
  let request;
  try {
    const { mountSurfCore } = await import(entry);
    const routes = new Map();
    mountSurfCore({webServer: { register: route => routes.set(route.path, route) }});
    host.on('request', (req, res) => (routes.get(req.url) ?? routes.get('/surfcore-api/voice')).handler(req, res));
    const base = await listen(host);
    request = async (route, data) => {
      const response = await fetch(`${base}/surfcore-api/${route}`, data && {method: 'POST', headers: {'content-type':'application/json'}, body: JSON.stringify(data)});
      const body = await response.json();
      assert.equal(response.status, 200, JSON.stringify(body.error));
      return body;
    };
    const localEndpoint = await listen(localService);
    const cloudEndpoint = await listen(dummy);
    await close(dummy); // The cloud bridge is initially stopped. Only kernel start launches it.
    fs.writeFileSync(path.join(dir, 'bridge.mjs'), `import http from 'node:http'; http.createServer().listen(${new URL(cloudEndpoint).port}, '127.0.0.1');`);
    const models = {
      local1: {id:'local1', kind:'local', runtime:{endpoint:localEndpoint}},
      cloud1: {id:'cloud1', kind:'cloud', artifactDir:dir, runtime:{endpoint:cloudEndpoint, command:'node', entry:'bridge.mjs'}},
      broken: {id:'broken', kind:'cloud', runtime:{endpoint:cloudEndpoint}},
    };
    const file = path.join(state, 'voice-models.json');
    const cfgFile = path.join(state, 'kernel-start.json');
    const config = mode => ({voice: {enabled:true, mode}});
    const saveModels = active => assert.ok(writeModelConfig({file, config:{active, models}}).ok);
    const savedMode = () => JSON.parse(fs.readFileSync(cfgFile)).voice.mode;
    const start = mode => request('kernel/start', {config:config(mode), orbit:[], startSelectedModels:true});
    const stop = () => request('kernel/stop', {});
    saveModels('cloud1');
    fs.writeFileSync(cfgFile, JSON.stringify(config('local')));
    assert.equal((await request('kernel/status')).config.voice.mode, 'cloud');
    const cloud = await start('local');
    assert.deepEqual([cloud.voice.state,cloud.voice.mode,cloud.voice.modelId,savedMode()], ['running','cloud','cloud1','cloud']);
    await stop();
    await request('voice/models/select', {modelId:'local1'});
    assert.equal((await request('kernel/config', {config:config('cloud')})).config.voice.mode, 'local');
    const local = await start('cloud');
    assert.deepEqual([local.voice.state,local.voice.mode,local.voice.modelId,savedMode()], ['running','local','local1','local']);
    await stop();
    await request('voice/models/select', {modelId:'broken'});
    const broken = await start('local');
    assert.deepEqual([broken.voice.state,broken.voice.error?.code,savedMode()], ['failed','voice-model.service-down','cloud']);
    assert.equal(JSON.parse(fs.readFileSync(file)).active, 'broken');
    const voiceRow = report => report.components.find(c => c.id === 'expression').children.find(c => c.id === 'voice');
    // Follow the two POSTs made by the voice page; loading a different model alone cannot attach it.
    await request('voice/models/load', {modelId:'local1'});
    assert.equal(voiceRow(await request('kernel/status')).state, 'failed');
    await request('voice/models/select', {modelId:'local1'});
    const recovered = await request('kernel/status');
    assert.deepEqual([recovered.voice.modelId, voiceRow(recovered).state, voiceRow(recovered).error, voiceRow(recovered).detail], ['local1','running',null,'local1']);
    await close(localService);
    assert.notEqual(voiceRow(await request('kernel/status')).state, 'running');
    await stop();
    await request('voice/models/select', {modelId:'cloud1'});
    await request('voice/models/load', {modelId:'cloud1'});
    assert.equal(voiceRow(await request('kernel/status')).state, 'stopped');
    await request('voice/models/unload', {modelId:'cloud1'});
    await new Promise(resolve => localService.listen(new URL(localEndpoint).port, '127.0.0.1', resolve));
    saveModels('');
    const legacy = await start('local');
    assert.deepEqual([legacy.voice.state, legacy.voice.modelId], ['running','local1']);
  } finally {
    try { if (request) await request('kernel/stop', {}); }
    finally {
      await Promise.all([host, localService, dummy].filter(server => server.listening).map(close));
      for (const [key,value] of Object.entries(oldEnv)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
      fs.rmSync(dir, {recursive:true, force:true});
    }
  }
});

test('the manually attached engine speaks through the active model and expires on stop', async () => {
  const { createVoiceControl } = await import(new URL('kernel/voice/control.js', entry));
  const calls = [];
  let available = false;
  const models = {
    status: async () => ({ok:true, active:'cloud1', models:[{modelId:'cloud1',kind:'cloud',available}]}),
    selected: () => ({modelId:'cloud1',kind:'cloud'}),
    load: async () => ({ok:false, code:'voice-model.service-down'}),
    synthesize: async ({modelId,text}) => { calls.push([modelId,text]); return {ok:true}; },
    close: async () => ({ok:true}),
  };
  const voice = createVoiceControl({models});
  assert.equal((await voice.start({enabled:true, mode:'cloud'})).ok, false);
  assert.equal(await voice.attachReady('cloud1', () => {}), null);
  available = true;
  const { engine } = await voice.attachReady('cloud1', () => {});
  assert.equal((await engine.speak({text:'test'})).ok, true);
  await voice.close();
  assert.equal((await engine.speak({text:'stale'})).ok, false);
  assert.deepEqual(calls, [['cloud1','test']]);
});
