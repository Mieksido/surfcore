/** 内核接收能力声明；与运输协议的六轴 capabilities 无关。 */
import { createHash } from 'node:crypto';
import { validButlerPolicy } from './policy.js';
import { validReflexPolicy } from '../reflex/policy.js';

export const butlerFailure = (code, message, hint, retryable = false) => ({ ok: false,
  error: { code: 'butler.' + code, message, hint, retryable } });
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const text = (s, max = 160) => typeof s === 'string' && s.trim() === s && s.length > 0 && s.length <= max;
const id = s => text(s, 96) && /^[a-z][a-z0-9._-]*$/.test(s);
const keys = (value, fields) => record(value) && Object.keys(value).length === fields.length && fields.every(k => Object.hasOwn(value, k));

/** 只接受有限 JSON 数据，不执行 getter、toJSON，不把不同请求折叠为同一个摘要。 */
export function butlerCanonical(value) {
  let nodes = 0;
  function walk(v, depth) {
    if (++nodes > 10000 || depth > 24) throw Error('invalid JSON');
    if (v === null || typeof v === 'boolean' || typeof v === 'string') return JSON.stringify(v);
    if (typeof v === 'number' && Number.isFinite(v) && !Object.is(v, -0)) return JSON.stringify(v);
    if (Array.isArray(v)) {
      if (Object.keys(v).length !== v.length) throw Error('invalid array');
      return '[' + Array.from({ length: v.length }, (_, i) => {
        const d = Object.getOwnPropertyDescriptor(v, String(i));
        if (!d || !Object.hasOwn(d, 'value')) throw Error('invalid array');
        return walk(d.value, depth + 1);
      }).join(',') + ']';
    }
    if (!record(v) || Object.getOwnPropertySymbols(v).length) throw Error('invalid object');
    return '{' + Object.keys(v).sort().map(k => {
      const d = Object.getOwnPropertyDescriptor(v, k);
      if (!Object.hasOwn(d, 'value') || ['__proto__', 'prototype', 'constructor'].includes(k)) throw Error('invalid object');
      return JSON.stringify(k) + ':' + walk(d.value, depth + 1);
    }).join(',') + '}';
  }
  const out = walk(value, 0);
  if (Buffer.byteLength(out) > 128 * 1024) throw Error('too large');
  return out;
}

export function butlerDigest(value) { return createHash('sha256').update(butlerCanonical(value)).digest('hex'); }

export function inspectButlerManifest(input, installedIdentity) {
  const bad = () => butlerFailure('manifest.invalid', '能力清单格式、身份或闸门等级不符合当前约定',
    '提供当前能力清单、分级、唯一入口和理由；新清单使用surfcore.capabilities/2，一级另含完整policy');
  try {
    const m = JSON.parse(butlerCanonical(input));
    const reflex = m.schema === 'surfcore.capabilities/3';
    if (!keys(m, ['schema', 'gateScheme', 'identity', 'capabilities']) || !['surfcore.capabilities/1','surfcore.capabilities/2','surfcore.capabilities/3'].includes(m.schema)
      || m.gateScheme !== (reflex ? 'butler1-kernel2-reflex2.5-module3' : 'butler1-kernel2-module3')) return bad();
    if (!keys(m.identity, ['publisher', 'name', 'version']) || !text(m.identity.publisher, 96)
      || !id(m.identity.name) || !text(m.identity.version, 64)) return bad();
    if (!installedIdentity || ['publisher', 'name', 'version'].some(k => installedIdentity[k] !== m.identity[k])) return bad();
    if (!Array.isArray(m.capabilities) || !m.capabilities.length || m.capabilities.length > 512) return bad();
    const seen = new Set(), entries = new Set(), counts = { 1: 0, 2: 0, 3: 0 };
    if (reflex) counts['2.5'] = 0;
    for (const c of m.capabilities) {
      if (!keys(c, ['id', 'title', 'description', 'gate', 'entries']) || !id(c.id) || seen.has(c.id)
        || !text(c.title) || !text(c.description, 2000) || !keys(c.gate, reflex && c.gate?.level === 2.5 ? ['level','reason','reflex']
          : m.schema!=='surfcore.capabilities/1'&&c.gate?.level===1?['level','reason','policy']:['level', 'reason'])
        || !(reflex ? [1, 2, 2.5, 3] : [1, 2, 3]).includes(c.gate.level) || !text(c.gate.reason, 1000)
        || !Array.isArray(c.entries) || !c.entries.length || c.entries.length > 64) return bad();
      if(m.schema!=='surfcore.capabilities/1'&&c.gate.level===1&&!validButlerPolicy(c.gate.policy))return bad();
      if(c.gate.level===2.5&&!validReflexPolicy(c.gate.reflex))return bad();
      seen.add(c.id); counts[c.gate.level]++;
      for (const entry of c.entries) { if (!id(entry) || entries.has(entry)) return bad(); entries.add(entry); }
    }
    return { ok: true, manifest: m, digest: butlerDigest(m), counts,
      routes: { butler: m.capabilities.filter(c => c.gate.level === 1).map(c => c.id),
        kernel: m.capabilities.filter(c => c.gate.level === 2).map(c => c.id),
        module: m.capabilities.filter(c => c.gate.level === 3).map(c => c.id),
        ...(reflex ? { reflex: m.capabilities.filter(c => c.gate.level === 2.5).map(c => c.id) } : {}) } };
  } catch { return bad(); }
}
