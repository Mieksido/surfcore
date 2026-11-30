import { butlerFailure } from './manifest.js';

const defaultName = '开发者默认';
const blank = () => ({ stopped: [], presets: [] });
const validName = value => typeof value === 'string' && value.length > 0 && value.length <= 80 && value.trim() === value && !/[\x00-\x1f]/.test(value);
const uniqueBy = (rows, key) => new Set(rows.map(row => row[key])).size === rows.length;
const validIds = ids => Array.isArray(ids) && ids.every(id => typeof id === 'string' && /^[a-z][a-z0-9._-]{0,95}$/.test(id)) && new Set(ids).size === ids.length;
function validPreset(preset) {
  if (!preset || !validName(preset.name) || preset.name === defaultName || !validIds(preset.stopped)) return false;
  if (!Object.hasOwn(preset, 'capabilityIds')) return true; // Older records only stored the stopped list.
  if (!validIds(preset.capabilityIds)) return false;
  const scope = new Set(preset.capabilityIds);
  return preset.stopped.every(id => scope.has(id));
}
export function validDutyRows(rows) {
  return Array.isArray(rows) && rows.every(row => row && typeof row.packId === 'string' && validIds(row.stopped)
    && Array.isArray(row.presets) && row.presets.every(validPreset)
    && uniqueBy(row.presets, 'name')) && uniqueBy(rows, 'packId');
}

/** Preferences are internal to the butler. Entries come from verified installations and remain editable after a normal module stop. */
export function createButlerDuties({ packs, registry, token, check, changed, preferencesSaved }) {
  let rows = registry?.dutyRows() ?? [];
  let edits = 0;
  const version = () => `${token()}/${edits}`;
  const preferences = packId => rows.find(row => row.packId === packId) ?? blank();
  const stopped = (packId, id) => preferences(packId).stopped.includes(id);
  function scopeVersion({packId, capabilityId}) {
    const pack = packs.get(packId);
    if (!pack?.butler.has(capabilityId) || stopped(packId, capabilityId)) return null;
    return `${pack.installId}/${pack.scopeEdits.get(capabilityId) ?? 0}`;
  }
  function snapshot() {
    const health = check();
    if (!health.ok) return health;
    return { ok:true, version:version(), groups:[...packs].filter(([,pack]) => pack.butler.size).map(([packId, pack]) => {
      const pref = preferences(packId);
      return { packId, presets:[defaultName, ...pref.presets.map(p => p.name)],
        capabilities:[...pack.butler.values()].map(({id,title,description}) => ({id,title,description,
          enabled:pack.disabled ? !pack.disabled.has(id) : null, supervised:!pref.stopped.includes(id)})) };
    }) };
  }
  function command(body) {
    const health = check();
    if (!health.ok) return health;
    if (!body || body.version !== version()) return butlerFailure('duties.conflict','监管清单已变化','请刷新后再操作',true);
    const {packId, action, capabilityId, supervised, name} = body;
    const pack = packs.get(packId);
    const invalid = () => butlerFailure('duties.invalid','监管操作与当前模块清单不匹配','请选择已登记的一级能力或有效预设');
    const keys = action === 'set' ? ['action','version','packId','capabilityId','supervised'] : ['action','version','packId','name'];
    if (!pack?.butler.size || Object.keys(body).some(key => !keys.includes(key))) return invalid();
    const pref = structuredClone(preferences(packId));
    const previous = pref.stopped;
    if (action === 'set' && pack.butler.has(capabilityId) && typeof supervised === 'boolean') {
      pref.stopped = previous.filter(id => id !== capabilityId);
      if (!supervised) pref.stopped.push(capabilityId);
    } else if (action === 'save' && validName(name) && name !== defaultName) {
      pref.presets = pref.presets.filter(p => p.name !== name);
      pref.presets.push({name, capabilityIds:[...pack.butler.keys()], stopped:previous.filter(id => pack.butler.has(id))});
    } else if (action === 'apply' && validName(name)) {
      const preset = name === defaultName ? {stopped:[]} : pref.presets.find(p => p.name === name);
      if (!preset) return invalid();
      const scope = new Set(preset.capabilityIds ?? pack.butler.keys());
      const covered = id => pack.butler.has(id) && scope.has(id);
      pref.stopped = [...previous.filter(id => !covered(id)), ...preset.stopped.filter(covered)];
    } else return invalid();
    const next = [...rows.filter(row => row.packId !== packId),{packId, ...pref}];
    const result = registry?.saveDuties(next);
    if (result && !result.ok) return result;
    rows = next;
    edits++;
    const before = new Set(previous), after = new Set(pref.stopped);
    const modified = [...pack.butler.keys()].filter(id => before.has(id) !== after.has(id));
    for (const id of modified) pack.scopeEdits.set(id, edits);
    if (modified.length) changed();
    else preferencesSaved?.();
    return snapshot();
  }
  function installationPreferences(packId) {
    return rows.map(row => row.packId === packId ? {...row, stopped:[]} : row);
  }
  return { stopped, version, scopeVersion, snapshot, command, installationPreferences, installed:next => {rows=next;} };
}
