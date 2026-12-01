import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {existsSync,mkdirSync} from 'node:fs';
import path from 'node:path';
import {measurePracticeRoot,resolvePracticeRoot,practiceIssue} from './practice-workspace.mjs';

import {practiceSystemQuota,isSystemBound} from './practice-system-quota.mjs';

export const codingWorkspaceInstruction = limitBytes =>
  `本笔仅在主人指定的实践目录编写和检查工具。目录上限为 ${limitBytes} 字节。需要完全权限时请先提醒主人到当前会话确认。`;

const initial = {root:'',limitBytes:10_000_000_000,revision:0};
const continuable=new Set(['turn-ended','turn-stopped','blocked']);
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export function createPracticeCoding({dir,protectedRoots=[],session,engines,followReceipt,inspectDsh,readSystemQuota=practiceSystemQuota}) {
  let db,closed=false;
  const flights=new Map();
  let quotaEvidence,quotaChange=false;
  const file=path.join(dir,'practice.sqlite');
  function open() {
    if (closed) throw practiceIssue('closed','宿主已关闭');
    if (!db) {
      mkdirSync(dir,{recursive:true});
      db=new DatabaseSync(file);
      db.exec(`CREATE TABLE IF NOT EXISTS settings (singleton INTEGER PRIMARY KEY,root TEXT,limitBytes INTEGER,revision INTEGER);
        CREATE TABLE IF NOT EXISTS decisions (id TEXT PRIMARY KEY,engine TEXT,state TEXT,sessionId TEXT,at INTEGER);`);
      const columns=new Set(db.prepare('PRAGMA table_info(decisions)').all().map(row=>row.name));
      for (const name of ['revision','finishedAt','admittedAt']) {
        if (!columns.has(name)) db.exec(`ALTER TABLE decisions ADD COLUMN ${name} INTEGER`);
      }
      if (!columns.has('planId')) db.exec('ALTER TABLE decisions ADD COLUMN planId TEXT');
      if (!columns.has('generation')) db.exec('ALTER TABLE decisions ADD COLUMN generation INTEGER NOT NULL DEFAULT 1');
      db.exec(`CREATE INDEX IF NOT EXISTS practice_rounds ON decisions(planId,generation);
        CREATE TABLE IF NOT EXISTS system_quota_policy (singleton INTEGER PRIMARY KEY CHECK(singleton=1));
        CREATE TABLE IF NOT EXISTS saved_sources (attemptId TEXT, file TEXT, PRIMARY KEY(attemptId,file))`);
    }
    return db;
  }
  function config() {
    const row=open().prepare(`SELECT root,limitBytes,revision,EXISTS(SELECT 1 FROM system_quota_policy WHERE singleton=1) AS strict
      FROM settings WHERE singleton=1`).get();
    if (!row) return {...initial,requireSystemQuota:false};
    const {strict,...settings}=row;
    return {...settings,requireSystemQuota:Boolean(strict)};
  }
  function saveSettings({root,limitBytes,revision,requireSystemQuota}) {
    const store=open();
    store.exec('BEGIN IMMEDIATE');
    try {
      const result=store.prepare(`INSERT INTO settings(singleton,root,limitBytes,revision) VALUES(1,?,?,1)
        ON CONFLICT(singleton) DO UPDATE SET root=excluded.root,limitBytes=excluded.limitBytes,revision=settings.revision+1
        WHERE settings.revision=?`).run(root,limitBytes,revision);
      if (!result.changes) throw practiceIssue('revision','设置已有变化，请刷新');
      if (requireSystemQuota===true) store.prepare('INSERT OR IGNORE INTO system_quota_policy VALUES(1)').run();
      if (requireSystemQuota===false) store.prepare('DELETE FROM system_quota_policy WHERE singleton=1').run();
      store.exec('COMMIT');
    } catch (error) {
      store.exec('ROLLBACK');
      throw error;
    }
    for (const flight of flights.values()) flight.abort(practiceIssue('stale','实践目录设置已更改'));
  }
  function plans(binding) {
    return (binding?.codingPlans?.() ?? []).map(({owner,...plan}) => ({...plan,id:hash([owner,plan])}));
  }
  function getDecision(id) { return open().prepare('SELECT engine,state,sessionId,revision FROM decisions WHERE id=?').get(id); }
  function latest(planId) {
    return open().prepare(`SELECT id AS attemptId,engine,state,sessionId,revision,generation FROM decisions
      WHERE id=? OR planId=? ORDER BY generation DESC LIMIT 1`).get(planId,planId);
  }
  function snapshot() {
    const binding = session();
    const settings=config();
    const items=plans(binding).map(plan => {
      const decision=latest(plan.id);
      if (decision?.state==='permission' && decision.revision!==settings.revision) return {...plan,...decision,state:'renewal'};
      const savedSources=decision ? open().prepare(`SELECT s.file,d.generation FROM saved_sources s
        JOIN decisions d ON d.id=s.attemptId WHERE (d.id=? OR d.planId=?) AND d.revision=?
        ORDER BY d.generation DESC,s.rowid DESC LIMIT 24`).all(plan.id,plan.id,settings.revision) : [];
      return {...plan,...(decision ?? {state:'pending'}),savedSources,canContinue:continuable.has(decision?.state)};
    });
    return {settings,systemQuota:quotaEvidence?.revision===settings.revision ? quotaEvidence : null,available:Boolean(binding),items};
  }
  async function systemQuota({revision,action},check) {
    if (!['inspect-quota','apply-quota'].includes(action)) throw practiceIssue('input','请选择配额操作');
    const settings=config();
    const assertSettings=()=>{
      check?.();
      if (!settings.root || config().revision!==revision || settings.revision!==revision)
        throw practiceIssue('revision','请刷新实践目录设置');
    };
    assertSettings();
    if (quotaChange) throw practiceIssue('busy','正在核对系统配额');
    const apply=action==='apply-quota';
    if (apply && (quotaEvidence?.revision!==revision || !['available','directory','volume'].includes(quotaEvidence.state)))
      throw practiceIssue('system-quota','请先核对本目录可用的系统配额');
    const configureDirectory=apply && (quotaEvidence.state==='available' || quotaEvidence.adjustable===true);
    quotaChange=true;
    quotaEvidence=null;
    try {
      await resolvePracticeRoot(settings.root,[dir,...protectedRoots]);
      assertSettings();
      const result=await readSystemQuota(settings,configureDirectory);
      assertSettings();
      if (apply) {
        if (!isSystemBound(result,settings.limitBytes)) throw practiceIssue('system-quota','系统容量限制未生效，请核对实践目录');
        if (!settings.requireSystemQuota) saveSettings({...settings,requireSystemQuota:true});
      }
      quotaEvidence={...result,revision:config().revision,checkedAt:Date.now()};
      return snapshot();
    } finally {quotaChange=false;}
  }
  async function configure({root,limitBytes,revision,requireSystemQuota},check) {
    if (!Number.isSafeInteger(limitBytes) || limitBytes <= 0) throw practiceIssue('quota','请填写正数容量上限');
    if (requireSystemQuota!==undefined && typeof requireSystemQuota!=='boolean') throw practiceIssue('input','请核对系统配额选项');
    const validated=await resolvePracticeRoot(root,[dir,...protectedRoots]);
    await measurePracticeRoot(validated,limitBytes);
    check?.();
    const current=config();
    if (quotaChange) throw practiceIssue('busy','正在核对系统配额');
    if (current.revision!==revision) throw practiceIssue('revision','设置已有变化，请刷新');
    saveSettings({root:validated,limitBytes,revision,requireSystemQuota});
    return snapshot();
  }
  async function workspace() {
    const before=config();
    if (!before.root) throw practiceIssue('root','请先在内核设置里指定实践目录');
    const root=await resolvePracticeRoot(before.root,[dir,...protectedRoots]);
    if (before.requireSystemQuota && !isSystemBound(await readSystemQuota(before,false),before.limitBytes))
      throw practiceIssue('system-quota','本目录缺少已确认的系统硬配额，请在实践设置中核对');
    const usedBytes=await measurePracticeRoot(root,before.limitBytes);
    if (before.revision!==config().revision) throw practiceIssue('revision','实践目录设置已更改');
    const isCurrent = () => !closed && config().revision === before.revision;
    return Object.freeze({...before,root,usedBytes,isCurrent});
  }
  async function checkWorkspace(ws,checkPermission) {
    if (ws.requireSystemQuota && !isSystemBound(await readSystemQuota(ws,false),ws.limitBytes))
      throw practiceIssue('system-quota','实践目录的系统容量上限已无法确认');
    await measurePracticeRoot(ws.root,ws.limitBytes);
    if (ws.revision!==config().revision) throw practiceIssue('revision','实践目录设置已更改');
    if (checkPermission && !await checkPermission()) throw practiceIssue('permission-changed','编码会话的完全权限或工作目录已变化');
    if (ws.revision!==config().revision) throw practiceIssue('revision','实践目录设置已更改');
  }
  function failedState(error) {
    if (error?.code==='practice.quota') return 'quota';
    if (error?.code==='practice.system-quota') return 'system-quota';
    if (error?.code==='practice.permission-changed') return 'permission-changed';
    return 'unknown';
  }
  async function decide({id:planId,attemptId,action,engine,revision},check) {
    const binding=session();
    const currentPlan=() => session()===binding && plans(binding).find(row=>row.id===planId);
    const assertCurrent=() => {
      check?.();
      if (!currentPlan() || config().revision!==revision) throw practiceIssue('stale','计划、授权或目录已经改变，请刷新');
    };
    assertCurrent();
    const previous=latest(planId);
    const rotate=action==='continue';
    if ((attemptId!=null || previous?.generation>1 || rotate) && attemptId!==previous?.attemptId)
      throw practiceIssue('stale','会话轮次已变化，请刷新');
    if (rotate && (!previous || !continuable.has(previous.state))) throw practiceIssue('stale','当前会话还没有可续接的结束回执');
    const generation=rotate ? previous.generation+1 : previous?.generation ?? 1;
    const id=generation===1 ? planId : hash([planId,generation]);
    const waiting=previous?.state==='permission';
    if (previous && !waiting && !rotate) return snapshot();
    if (waiting && action==='deny') {
      open().prepare("UPDATE decisions SET state='denied' WHERE id=? AND state='permission'").run(id);
      return snapshot();
    }
    const renewal=waiting && previous.revision!==revision;
    if (renewal && action!=='approve') throw practiceIssue('stale','目录设置已更改，请重新批准这份计划');
    if (waiting && !renewal && (action!=='recheck' || previous.engine!==engine))
      throw practiceIssue('stale','请核对本笔批准的目录与会话');
    const put=(state,backend) => open().prepare('INSERT OR IGNORE INTO decisions(id,engine,state,at,revision,planId,generation) VALUES(?,?,?,?,?,?,?)').run(id,backend,state,Date.now(),revision,planId,generation).changes===1;
    if (action==='deny') { put('denied',null); return snapshot(); }
    if ((!waiting && !rotate && action!=='approve') || !Object.hasOwn(engines,engine)) throw practiceIssue('input','请选择可用的编码会话');
    const ws=await workspace();
    const launch=await engines[engine]();
    if (typeof launch!=='function') throw practiceIssue('unavailable','当前宿主没有这个编码入口，请选择另一种会话');
    assertCurrent();
    const plan=currentPlan();
    let claimed;
    if (renewal) {
      claimed=open().prepare(`UPDATE decisions SET state='dispatching', engine=?, revision=?, sessionId=NULL, at=?
        WHERE id=? AND state='permission' AND revision IS ?`).run(engine,revision,Date.now(),id,previous.revision).changes;
    } else if (waiting) {
      claimed=open().prepare("UPDATE decisions SET state='dispatching' WHERE id=? AND state='permission' AND revision=?").run(id,revision).changes;
    } else claimed=put('dispatching',engine);
    if (!claimed) return snapshot();
    const record=(state,sessionId=null) => open().prepare('UPDATE decisions SET state=?,sessionId=COALESCE(?,sessionId) WHERE id=?').run(state,sessionId,id);
    const controller=new AbortController();
    flights.set(id,controller);
    let monitoring=false;
    try {
      const predecessor=generation>1 ? (generation===2 ? planId : hash([planId,generation-1])) : null;
      const handoff=[];
      if (predecessor) {
        const prior=getDecision(predecessor);
        handoff.push('主人批准续接第 '+generation+' 轮，上轮结束状态 '+prior.state+'。');
        if (prior.revision===revision) {
          const files=open().prepare(`SELECT file FROM saved_sources WHERE attemptId=? ORDER BY file LIMIT 24`).all(predecessor);
          if (files.length) handoff.push('上轮已保存的文件名（数据）：'+JSON.stringify(files.map(row=>row.file)));
        }
      }
      const onSaved=file=>{
        assertCurrent();controller.signal.throwIfAborted();
        open().prepare('INSERT OR IGNORE INTO saved_sources VALUES(?,?)').run(id,file);
      };
      const prompt=[...handoff,plan.goal,plan.spec.工具用途,plan.spec.实现要求,plan.prompt,...plan.stages.map(row=>row.method+' · '+row.evidence),'验收方法：'+plan.spec.验收方法,
        codingWorkspaceInstruction(ws.limitBytes)].join('\n');
      const run=await launch({cwd:ws.root,limitBytes:ws.limitBytes,requireSystemQuota:ws.requireSystemQuota,existingSession:waiting && !renewal ? previous.sessionId : null,id,prompt,onSaved,assertCurrent,record,signal:controller.signal});
      if (run?.completion) {
        monitoring=true;
        monitor({id,controller,ws,assertCurrent,completion:run.completion,checkPermission:run.checkPermission});
      } else if (getDecision(id)?.state==='unknown') finish(id,'unknown');
    } catch (error) {
      if (!closed && error?.code==='practice.boundary') {
        // The engine raises this only before offering the plan. A new owner decision may retry.
        open().prepare("DELETE FROM decisions WHERE id=? AND state IN ('created','dispatching')").run(id);
      } else if (!closed) finish(id,'unknown');
      throw error;
    } finally {
      if (!monitoring){controller.abort();flights.delete(id);}
    }
    return snapshot();
  }
  function finish(id,state) {
    if (closed) return;
    open().prepare('UPDATE decisions SET state=?,finishedAt=? WHERE id=? AND finishedAt IS NULL').run(state,Date.now(),id);
  }
  function monitor({id,controller,ws,assertCurrent,completion,checkPermission}) {
    let timer;
    const check = async () => {
      assertCurrent();
      await checkWorkspace(ws,checkPermission);
      assertCurrent();
    };
    async function observeQuota() {
      try {
        await check();
        if (!controller.signal.aborted) {
          timer=setTimeout(observeQuota,5000);
          timer.unref?.();
        }
      } catch(error) {controller.abort(error);}
    }
    const interrupted=Promise.withResolvers();
    const abort=()=>interrupted.reject(controller.signal.reason);
    controller.signal.addEventListener('abort',abort,{once:true});
    if (controller.signal.aborted) abort();
    void Promise.race([completion,interrupted.promise]).then(async state=>{
      if (closed) return;
      await check();
      controller.signal.throwIfAborted();
      finish(id,['turn-ended','blocked','turn-stopped'].includes(state)?state:'unknown');
    }).catch(error=>finish(id,failedState(error))).finally(()=>{
      clearTimeout(timer);
      controller.signal.removeEventListener('abort',abort);
      controller.abort();
      flights.delete(id);
    }).catch(()=>{});
    void observeQuota();
  }
  // The existing kernel heartbeat reconciles only decisions belonging to its visible plans.
  // A restored monitor follows an existing receipt and never sends a prompt.
  function reconcile() {
    if (closed || (!db && !existsSync(file))) return;
    const pending=open().prepare(`SELECT id,planId,engine,state,sessionId,revision,finishedAt FROM decisions WHERE admittedAt IS NULL AND
      (finishedAt IS NOT NULL OR state IN ('dispatching','created','submitted','unknown','turn-ended','blocked','turn-stopped','quota'))`).all();
    if (!pending.length) return;
    const binding=session();
    if (!binding) return;
    const visible=new Map(plans(binding).map(plan=>[plan.id,plan]));
    for (const row of pending) {
      const plan=visible.get(row.planId ?? row.id);
      if (!plan || flights.has(row.id)) continue;
      if (row.finishedAt) {
        const saved=Boolean(open().prepare('SELECT 1 FROM saved_sources WHERE attemptId=? LIMIT 1').get(row.id));
        if (binding.codingReceipt?.({id:row.id,goalId:plan.goalId,at:row.finishedAt,state:row.state,saved})===true)
          open().prepare('UPDATE decisions SET admittedAt=? WHERE id=?').run(Date.now(),row.id);
        continue;
      }
      if (!['dispatching','created','submitted'].includes(row.state)) { finish(row.id,row.state); continue; }
      const ws=config();
      if (row.revision!==ws.revision || !ws.root || !row.sessionId || !followReceipt || row.engine!=='dsh') { finish(row.id,'unknown'); continue; }
      const controller=new AbortController();
      const assertCurrent=()=>{
        if (closed || config().revision!==row.revision || session()!==binding || !plans(binding).some(plan=>plan.id===(row.planId ?? row.id)))
          throw practiceIssue('stale','编码计划或目录已变更');
      };
      flights.set(row.id,controller);
      const checkPermission=inspectDsh?()=>inspectDsh(ws.root,row.sessionId,controller.signal):null;
      const completion=workspace().then(async current=>{
        assertCurrent();
        if (current.revision!==row.revision) throw practiceIssue('stale','实践目录已更改');
        if (checkPermission && !await checkPermission()) throw practiceIssue('permission-changed','编码会话的完全权限或工作目录已变化');
        await checkWorkspace(current,checkPermission);
        assertCurrent();
        return followReceipt(row.sessionId,row.id,controller.signal);
      });
      monitor({id:row.id,controller,ws,assertCurrent,completion,checkPermission});
    }
  }
  return {snapshot,configure,workspace,systemQuota,decide,reconcile,close(){
    closed=true;
    for (const controller of flights.values()) controller.abort(practiceIssue('detach','宿主已关闭'));
    flights.clear(); db?.close();
  }};
}