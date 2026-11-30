import assert from 'node:assert/strict';
import {test} from 'node:test';
import {checkCoreUpdates, compareReleases, parseReleaseVersion} from '../tools/core-updates.mjs';

const repo = 'example/surfcore-test';
const sha = '3a'.repeat(32);
const versions = {dev: '2.0.0-dev.10', 'pre-release': '2.0.0-pre-release.1', main: '2.0.0'};
function fixtures(channel) {
  const version = versions[channel];
  return [{channel, version}, {
    tag_name: `v${version}`, draft: false, prerelease: channel !== 'main',
    assets: [{name: `surfcore-clean-${version}.zip`, state: 'uploaded', size: 2048, digest: `sha256:${sha}`}],
  }];
}
async function check(channel, responses, installed = '1.0.0', repository = repo) {
  const calls = [];
  const fetchPage = async (url, options) => {
    const next = responses[calls.length];
    calls.push({url, options});
    if (next instanceof Error) throw next;
    assert.notEqual(next, undefined);
    return next instanceof Response ? next : Response.json(next);
  };
  return {calls, result: await checkCoreUpdates({installed, channel, repository, fetchPage})};
}

test('compare numeric base and per-channel publication sequence exactly', () => {
  const run = ['0.9.999','1.0.0-dev.1','1.0.0-dev.9','1.0.0-dev.10','1.0.0-dev.9007199254740992','1.0.0-dev.9007199254740993','1.0.0-pre-release.1','1.0.0-pre-release.2','1.0.0-pre-release.9','1.0.0-pre-release.10','1.0.0','1.0.1-dev.1','1.1.0-dev.1','2.0.0-dev.1'];
  for (const [i, a] of run.entries()) for (const [j, b] of run.entries()) assert.equal(compareReleases(a, b), Math.sign(i-j));
});
test('assigned first preview belongs to pre-release and promotes to stable', () => {
  assert.equal(parseReleaseVersion('0.8.10-pre-release.1').channel, 'pre-release');
  assert.equal(compareReleases('0.8.10-pre-release.1', '0.8.9-dev.2'), 1);
  assert.equal(compareReleases('0.8.10-pre-release.1', '0.8.10'), -1);
});
test('reject ambiguous and unsupported versions', () => {
  for (const input of [null, '', 'v1.0.0','1.0','1.00.0','01.0.0','1.0.01','1.0.0-dev','1.0.0-dev.0','1.0.0-pre0','1.0.0-pre01','1.0.0-pre.1','1.0.0-pre','1.0.0-alpha.1','1.0.0-beta.1','1.0.0-rc.1','1.0.0-pre1','1.0.0-pre-release.0','1.0.0-pre-release.01','1.0.0+build.1','1.0.0\n']) assert.equal(parseReleaseVersion(input), null);
  assert.throws(() => compareReleases('1.0', '1.0.0'));
});
for (const [channel, version] of Object.entries(versions)) {
  test(`query only ${channel}, a published release and its ZIP digest`, async () => {
    const {calls, result} = await check(channel, fixtures(channel));
    assert.deepEqual(calls.map(c => c.url), [
      `https://api.github.com/repos/${repo}/contents/.github/surfcore-channels/${channel}.json?ref=${channel}`,
      `https://api.github.com/repos/${repo}/releases/tags/v${version}`,
    ]);
    assert.deepEqual(calls.map(c => c.options.headers.Accept), ['application/vnd.github.raw+json','application/vnd.github+json']);
    assert.deepEqual(result, {ok: true, state: 'available', channel, installed: '1.0.0', version, filename: `surfcore-clean-${version}.zip`, sha256: sha, page: `https://github.com/${repo}/releases/tag/v${version}`});
  });
}
test('distinguish current and installed ahead; selecting a channel does not force a downgrade', async () => {
  for (const [installed, state] of [['2.0.0-dev.10','current'],['2.0.0-pre-release.1','ahead'],['2.0.0','ahead']]) {
    assert.equal((await check('dev', fixtures('dev'), installed)).result.state, state);
  }
});
test('reject missing repository, invalid channel and invalid installed version before any fetch', async () => {
  for (const [channel, installed, repository, code] of [
    ['main','1.0.0',null,'update.repository'], ['main','1.0.0','example/..','update.repository'],
    ['main','1.0.0','https://github.com/a/b','update.repository'], ['prerelease','1.0.0',repo,'update.input'], ['dev','legacy',repo,'update.input'],
  ]) {
    const {calls, result} = await check(channel, [], installed, repository);
    assert.equal(result.error.code, code); assert.equal(calls.length, 0);
  }
});
test('reject a pointer that crosses branches or points at a different stage', async () => {
  for (const pointer of [{channel:'dev',version:'2.0.0-dev.1'}, {channel:'main',version:'2.0.0-pre-release.1'}, {}, null]) {
    const {calls, result} = await check('main', [pointer]);
    assert.equal(result.error.code, 'update.catalogue'); assert.equal(calls.length, 1);
  }
});
test('fail closed on missing, partial, ambiguous, or mislabeled releases', async () => {
  for (const change of [
    r => {r.draft = true}, r => {r.prerelease = true}, r => {r.tag_name = 'latest'}, r => {r.assets = []},
    r => {r.assets[0].name = 'source.zip'}, r => {r.assets[0].size = 0}, r => {r.assets[0].state = 'new'},
    r => {delete r.assets[0].digest}, r => {r.assets[0].digest = sha}, r => {r.assets.push({...r.assets[0]})},
  ]) {
    const docs = fixtures('main'); change(docs[1]);
    assert.equal((await check('main', docs)).result.error.code, 'update.catalogue');
  }
});
test('report missing channel separately from network and parse failures', async () => {
  const missing = () => new Response('', {status:404});
  const [pointer] = fixtures('main');
  for (const [responses, code] of [[[missing()],'update.unpublished'], [[pointer, missing()],'update.unpublished'],
    [[new Error('offline')],'update.source'], [[new Response('<html>')],'update.source'], [[pointer, new Response('',{status:403})],'update.source']]) {
    const {calls, result} = await check('main', responses);
    assert.equal(result.error.code, code); assert.equal(calls.length, responses.length);
  }
});
