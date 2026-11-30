import {DatabaseSync} from 'node:sqlite';
// Each local session owns its single SQLite row. A stale writer fails before it can dispatch.
export function journal(path,scope){
 const db=new DatabaseSync(path);db.exec('CREATE TABLE IF NOT EXISTS sessions(scope TEXT PRIMARY KEY,rev INTEGER NOT NULL,body TEXT NOT NULL)');
 const row=db.prepare('SELECT rev,body FROM sessions WHERE scope=?').get(scope);let rev=row?.rev??0;
 return {restore:row?JSON.parse(row.body):null,save(snapshot){const body=JSON.stringify(snapshot);const r=rev===0?db.prepare('INSERT OR IGNORE INTO sessions VALUES (?,1,?)').run(scope,body):db.prepare('UPDATE sessions SET rev=rev+1,body=? WHERE scope=? AND rev=?').run(body,scope,rev);if(r.changes!==1)throw Error('stale session writer');rev++},close:()=>db.close()};
}
