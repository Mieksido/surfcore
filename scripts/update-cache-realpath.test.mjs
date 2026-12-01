import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { cachePath, removeClaimCache } from '../tools/core-update-ownership.mjs';

test('cachePath resolves linked temp directory to its canonical real path', (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'surfcore-update-tmp-'));
  const realTmp = path.join(base, 'real-tmp');
  const linkTmp = path.join(base, 'link-tmp');
  fs.mkdirSync(realTmp);
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));

  try {
    fs.symlinkSync(realTmp, linkTmp, process.platform === 'win32' ? 'junction' : 'dir');
  } catch (error) {
    t.skip(`无法创建临时目录链接：${error.code || error.message}`);
    return;
  }

  const savedEnv = { TMP: process.env.TMP, TEMP: process.env.TEMP, TMPDIR: process.env.TMPDIR };
  t.after(() => {
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });
  process.env.TMP = linkTmp;
  process.env.TEMP = linkTmp;
  process.env.TMPDIR = linkTmp;

  const id = '00000000-0000-4000-8000-000000000001';
  const dir = cachePath(id);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'probe.txt');
  fs.writeFileSync(file, 'ok', 'utf8');
  fs.writeFileSync(path.join(dir, '.owner'), id, 'utf8');

  assert.equal(
    fs.realpathSync.native(file).toLowerCase(),
    path.resolve(file).toLowerCase(),
  );

  removeClaimCache(id);
  assert.equal(fs.existsSync(dir), false);
});

test('cachePath falls back to raw temp path when temp directory does not exist', (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'surfcore-update-missing-'));
  const missingTmp = path.join(base, 'does-not-exist');
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));

  const savedEnv = { TMP: process.env.TMP, TEMP: process.env.TEMP, TMPDIR: process.env.TMPDIR };
  t.after(() => {
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });
  process.env.TMP = missingTmp;
  process.env.TEMP = missingTmp;
  process.env.TMPDIR = missingTmp;

  const id = '00000000-0000-4000-8000-000000000002';
  assert.equal(cachePath(id), path.join(os.tmpdir(), `surfcore-download-${id}`));
  assert.equal(cachePath(id), path.join(missingTmp, `surfcore-download-${id}`));
});
