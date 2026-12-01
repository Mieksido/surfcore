import {DatabaseSync} from 'node:sqlite';

// The original stays in the host memory store. Analysis follows the same source on every read.
export function openAnalysisIndex(file) {
  const db = new DatabaseSync(file);
  db.exec(`CREATE TABLE IF NOT EXISTS analyses(basis TEXT PRIMARY KEY, summary TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS topics(tag TEXT NOT NULL, basis TEXT NOT NULL, PRIMARY KEY(tag,basis));`);
  const insert = db.prepare('INSERT OR IGNORE INTO analyses VALUES (?,?)');
  const tag = db.prepare('INSERT OR IGNORE INTO topics VALUES (?,?)');
  const select = db.prepare(`SELECT a.basis, a.summary FROM topics t JOIN analyses a USING(basis)
    WHERE t.tag=? ORDER BY a.rowid DESC`);
  return {
    record(thought) {
      if (!thought?.recognition || !thought.modelSources || !thought.basis) return;
      const {facts,tags} = thought.recognition;
      const summary = {关键事实:facts,当时的分析:thought.state.现状,当时的认识:thought.state.世界观};
      db.exec('BEGIN');
      try {
        if (insert.run(thought.basis,JSON.stringify(summary)).changes) {
          for (const topic of tags) tag.run(topic,thought.basis);
        }
        db.exec('COMMIT');
      } catch (error) { db.exec('ROLLBACK'); throw error; }
    },
    recall(tags,permit,max) {
      const matches = new Map();
      for (const topic of new Set(tags)) {
        for (const row of select.iterate(topic)) {
          if (!permit(row.basis)) continue;
          const hit = matches.get(row.basis) ?? {basis:row.basis,summary:JSON.parse(row.summary),hits:0};
          hit.hits++;
          matches.set(row.basis,hit);
        }
      }
      return [...matches.values()].sort((a,b) => b.hits-a.hits).slice(0,max);
    },
    close() { db.close(); },
  };
}
