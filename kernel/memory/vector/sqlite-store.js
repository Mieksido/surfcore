/**
 * 向量库 SQLite 后端
 * ============================================================================
 * 为什么要有这个文件：
 *   向量库原来整个塞在 kernel-state.json 里，每次保存全量序列化。
 *   3109 条 × 2560 维 ≈ 130MB，序列化峰值能把堆打爆（实测 1.42GB OOM）。
 *
 * 这里把向量线搬进独立的 SQLite：
 *   · 主状态文件只留 records / conversation 这些小块，恒定几百 KB
 *   · 向量按行存，增量写入，不再整份重写
 *   · 读的时候只取需要的列，内存占用可控
 *
 * 表结构：
 *   entries(idx INTEGER PRIMARY KEY, entry TEXT)     —— 每条记忆一份 JSON（与旧格式完全一致）
 *   meta(key TEXT PRIMARY KEY, value TEXT)           —— schema 版本、迁移标记
 *
 * 保持 entry 为整份 JSON 是有意的：向量线的读取方（store.js）拿到的东西
 * 与旧实现逐字节一致，不需要改动任何消费方。
 *
 * 迁移：首次打开且 DB 为空、旧状态里还有 vector 数组时，一次性导入并打标记。
 * 旧字段保留在 kernel-state.json 里不再更新，确认无误后可手工删除。
 */

import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

const SCHEMA_VERSION = '1'
const DB_FILE = 'vectors.db'

// 本文件是 ESM，没有 CommonJS 的 require；node:sqlite 只能通过 createRequire 加载。
const nodeRequire = createRequire(import.meta.url)

/** 加载 node:sqlite，取不到返回 null（不抛） */
function loadSqlite() {
  try {
    const mod = nodeRequire('node:sqlite')
    return mod?.DatabaseSync ? mod : null
  } catch {
    return null
  }
}

/** SQLite 是否可用（Node 22.5+ 的 node:sqlite；Electron 里需确认） */
export function sqliteAvailable() {
  return Boolean(loadSqlite()?.DatabaseSync)
}

/**
 * @param {object} opts { dir } 状态目录
 * @returns {null | {loadAll:Function, replaceAll:Function, upsert:Function, count:Function,
 *                    needsMigration:Function, markMigrated:Function, close:Function, file:string}}
 */
export function openVectorDb({ dir } = {}) {
  if (!dir) return null
  const sqlite = loadSqlite()
  const DatabaseSync = sqlite?.DatabaseSync
  if (!DatabaseSync) return null

  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, DB_FILE)
  let db
  try {
    db = new DatabaseSync(file)
  } catch {
    return null
  }

  try {
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      CREATE TABLE IF NOT EXISTS entries (
        idx   INTEGER PRIMARY KEY,
        entry TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS meta (
        key   TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `)
  } catch {
    try { db.close() } catch { /* 忽略 */ }
    return null
  }

  const selAll = db.prepare('SELECT entry FROM entries ORDER BY idx ASC')
  const selCount = db.prepare('SELECT COUNT(*) AS n FROM entries')
  const selMeta = db.prepare('SELECT value FROM meta WHERE key = ?')
  const putMeta = db.prepare('INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
  const insEntry = db.prepare('INSERT INTO entries(idx, entry) VALUES (?, ?) ON CONFLICT(idx) DO UPDATE SET entry = excluded.entry')
  const delFrom = db.prepare('DELETE FROM entries WHERE idx >= ?')
  const delAll = db.prepare('DELETE FROM entries')

  let closed = false
  const guarded = (fn, fallback) => {
    if (closed) return fallback
    try { return fn() } catch { return fallback }
  }

  return {
    file,

    /** 读全部条目（解析失败的跳过，不毁整库） */
    loadAll() {
      return guarded(() => {
        const out = []
        // 流式逐行读：库可能有几百 MB，.all() 会一次性把全部字符串拉进内存。
        // 没有 iterate() 的运行时退回 all()。
        if (typeof selAll.iterate === 'function') {
          for (const row of selAll.iterate()) {
            try {
              const parsed = JSON.parse(row.entry)
              if (parsed && typeof parsed === 'object') out.push(parsed)
            } catch { /* 坏一行不毁全部 */ }
          }
          return out
        }
        const rows = selAll.all()
        for (const row of rows) {
          try {
            const parsed = JSON.parse(row.entry)
            if (parsed && typeof parsed === 'object') out.push(parsed)
          } catch { /* 坏一行不毁全部 */ }
        }
        return out
      }, [])
    },

    count() {
      return guarded(() => Number(selCount.get()?.n) || 0, 0)
    },

    /** 整份替换：先清后写，单事务 */
    replaceAll(list) {
      const arr = Array.isArray(list) ? list : []
      return guarded(() => {
        db.exec('BEGIN IMMEDIATE')
        try {
          delAll.run()
          for (let i = 0; i < arr.length; i += 1) {
            let text
            try { text = JSON.stringify(arr[i]) } catch { continue }
            if (typeof text !== 'string') continue
            insEntry.run(i, text)
          }
          putMeta.run('schema', SCHEMA_VERSION)
          db.exec('COMMIT')
          return { ok: true, written: arr.length }
        } catch (error) {
          try { db.exec('ROLLBACK') } catch { /* 事务可能已回滚 */ }
          throw error
        }
      }, { ok: false, written: 0 })
    },

    /**
     * 增量写入：只写第 from 条之后的（含索引变更）。
     * 调用方保证 arr 前缀未变。
     */
    upsertFrom(list, from) {
      const arr = Array.isArray(list) ? list : []
      const start = Number.isInteger(from) && from >= 0 ? from : 0
      return guarded(() => {
        db.exec('BEGIN IMMEDIATE')
        try {
          delFrom.run(start)
          let written = 0
          for (let i = start; i < arr.length; i += 1) {
            let text
            try { text = JSON.stringify(arr[i]) } catch { continue }
            if (typeof text !== 'string') continue
            insEntry.run(i, text)
            written += 1
          }
          putMeta.run('schema', SCHEMA_VERSION)
          db.exec('COMMIT')
          return { ok: true, written, from: start }
        } catch (error) {
          try { db.exec('ROLLBACK') } catch { /* 同上 */ }
          throw error
        }
      }, { ok: false, written: 0, from: start })
    },

    /** 旧 JSON 里的向量是否还需要迁移过来 */
    needsMigration(legacyList) {
      if (!Array.isArray(legacyList) || !legacyList.length) return false
      const done = guarded(() => selMeta.get('migrated')?.value, null)
      if (done) return false
      return this.count() === 0
    },

    markMigrated(note = '') {
      guarded(() => { putMeta.run('migrated', String(note || Date.now())); return true }, false)
    },

    close() {
      if (closed) return
      closed = true
      try { db.close() } catch { /* 忽略 */ }
    },
  }
}

export const VECTOR_DB_FILE = DB_FILE
