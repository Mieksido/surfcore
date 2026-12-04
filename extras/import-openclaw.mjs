#!/usr/bin/env node
/**
 * openclaw → SurfCore 记忆导入
 * ============================================================================
 * 数据来源：<OpenClaw state root>/agents/<agent-id>/agent/openclaw-agent.sqlite
 *   memory_index_chunks 表，source='memory' 的行（整理过的长期记忆）
 *
 * 目标：SurfCore 的 vectors.db entries 表
 *
 * 为什么只导 memory 源：
 *   source='sessions' 的 23,621 条是会话转录切片（编程施工日志），
 *   不是记忆条目。导入会淹没真正的记忆。
 *
 * 为什么直接复用 openclaw 的 embedding：
 *   模型同为 text-embedding-qwen3-embedding-4b，维度 2560，float64，
 *   L2 已归一化 —— 与 SurfCore 完全一致，不需要重新嵌入。
 *
 * 可见性：SurfCore 的 allowed() 对私聊记录要求 to.audiences 命中查询者，
 *   所以每条都补 {adapter:'pet', channel:'pet', kind:'private'}，
 *   否则导入了也召不回来。
 *
 * 用法：
 *   node import-openclaw.mjs <openclawDb> <surfcoreStateDir> <limit> [--tag 标签]
 */

import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

const nodeRequire = createRequire(import.meta.url)
const { DatabaseSync } = nodeRequire('node:sqlite')

const [openclawDb, surfcoreDir, limitArg, ...rest] = process.argv.slice(2)
if (!openclawDb || !surfcoreDir) {
  console.error('用法: node import-openclaw.mjs <openclawDb> <surfcoreStateDir> [limit]')
  process.exit(2)
}
const limit = Number(limitArg) > 0 ? Number(limitArg) : 100
const tagArg = (() => { const i = rest.indexOf('--tag'); return i >= 0 ? rest[i + 1] : '' })()

const vectorsFile = path.join(surfcoreDir, 'vectors.db')
if (!fs.existsSync(vectorsFile)) {
  console.error('找不到 vectors.db：', vectorsFile)
  process.exit(1)
}

console.log('=== 导入参数 ===')
console.log('openclaw :', openclawDb)
console.log('目标库   :', vectorsFile)
console.log('条数上限 :', limit)
if (tagArg) console.log('标签     :', tagArg)

// ── 1. 读 openclaw ─────────────────────────────────────────────────────────
const src = new DatabaseSync(openclawDb, { readOnly: true })
const rows = src.prepare(`
  SELECT chunk_rowid, id, path, source, start_line, end_line, text, embedding, updated_at
  FROM memory_index_chunks
  WHERE source = 'memory' AND embedding IS NOT NULL AND length(text) > 0
  ORDER BY chunk_rowid
  LIMIT ?
`).all(limit)
src.close()

console.log('取到     :', rows.length, '条')

// ── 2. 转换 ────────────────────────────────────────────────────────────────
const PET_AUDIENCE = { adapter: 'pet', channel: 'pet', kind: 'private' }
const now = Date.now()
let skipped = 0
const entries = []

for (const row of rows) {
  const text = String(row.text ?? '').trim()
  if (!text) { skipped += 1; continue }

  const buf = Buffer.from(row.embedding)
  if (buf.length !== 2560 * 8) { skipped += 1; continue }
  const values = Array.from(new Float64Array(buf.buffer, buf.byteOffset, 2560))

  // 跳过全零向量（store.js 会拒绝，且无检索意义）
  if (!values.some((v) => v !== 0)) { skipped += 1; continue }

  const at = Number(row.updated_at) || now

  entries.push({
    text,
    from: {
      adapter: 'openclaw',
      channel: `memory/${row.path}`.slice(0, 120),
      kind: 'private',
      actor: 'owner',
      at,
      scene: 'private',
    },
    to: {
      audiences: [PET_AUDIENCE],
      owner: true,
      circle: [],
      sensitive: false,
    },
    tags: ['platform:openclaw', 'scene:private', ...(tagArg ? [tagArg] : []), 'source:openclaw-memory'],
    importance: 60,
    source: 'user',
    vectors: {
      default: { status: 'ready', values, dim: 2560, at },
    },
    openclaw: { chunkRowid: row.chunk_rowid, id: row.id, path: row.path, startLine: row.start_line, endLine: row.end_line },
  })
}

console.log('可导入   :', entries.length, ' | 跳过:', skipped)

// ── 3. 写入 SurfCore vectors.db ────────────────────────────────────────────
const dst = new DatabaseSync(vectorsFile)
const existing = Number(dst.prepare('SELECT COUNT(*) n FROM entries').get().n)
const maxIdx = Number(dst.prepare('SELECT COALESCE(MAX(idx), -1) m FROM entries').get().m)
console.log('导入前   :', existing, '条，最大 idx =', maxIdx)

// --clean：先删掉所有 openclaw 来源的旧条目（含之前导入的无效格式）
if (rest.includes('--clean')) {
  const removedOld = dst.prepare(`DELETE FROM entries WHERE entry LIKE '%"adapter":"openclaw-archive"%'`).run()
  const removedMine = dst.prepare(`DELETE FROM entries WHERE entry LIKE '%"adapter":"openclaw"%'`).run()
  console.log('清理旧记录:', Number(removedOld.changes) + Number(removedMine.changes), '条')
}
// 关键：先把已有条目压成连续索引 0..n-1。
// 内核保存时用 upsertFrom(rows, from)，from 是"条数"不是"最大 idx"，
// 而 SQL 是 DELETE WHERE idx >= from。索引一旦有空洞（比如导入时用 MAX(idx)+1 起算），
// 内核下一次保存就会把它不认识的条目全删掉 —— 2026-12-04 这样丢过 9493 条。
{
  const rows = dst.prepare('SELECT entry FROM entries ORDER BY idx ASC').all()
  dst.exec('BEGIN IMMEDIATE')
  try {
    dst.prepare('DELETE FROM entries').run()
    const ins2 = dst.prepare('INSERT INTO entries(idx, entry) VALUES (?, ?)')
    rows.forEach((r, i) => ins2.run(i, r.entry))
    dst.exec('COMMIT')
    console.log('索引压实 :', rows.length, '条 → 0..' + Math.max(0, rows.length - 1))
  } catch (error) {
    try { dst.exec('ROLLBACK') } catch { /* 可能已回滚 */ }
    console.error('压实失败：', error?.message ?? error)
    dst.close()
    process.exit(1)
  }
}

const baseIdx = Number(dst.prepare('SELECT COALESCE(COUNT(*), 0) m FROM entries').get().m)
console.log('起始 idx :', baseIdx)

const ins = dst.prepare('INSERT INTO entries(idx, entry) VALUES (?, ?) ON CONFLICT(idx) DO UPDATE SET entry = excluded.entry')
const putMeta = dst.prepare('INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')

let written = 0
dst.exec('BEGIN IMMEDIATE')
try {
  for (let i = 0; i < entries.length; i += 1) {
    let text
    try { text = JSON.stringify(entries[i]) } catch { continue }
    ins.run(baseIdx + i, text)
    written += 1
  }
  putMeta.run('imported:openclaw', JSON.stringify({ at: now, from: baseIdx, count: written, limit }))
  dst.exec('COMMIT')
} catch (error) {
  try { dst.exec('ROLLBACK') } catch { /* 事务可能已回滚 */ }
  console.error('写入失败：', error?.message ?? error)
  dst.close()
  process.exit(1)
}

const after = Number(dst.prepare('SELECT COUNT(*) n FROM entries').get().n)
const size = fs.statSync(vectorsFile).size
dst.close()

console.log('导入后   :', after, '条 (+' + (after - existing) + ')')
console.log('库大小   :', (size / 1048576).toFixed(2), 'MB')
console.log('')
console.log('完成。重启内核后生效（内核启动时才读 vectors.db）。')
