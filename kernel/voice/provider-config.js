/**
 * 语音服务商配置（内核 voice）
 * ============================================================================
 * 保存 AppID/AccessKey/Resource ID/复刻 ID/endpoint，并把火山云配置真正写进
 * 模型工件的 config.toml / voices/<voiceId>/voice.json。
 * 公开响应只给掩码；写盘 0600。
 */
import fs from 'node:fs';
import path from 'node:path';
import { normalizeVoiceProvider } from './providers.js';
import { writeVoiceConfig, voiceConfigFailure } from './config-file.js';
import { applyProviderFiles } from './provider-transaction.js';

const DEFAULT_FILE = path.join('state', 'voice-providers.json');

function fileOf(file) { return path.resolve(file || DEFAULT_FILE); }

export function readVoiceProviders(file) {
  try {
    const raw = JSON.parse(fs.readFileSync(fileOf(file), 'utf8').replace(/^\uFEFF/, ''));
    const list = Array.isArray(raw) ? raw : raw?.providers;
    if (!Array.isArray(list) || (!Array.isArray(raw) && raw.version !== undefined && raw.version !== 1)) throw Error('shape');
    const ids = new Set();
    for (const item of list) {
      if (!item || typeof item !== 'object' || Array.isArray(item) || typeof item.id !== 'string' || !item.id.trim() || ids.has(item.id)
        || !normalizeVoiceProvider(item).ok) throw Error('entry');
      ids.add(item.id);
    }
    return list;
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw Object.assign(Error('语音服务商配置无法读取或格式损坏'), voiceConfigFailure('voice-provider'));
  }
}

function writeAll(file, list) {
  writeVoiceConfig(fileOf(file), `${JSON.stringify({ version: 1, providers: list }, null, 2)}\n`);
}

export function publicProvider(p = {}) {
  const n = normalizeVoiceProvider(p);
  return n.ok ? n.value : { id: String(p.id ?? ''), kind: String(p.kind ?? ''), configured: false, error: n.error };
}

export function listVoiceProviders({ file } = {}) {
  return readVoiceProviders(file).map(publicProvider);
}

export function upsertVoiceProvider({ file, provider } = {}) {
  let list; try { list = readVoiceProviders(file); } catch { return voiceConfigFailure('voice-provider'); }
  const existing = list.find((p) => String(p.id) === String(provider?.id ?? '')) ?? null;
  const merged = {
    ...existing,
    ...(provider ?? {}),
    appId: provider?.appId ?? existing?.appId ?? '',
    accessKey: provider?.accessKey ?? provider?.apiKey ?? provider?.key ?? existing?.accessKey ?? '',
    resourceId: provider?.resourceId ?? provider?.resource ?? existing?.resourceId ?? 'seed-icl-2.0',
    speaker: provider?.speaker ?? existing?.speaker ?? '',
    path: provider?.path ?? existing?.path ?? '/tts',
    bodyTemplate: provider?.bodyTemplate ?? existing?.bodyTemplate ?? {},
  };
  const n = normalizeVoiceProvider(merged);
  if (!n.ok) return { ok: false, error: n.error };
  const next = {
    id: n.value.id,
    kind: n.value.kind,
    vendor: n.value.vendor,
    endpoint: n.value.endpoint,
    model: n.value.model,
    voiceId: n.value.voiceId,
    appId: String(merged.appId ?? ''),
    accessKey: String(merged.accessKey ?? ''),
    resourceId: n.value.resourceId,
    speaker: n.value.speaker,
    path: n.value.path,
    bodyTemplate: n.value.bodyTemplate,
  };
  const idx = list.findIndex((p) => String(p.id) === next.id);
  if (idx >= 0) list[idx] = next; else list.push(next);
  try { writeAll(file, list); } catch { return voiceConfigFailure('voice-provider', 'write'); }
  return { ok: true, provider: publicProvider(next), raw: next };
}

export function removeVoiceProvider({ file, id } = {}) {
  let list; try { list = readVoiceProviders(file); } catch { return voiceConfigFailure('voice-provider'); }
  const next = list.filter((p) => String(p.id) !== String(id ?? ''));
  if (next.length === list.length) return { ok: false, error: { code: 'voice-provider.not-found', message: `没有这个 provider：${id}` } };
  try { writeAll(file, next); } catch { return voiceConfigFailure('voice-provider', 'write'); }
  return { ok: true, removed: String(id ?? '') };
}

export function resolveVoiceProvider({ file, id } = {}) {
  return readVoiceProviders(file).find((p) => String(p.id) === String(id ?? '')) ?? null;
}

function tomlString(value) {
  return JSON.stringify(String(value ?? '')).slice(1, -1);
}

function setTomlValue(text, key, value) {
  const line = `${key} = "${tomlString(value)}"`;
  const re = new RegExp(`^(\\s*${key}\\s*=\\s*)"(?:\\\\.|[^"\\\\])*"`, 'm');
  if (re.test(text)) return text.replace(re, () => line);
  return `${text.replace(/\s*$/, '')}\n${line}\n`;
}

/** 把火山云配置真正写进模型工件；不返回任何 secret。 */
export function applyCloudProviderConfig({ artifactDir, provider, voiceId } = {}) {
  if (!artifactDir) return { ok: false, code: 'voice-provider.model-missing', error: '模型目录不存在', hint: '先导入云端模型或重新定位' };
  let root;
  try { root = fs.realpathSync(artifactDir); } catch { return { ok: false, code: 'voice-provider.model-missing', error: '模型目录不存在', hint: '先导入云端模型或重新定位' }; }
  const vid = String(voiceId || provider.voiceId || 'age12-cloud');
  if (!/^[a-z0-9][a-z0-9_.-]{0,79}$/i.test(vid)) return { ok: false, code: 'voice-provider.voice-path', error: '音色编号不是有效目录名', hint: '使用字母、数字、点、下划线或短横线，不要填写目录路径' };
  const configFile = path.join(root, 'config.toml');
  const voiceFile = path.join(root, 'voices', vid, 'voice.json');
  const out = applyProviderFiles(root, vid, ([rawConfig, rawVoice]) => {
    const current = rawVoice ? JSON.parse(rawVoice.toString('utf8').replace(/^\uFEFF/, '')) : {};
    if (!current || typeof current !== 'object' || Array.isArray(current)) throw Error('voice-shape');
    let text = rawConfig?.toString('utf8') ?? (fs.existsSync(path.join(root, 'config.example.toml')) ? fs.readFileSync(path.join(root, 'config.example.toml'), 'utf8') : '');
    text = setTomlValue(text, 'cloud_app_id', provider.appId ?? '');
    text = setTomlValue(text, 'cloud_access_key', provider.accessKey ?? '');
    text = setTomlValue(text, 'cloud_resource', provider.resourceId || 'seed-icl-2.0');
    current.engine ||= 'cloud'; current.speaker = String(provider.speaker ?? '');
    return [text, JSON.stringify(current, null, 2) + '\n'];
  });
  return out.ok ? { ...out, configFile, voiceFile } : out;
}
