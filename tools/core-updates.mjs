// The base version describes compatibility. The suffix selects the release channel.
const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-(dev|pre-release)\.([1-9]\d*))?$/u;
const stages = ['dev', 'pre-release', 'main'];

export function parseReleaseVersion(version) {
  if (typeof version !== 'string') return null;
  const match = versionPattern.exec(version);
  if (!match || match[0] !== version) return null;
  const [, major, minor, patch, suffix, sequence] = match;
  const channel = suffix ?? 'main';
  return {channel, parts: [major, minor, patch, stages.indexOf(channel), sequence ?? 0].map(BigInt)};
}

export function compareReleases(left, right) {
  const a = parseReleaseVersion(left);
  const b = parseReleaseVersion(right);
  if (!a || !b) throw new Error('版本号格式与发行规则不符');
  for (let i = 0; i < a.parts.length; i++) {
    if (a.parts[i] !== b.parts[i]) return a.parts[i] > b.parts[i] ? 1 : -1;
  }
  return 0;
}

const failure = (code, message) => ({ok: false, error: {code, message}});

function publishedZip(release, tag, channel, filename) {
  if (release?.tag_name !== tag || release.draft !== false || release.prerelease !== (channel !== 'main')) return null;
  if (!Array.isArray(release.assets)) return null;
  const matches = release.assets.filter(asset => asset?.name === filename);
  if (matches.length !== 1) return null;
  const [zip] = matches;
  if (zip.state !== 'uploaded' || !Number.isSafeInteger(zip.size) || zip.size <= 0) return null;
  if (typeof zip.digest !== 'string' || zip.digest.length !== 71 || !/^sha256:[a-f0-9]{64}$/u.test(zip.digest)) return null;
  return zip;
}

export async function checkCoreUpdates({installed, channel, repository, onAvailable, fetchPage = fetch, signal = AbortSignal.timeout(12000)}) {
  if (!stages.includes(channel) || !parseReleaseVersion(installed)) return failure('update.input', '请核对版本号与发行通道。');
  if (!repository) return failure('update.repository', '新发行仓库尚未配置。');
  if (typeof repository !== 'string' || repository.trim() !== repository || !/^[A-Za-z0-9-]+\/[A-Za-z0-9_.-]+$/u.test(repository) || ['.', '..'].includes(repository.split('/')[1])) {
    return failure('update.repository', '发行仓库配置无效。');
  }
  const api = `https://api.github.com/repos/${repository}`;
  const request = (url, accept) => fetchPage(url, {signal, redirect: 'error', headers: {Accept: accept}});
  try {
    const index = await request(`${api}/contents/.github/surfcore-channels/${channel}.json?ref=${channel}`, 'application/vnd.github.raw+json');
    if (index.status === 404) return failure('update.unpublished', '尚未找到该通道的发行记录，请核对公开仓库和分支。');
    if (!index.ok) throw new Error('index');
    const pointer = await index.json();
    const version = pointer?.version;
    if (pointer?.channel !== channel || parseReleaseVersion(version)?.channel !== channel) return failure('update.catalogue', '分支、通道与发行版本不一致。');
    const tag = `v${version}`;
    const response = await request(`${api}/releases/tags/${tag}`, 'application/vnd.github+json');
    if (response.status === 404) return failure('update.unpublished', '该通道记录的公开发行页尚不可用。');
    if (!response.ok) throw new Error('release');
    const filename = `surfcore-clean-${version}.zip`;
    const zip = publishedZip(await response.json(), tag, channel, filename);
    if (!zip) return failure('update.catalogue', '发行页与通道记录、安装包或校验值不一致。');
    const order = compareReleases(version, installed);
    const state = order > 0 ? 'available' : order < 0 ? 'ahead' : 'current';
    if (order > 0) onAvailable?.({id:zip.id, size:zip.size, sha256:zip.digest.slice(7), version, repository});
    return {ok: true, state, channel, installed, version, filename, sha256: zip.digest.slice(7), page: `https://github.com/${repository}/releases/tag/${tag}`};
  } catch {
    return failure('update.source', '暂时无法读取通道的公开发行记录，请稍后重试。');
  }
}
