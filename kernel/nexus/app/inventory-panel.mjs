import {request} from './transport.mjs';

const stateNames = {running:'运行中','installed-disabled':'已安装，未运行',starting:'正在启动',stopping:'正在停止',fault:'故障'};
const setting = item => item.enabled === true ? '启用' : item.enabled === false ? '禁用' : '状态未知';
function rows(items, describe, empty) {
  if (!Array.isArray(items)) return ['状态未知'];
  return items.length ? items.map(describe) : [empty];
}
export function inventorySections(snapshot) {
  const personal = snapshot?.personal, environment = snapshot?.environment;
  const modules = environment?.modules;
  const groups = personal?.reflex?.modules;
  return [
    ['人格卡', personal?.persona?.state === 'bound' ? [personal.persona.identity, personal.persona.card] : ['状态未知']],
    ['情绪状态', [personal?.affect?.emotion || '暂无可确认的记录']],
    ['情绪需求', [personal?.affect?.need || '暂无可确认的记录']],
    ['最近判断时间', [personal?.affect?.at || '暂无记录']],
    ['内核能力', rows(personal?.abilities?.items, item => `${item.name || item.id} · ${setting(item)}`, '暂无能力')],
    ['反射弧', rows(groups, group => {
      const arcs = group.items ? rows(group.items, item => `${item.id}（${setting(item)}）`, '暂无反射弧') : rows(group.enabled, id => `${id}（启用）`, '无已启用反射弧');
      return `${group.packId} · ${arcs.join('、')}`;
    }, '暂无已安装模块')],
    ['外界模块工具', rows(modules, mod => {
      const tools = rows(mod.tools?.items, item => `${item.title || item.id}（${setting(item)}，${item.level} 级）`, '暂无能力工具');
      return `${mod.packId} · ${stateNames[mod.state] || '状态未知'}\n${tools.join('、')}`;
    }, '暂无已安装模块')],
  ];
}
export function inventoryPanel(host) {
  const refresh = document.createElement('button');
  refresh.textContent = '刷新个人与环境状态';
  const content = document.createElement('div');
  content.setAttribute('aria-live','polite');
  host.append(refresh,content);
  let selected = false, controller, lastSnapshot, rendered;
  function clear() {
    controller?.abort();
    controller = undefined;
    rendered = undefined;
    content.replaceChildren();
    refresh.disabled = false;
  }
  async function load() {
    if (controller || !selected || document.hidden) return;
    const mine = controller = new AbortController();
    refresh.disabled = true;
    if (rendered === undefined) content.textContent = '正在读取…';
    try {
      const value = await request('/inventory',{signal:mine.signal});
      if (mine !== controller) return;
      const sections = inventorySections(value);
      const key = JSON.stringify(sections);
      if (key === rendered) return;
      const fragment = document.createDocumentFragment();
      for (const [label, items] of sections) {
        const heading = document.createElement('h3'); heading.textContent = label;
        const list = document.createElement('ul');
        for (const text of items) { const li = document.createElement('li'); li.textContent = text; list.append(li); }
        if (label === '人格卡' || label === '外界模块工具') {
          const group = document.createElement('h2'); group.textContent = label === '人格卡' ? '个人状态' : '环境状态'; fragment.append(group);
        }
        fragment.append(heading,list);
      }
      content.replaceChildren(fragment);
      rendered = key;
    } catch (error) {
      if (mine !== controller) return;
      rendered = undefined;
      content.textContent = error.message;
    } finally {
      if (mine === controller) { controller = undefined; refresh.disabled = false; }
    }
  }
  refresh.onclick = load;
  document.addEventListener('visibilitychange',() => { if (document.hidden) clear(); });
  window.addEventListener('pagehide',clear);
  // The ring already reads on visibility, manual refresh and its visible-page cadence.
  return (active, snapshot) => {
    if (selected === active && lastSnapshot === snapshot) return;
    selected = active;
    lastSnapshot = snapshot;
    host.hidden = !active;
    if (active) load(); else clear();
  };
}
