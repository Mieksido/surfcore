import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createVoiceModels } from '../kernel/voice/models.js';
import { writeModelConfig } from '../kernel/voice/model-runtime.js';
import { upsertVoiceProvider } from '../kernel/voice/provider-config.js';

// A saved credentials-only provider used to send /tts even when the local
// model manifest explicitly declared a bridge route and a different payload.
test('saved cloud credentials preserve the local bridge contract and explicit provider overrides', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'surfcore-voice-bridge-'));
  t.after(() => fs.rmSync(dir, {recursive:true, force:true}));
  const configFile = path.join(dir, 'models.json');
  const providersFile = path.join(dir, 'providers.json');
  const requests = [];
  async function serve(routes) {
    const server = http.createServer(async (req,res) => {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      requests.push({path:req.url, auth:req.headers.authorization, body:JSON.parse(Buffer.concat(chunks))});
      if (!routes.includes(req.url)) {res.writeHead(404); res.end(); return;}
      res.writeHead(200, {'content-type':'application/octet-stream'});
      res.end(Buffer.from([0, 1, 2, 3]));
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => new Promise(resolve => server.close(resolve)));
    return `http://127.0.0.1:${server.address().port}`;
  }
  const endpoint = await serve(['/v1/speak/file','/custom']);
  const directEndpoint = await serve(['/tts']);
  const template = {text:'{text}', voice:'{voiceId}', format:'wav', sr:24000, cache:true};
  const cloud = {id:'cloud', kind:'cloud', voiceId:'model-voice', runtime:{endpoint, path:'/v1/speak/file', bodyTemplate:template}};
  writeModelConfig({file:configFile, config:{active:'cloud', models:{cloud}}});
  const save = overrides => upsertVoiceProvider({file:providersFile, provider:{id:'cloud', kind:'cloud', endpoint, appId:'fixture', accessKey:'test-only', speaker:'fixture', ...overrides}});
  const saved = save({});
  assert.ok(saved.ok);
  assert.equal(saved.raw.path,'/tts');
  const before = fs.readFileSync(providersFile);
  const api = createVoiceModels({configFile, providersFile});
  const probe = await api.probe('cloud','preview');
  assert.equal(probe.ok,true,probe.error?.message);
  assert.deepEqual(requests.at(-1), {path:'/v1/speak/file',auth:undefined,body:{text:'preview',voice:'model-voice',format:'wav',sr:24000,cache:false}});
  assert.ok((await api.synthesize({modelId:'cloud',text:'read',voiceId:'other'})).ok);
  assert.deepEqual(requests.at(-1),{path:'/v1/speak/file',auth:undefined,body:{text:'read',voice:'other',format:'wav',sr:24000,cache:true}});
  assert.deepEqual(fs.readFileSync(providersFile),before);
  assert.ok(save({path:'/custom',bodyTemplate:{input:'{text}'}}).ok);
  assert.ok((await api.synthesize({modelId:'cloud',text:'custom'})).ok);
  assert.deepEqual(requests.at(-1),{path:'/custom',auth:'Bearer test-only',body:{input:'custom'}});
  assert.ok(save({endpoint:directEndpoint,path:'/tts',bodyTemplate:{}}).ok);
  assert.ok((await api.probe('cloud','direct')).ok);
  assert.deepEqual(requests.at(-1),{path:'/tts',auth:'Bearer test-only',body:{text:'direct',voiceId:'model-voice',cache:false}});
  assert.equal(requests.length,4);
});
