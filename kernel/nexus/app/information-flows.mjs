const panel = document.getElementById('information-flows');
const controls = panel.querySelector('#flow-controls');
const status = panel.querySelector('output');
const list = panel.querySelector('#flow-list');
function element(tag, text) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  return node;
}
const refresh = element('button','刷新目录');
const file = element('input');
file.type = 'file'; file.accept = '.json,application/json'; file.hidden = true;
const upload = element('button','导入信息流');
controls.append(refresh, upload, file);
const endpoint = '/surfcore-api/information-flows';
let active, writing = false;

function draw(flow, labels) {
  const detail = element('details'), summary = element('summary',flow.name);
  const figure = element('figure'), caption = element('figcaption','框架图');
  const graph = element('div'); graph.className = 'flow-diagram';
  const notes = {
    'gate-request':'小适配器提交本次一级或二级操作',
    'level-two-request':'对应小适配器经大适配器提交一项具体操作',
    'action-context':'读取本次对象、内容及事件上下文，可参考有关记忆和已有目的',
    'persona-decision':'结合人格卡，由行为环会话所选模型回答是否愿意做本次操作',
    'consent-allow':'鲸鱼娘为本次请求签名', 'consent-deny':'拒绝执行', 'consent-unknown':'无法确认，停止执行',
    'request-receipt':'二级用鲸鱼娘签名；一级另需管家独立签名。小适配器核验、消费许可后回报执行结果',
    recognition:'文本精简，图像、视频、音频转文字，保留原样本引用',
    analysis:'召回相关记忆，分别对照世界观、价值观和理想',
    'confirmed-memory':'收到本条写入记忆确认后，按来源与场合收录原始信息',
    'worldview-training':'有新增价值时更新世界观条目',
    'value-training':'有新增价值时更新价值观条目',
    'ideal-training':'有新增价值时更新理想条目',
    behavior:'结合分析、既有记忆与人格卡推理。有目的时标记私密性并存入目的记忆',
  };
  function box(id) {
    const node = element('div'); node.className = 'flow-node'; node.dataset.node = id;
    node.append(element('strong', labels[id]),element('span',notes[id]));
    return node;
  }
  const middle = flow.edges.find(([from]) => from === flow.entry)[1];
  graph.append(box(flow.entry),element('div','↓'),box(middle));
  const gate = ['gate-request','level-two-request'].includes(flow.entry);
  const fork = gate ? flow.edges.find(([from]) => from === middle)[1] : middle;
  if (gate) graph.append(element('div','↓'),box(fork));
  const outputs = element('ul'); outputs.setAttribute('aria-label',gate ? '三种判定结果' : '分析的独立出口');
  for (const [from,to] of flow.edges) if (from === fork) {
    const branch = element('li'); branch.append(box(to)); outputs.append(branch);
  }
  graph.append(outputs);
  if (gate) {
    const receipt = flow.edges.find(([from]) => from === 'consent-allow')[1];
    graph.append(element('div','三种结果均回传 ↓'),box(receipt));
  }
  figure.append(caption,graph);
  const download = element('button','导出 JSON 范本');
  download.onclick = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(flow,null,2)+'\n'],{type:'application/json'}));
    const link = element('a'); link.download = flow.id+'.flow.json'; link.href = url; link.click();
    setTimeout(() => URL.revokeObjectURL(url),1000);
  };
  detail.append(summary,figure,element('p',(gate ? '二级请求自动选用 · ' : '模块选用标识 · ')+flow.id),download);
  return detail;
}
async function request(path, options, controller) {
  const res = await fetch(path,{...options,cache:'no-store',redirect:'error',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(10000)])});
  const body = await res.json();
  if (!res.ok || body.ok !== true) throw Error([body.error?.code,body.error?.message,body.error?.hint].filter(Boolean).join(' ') || `HTTP ${res.status}`);
  return body;
}
async function update(note = '') {
  if (writing || document.hidden) return;
  active?.abort(); const controller = active = new AbortController();
  status.textContent = note+'正在读取目录…';
  try {
    const data = await request(endpoint,{},controller);
    if (!controller.signal.aborted) {
      list.replaceChildren(...data.items.map(flow => draw(flow,data.labels)));
      status.textContent = note+(data.items.length ? `已保存 ${data.items.length} 条信息流` : '尚无信息流');
    }
  } catch (e) { if (!controller.signal.aborted) status.textContent = note+'目录暂时无法核实。'+e.message+' 请刷新目录。'; }
}
refresh.onclick = () => update();
upload.onclick = () => file.click();
file.onchange = async () => {
  const selected = file.files[0]; file.value = '';
  if (!selected || writing) return;
  active?.abort(); const controller = active = new AbortController();
  writing = upload.disabled = refresh.disabled = true;
  let confirmed = '', submitted = false;
  try {
    if (selected.size > 16384) throw Error('文件超过 16 KiB。');
    const content = JSON.parse((await selected.text()).replace(/^\uFEFF/,''));
    controller.signal.throwIfAborted(); status.textContent = '正在导入…'; submitted = true;
    const result = await request(endpoint+'/import',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(content)},controller);
    confirmed = (result.reused ? '目录已包含 ' : '已保存 ')+result.id+'。';
  } catch (e) {
    if (!controller.signal.aborted) status.textContent = (submitted && (e.name==='TimeoutError' || e.name==='TypeError') ? '保存结果未知，请刷新目录。' : '导入未确认。')+e.message;
  } finally { writing = upload.disabled = refresh.disabled = false; }
  if (confirmed) await update(confirmed);
};
document.addEventListener('visibilitychange',() => { if (document.hidden) active?.abort(); else void update(); });
window.addEventListener('pagehide',() => active?.abort());
void update();
