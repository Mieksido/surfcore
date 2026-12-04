/**
 * 桌宠启动器（Host 侧）
 * ============================================================================
 * 为什么需要这个：
 *   surfpet 是 Electron 应用，浏览器页面不能直接起进程。
 *   而 0.8.11 的 SurfCore 没有「桌宠页」，所以这里补一个最小启动器。
 *
 * 做的事：
 *   · 起桥接服务（pet-bridge/server.mjs），把当前 DSH 端口传给它
 *   · 起桌宠（electron.exe <app 目录> --no-sandbox）
 *   · 记录 pid，可重复调用（已在跑就只回报状态）
 *   · 提供停止
 *
 * 依赖外部路径（不存在就明确报错，不猜）：
 *   --app-dir     桌宠解压目录（含 package.json / dist）
 *   --bridge      桥接脚本路径
 *   --electron    electron.exe
 *
 * 状态文件：<stateDir>/pet-launcher.json
 */

import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'

const STATE_FILE = 'pet-launcher.json'
const BRIDGE_PORT = 14293

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return null }
}

function writeJson(file, value) {
  const tmp = file + '.' + process.pid + '.tmp'
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600 })
  fs.renameSync(tmp, file)
}

function pidAlive(pid) {
  const n = Number(pid)
  if (!Number.isInteger(n) || n <= 0) return false
  try { process.kill(n, 0); return true } catch (error) { return error?.code === 'EPERM' }
}

async function portOpen(port) {
  const net = await import('node:net')
  return new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port })
    const done = (ok) => { try { socket.destroy() } catch { /* 忽略 */ } resolve(ok) }
    socket.setTimeout(600)
    socket.once('connect', () => done(true))
    socket.once('timeout', () => done(false))
    socket.once('error', () => done(false))
  })
}

/**
 * @param {object} opts
 *   { stateDir, dshPort, appDir, bridgeScript, electronExe, nodeExe }
 */
export function createPetLauncher(opts = {}) {
  const stateDir = opts.stateDir
  if (!stateDir) throw new Error('pet launcher 需要 stateDir')
  const file = path.join(stateDir, STATE_FILE)
  const dshPort = Number(opts.dshPort) || 0
  const appDir = opts.appDir || ''
  const bridgeScript = opts.bridgeScript || ''
  const electronExe = opts.electronExe || ''
  const nodeExe = opts.nodeExe || process.execPath

  let bridgeChild = null
  let petChild = null

  function persist(patch = {}) {
    const current = readJson(file) ?? {}
    const next = { ...current, ...patch, updatedAt: Date.now() }
    try { writeJson(file, next) } catch { /* 状态文件写不了不影响进程 */ }
    return next
  }

  function describeProblem() {
    const problems = []
    if (!dshPort) problems.push('拿不到 DSH 端口')
    if (!appDir || !fs.existsSync(path.join(appDir, 'package.json'))) problems.push('桌宠目录无效')
    if (!bridgeScript || !fs.existsSync(bridgeScript)) problems.push('桥接脚本不存在')
    if (!electronExe || !fs.existsSync(electronExe)) problems.push('找不到 electron.exe')
    return problems
  }

  async function status() {
    const saved = readJson(file) ?? {}
    const bridgeUp = await portOpen(BRIDGE_PORT)
    const petAlive = Boolean(petChild && !petChild.killed) || (petChild === null && pidAlive(saved.petPid))
    return {
      ok: true,
      ready: describeProblem().length === 0,
      problems: describeProblem(),
      dshPort,
      bridge: { port: BRIDGE_PORT, running: bridgeUp, pid: bridgeChild?.pid ?? saved.bridgePid ?? null },
      pet: { running: petAlive, pid: petChild?.pid ?? saved.petPid ?? null },
      paths: { appDir, bridgeScript, electronExe },
      hostFile: path.join(process.env.DSH_HOME || path.join(process.env.USERPROFILE || '', '.dsh'), 'surfcore', 'pet', 'host.json'),
    }
  }

  async function startBridge() {
    if (await portOpen(BRIDGE_PORT)) return { ok: true, already: true }
    if (!bridgeScript || !fs.existsSync(bridgeScript)) {
      return { ok: false, error: { code: 'pet.bridge-missing', message: `找不到桥接脚本：${bridgeScript || '(未配置)'}`, hint: '检查 --bridge 参数或节点配置' } }
    }
    const child = spawn(nodeExe, [bridgeScript, '--surfcore', `http://127.0.0.1:${dshPort}`, '--port', String(BRIDGE_PORT)], {
      cwd: path.dirname(bridgeScript), detached: false, windowsHide: true, stdio: 'ignore',
    })
    bridgeChild = child
    child.once('exit', () => { if (bridgeChild === child) bridgeChild = null })
    // 等端口就绪，最多 15 秒
    const deadline = Date.now() + 15_000
    while (Date.now() < deadline) {
      if (await portOpen(BRIDGE_PORT)) {
        persist({ bridgePid: child.pid })
        return { ok: true, pid: child.pid }
      }
      await new Promise((r) => setTimeout(r, 250))
    }
    return { ok: false, error: { code: 'pet.bridge-timeout', message: '桥接服务 15 秒内未就绪', hint: '单独运行 server.mjs 查看报错' } }
  }

  function startPet() {
    if (!electronExe || !fs.existsSync(electronExe)) {
      return { ok: false, error: { code: 'pet.electron-missing', message: `找不到 electron.exe：${electronExe || '(未配置)'}`, hint: '先安装 Electron，或在节点配置里指明路径' } }
    }
    if (!appDir || !fs.existsSync(path.join(appDir, 'package.json'))) {
      return { ok: false, error: { code: 'pet.app-missing', message: `桌宠目录无效：${appDir || '(未配置)'}`, hint: '解压 pet-pack.zip 后指明目录' } }
    }
    const env = { ...process.env }
    // 这两个变量会让 Electron 以纯 Node 模式跑，主进程模块就没了
    delete env.ELECTRON_RUN_AS_NODE
    const child = spawn(electronExe, [appDir, '--no-sandbox'], {
      cwd: appDir, detached: true, windowsHide: false, stdio: 'ignore', env,
    })
    child.unref()
    petChild = child
    persist({ petPid: child.pid })
    return { ok: true, pid: child.pid }
  }

  async function launch() {
    const problems = describeProblem()
    if (problems.length) {
      return { ok: false, error: { code: 'pet.not-configured', message: '桌宠启动参数不完整：' + problems.join('；'), hint: '在 SurfCore 节点配置里补齐 appDir / bridge / electron 路径' } }
    }
    const bridge = await startBridge()
    if (!bridge.ok) return bridge
    const pet = startPet()
    if (!pet.ok) return pet
    return { ok: true, bridge, pet, status: await status() }
  }

  function stop() {
    const saved = readJson(file) ?? {}
    const killed = []
    for (const [key, child, pid] of [['bridge', bridgeChild, saved.bridgePid], ['pet', petChild, saved.petPid]]) {
      const target = child?.pid ?? pid
      if (!target || !pidAlive(target)) continue
      try { process.kill(target); killed.push({ key, pid: target }) } catch { /* 忽略 */ }
    }
    bridgeChild = null
    petChild = null
    persist({ bridgePid: null, petPid: null })
    return { ok: true, killed }
  }

  return { status, launch, stop, BRIDGE_PORT }
}
