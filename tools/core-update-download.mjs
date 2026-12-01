import fs from 'node:fs';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { stageCoreRelease } from './core-release-content.mjs';

function invalid(message) { throw Object.assign(new Error(message), {code:'update.download'}); }

// The asset ID and digest are selected together by this host from its release catalogue.
export async function downloadCoreRelease({candidate,work,onProgress=()=>{},onVerify=()=>{},request=fetch,signal=AbortSignal.timeout(15*60_000)}) {
  const {id,size,sha256,version,repository} = candidate;
  if (!Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(size) || size <= 0 || size > 1024**3 || !/^[a-f0-9]{64}$/.test(sha256)) invalid('发行目录缺少下载信息，请重新检查更新');
  const options = {signal,redirect:'manual',headers:{Accept:'application/octet-stream'}};
  const endpoint = `https://api.github.com/repos/${repository}/releases/assets/${id}`;
  onProgress(0,size);
  let response = await request(endpoint,options);
  if (response.status === 302) {
    const location = response.headers.get('location');
    await response.body?.cancel();
    const url = new URL(location,endpoint);
    if (url.origin !== 'https://release-assets.githubusercontent.com' || url.username || url.password) invalid('下载地址与发行源不符，请重新检查更新');
    response = await request(url,{signal,redirect:'error'});
  }
  if (response.status !== 200 || !response.body) invalid('发行包下载失败，请稍后重试');
  const archive = path.join(work,'release.zip');
  let count = 0;
  const measure = new Transform({transform(chunk,encoding,callback) {
    count += chunk.length;
    if (count > size) return callback(new Error('下载大小超过发行记录'));
    try { onProgress(count,size); } catch (error) { return callback(error); }
    callback(null,chunk);
  }});
  await pipeline(response.body,measure,fs.createWriteStream(archive,{flags:'wx',mode:0o600}),{signal});
  if (count !== size) invalid('发行包下载不完整，请重试');
  onVerify();
  const stage = path.join(work,'stage');
  await stageCoreRelease({archive,destination:stage,version,sha256});
  return stage;
}