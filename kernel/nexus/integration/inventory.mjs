// Host-local inventory. A configured tool still needs a live caller and its own gate.
const unknown = () => ({state:'unknown'});
function read(port) { try { return port(); } catch { return null; } }
export function readNexusInventory({abilities,packages,capabilities,reflex}, persona) {
  const catalog = read(abilities), installed = read(packages);
  const personal = {persona:typeof persona?.card === 'string' && persona.card.trim() && persona.identity
    ? {state:'bound',identity:persona.identity,card:persona.card} : unknown(),
    abilities:catalog?.ok && Array.isArray(catalog.data?.abilities) ? {state:'known',items:catalog.data.abilities.map(({id,name,enabled}) => ({id,name,enabled}))} : unknown(),
    reflex:unknown()};
  if (!installed?.ok || !Array.isArray(installed.packages)) return {personal,environment:unknown()};
  const packs = [], arcs = [];
  for (const {packId,digest,state} of installed.packages) {
    const tools = read(() => capabilities({packId,digest}));
    packs.push({packId,digest,state:state ?? 'unknown',tools:tools?.ok && Array.isArray(tools.capabilities) ?
      {state:'known',items:tools.capabilities.map(({id,title,enabled,level}) => ({id,title,enabled,level}))} : unknown()});
    const snap = read(() => reflex({packId}));
    const group = snap?.ok && snap.group, selection = group?.configuration?.selection;
    const legacy = snap?.ok && snap.installedSelection;
    arcs.push({packId,...(group?.installedDigest === digest && Array.isArray(selection) ? {state:group.state ?? 'known',items:selection.map(({id,enabled}) => ({id,enabled}))} :
      legacy?.orderKnown && Array.isArray(legacy.enabled) && snap.installedDigest === digest ? {state:legacy.state,enabled:legacy.enabled} : unknown())});
  }
  personal.reflex = {state:'known',modules:arcs};
  return {personal,environment:{state:'known',modules:packs}};
}

// An unavailable module list cannot establish that a previously observed item disappeared.
export function inventoryCovers(snapshot, item) {
  const {personal,environment} = snapshot ?? {};
  if (item.inventoryKind === 'abilities') return personal?.abilities?.state === 'known' && Array.isArray(personal.abilities.items);
  const reflex = item.inventoryKind === 'reflex';
  const list = reflex ? personal?.reflex : environment;
  if (list?.state !== 'known' || !Array.isArray(list.modules)) return false;
  const pack = list.modules.find(module => module.packId === item.packId);
  if (!pack) return true;
  // Legacy snapshots list enabled arcs only. An omitted arc may simply be disabled.
  return reflex ? Array.isArray(pack.items) : pack.tools?.state === 'known' && Array.isArray(pack.tools.items);
}

// The host grants disclosure separately from permission to execute any tool.
export function inventoryContext({inventory, allow, current, identity, scope, role}) {
  if (!['behavior','purpose','practice'].includes(role)) return null;
  const permitted = () => current() && read(() => allow?.({identity,scope,role})) === true;
  if (!permitted()) return null;
  const snapshot = read(inventory);
  if (!snapshot || !permitted()) return null;
  const {personal,environment} = snapshot;
  const modules = environment.modules?.map(({packId,state,tools}) => ({packId,state,tools}));
  return {value:{personal,environment:{state:environment.state,modules}},assertCurrent() {
    if (!permitted()) throw Object.assign(Error('本次会话的清单读取授权已变更'),{code:'nexus.inventory.changed'});
  }};
}
