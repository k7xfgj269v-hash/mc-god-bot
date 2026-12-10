// mc-god — Claude 之神假玩家通道 (NeoForge 21.1 / MC 1.21.1)
// 以 ludwiggod 登录局域网世界，OP 身份双向桥：
//   玩家聊天/死亡/加入 → inbox.jsonl（Claude 读）
//   Claude 写 outbox.jsonl → 每秒轮询 → 以 OP 执行命令/广播
const fs = require('fs')
const path = require('path')
const mineflayer = require('mineflayer')
const forge = require('minecraft-protocol-forge')
const { patchProtocol } = require('./protocol')

const HOST = process.env.MC_HOST || '127.0.0.1'
const PORT = Number(process.env.MC_PORT || 57680)
const USER = process.env.MC_USER || 'ludwiggod'
const BRIDGE = process.env.MC_BRIDGE || path.join(process.env.HOME, 'Library/Application Support/minecraft/mc-bridge')
const INBOX = path.join(BRIDGE, 'inbox.jsonl')
const OUTBOX = path.join(BRIDGE, 'outbox.jsonl')
const CHANNELS = path.join(__dirname, 'channels.json')

// 玩家 -> 死亡后自动补的最大血量；null = 只通知不补
const HP_MAP = { ludwigxu: null }
const DEATH_CAUSES = /died|was slain|was shot|was blown|burned to death|drowned|suffocated|starved to death|fell from|fell off|hit the ground|was impaled|was killed|was pricked|blew up/

// 这些 neoforge:* 通道由 minecraft-protocol-forge 库自己处理（含回包），
// 我们不能在 options 里覆盖，否则库的 handler 会被 no-op 顶掉导致配置阶段卡死。
const LIB_HANDLED = new Set([
  'neoforge:extensible_enum_data', 'neoforge:extensible_enum_ack',
  'neoforge:feature_flags', 'neoforge:feature_flags_ack',
  'neoforge:frozen_registry_sync_start', 'neoforge:frozen_registry', 'neoforge:frozen_registry_sync_completed',
  'neoforge:known_registry_data_maps', 'neoforge:known_registry_data_maps_reply',
])

// channels.json: { "<channel>": { version, flow, phase } }
const learned = JSON.parse(fs.readFileSync(CHANNELS, 'utf8'))
const entriesFor = (phase) => {
  const out = {}
  for (const [name, e] of Object.entries(learned)) {
    if (e.phase !== phase || LIB_HANDLED.has(name)) continue
    const entry = { version: e.version }
    if (e.flow) entry.flow = e.flow
    if (e.flow !== 'serverbound') entry.handler = () => {}
    out[name] = entry
  }
  return out
}

function log (type, player, msg, extra) {
  try {
    fs.mkdirSync(BRIDGE, { recursive: true })
    // inbox 只增不减 → 超 8MB 改名归档（保留数据），下次写新文件
    const st = fs.statSync(INBOX, { throwIfNoEntry: false })
    if (st && st.size > 8 * 1024 * 1024) {
      const ts = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '')
      fs.renameSync(INBOX, INBOX.replace(/\.jsonl$/, '-' + ts + '.jsonl'))
    }
    fs.appendFileSync(INBOX, JSON.stringify({ t: type, p: String(player || ''), m: String(msg || ''), x: String(extra || ''), ts: Date.now() }) + '\n')
  } catch (e) {}
}

let currentBot = null

function start () {
  patchProtocol('1.21.1')
  const bot = mineflayer.createBot({
    host: HOST, port: PORT, username: USER, auth: 'offline', version: '1.21.1',
    hideErrors: true,          // 压掉解析噪音；真错误仍走 'error'
    physicsEnabled: false,     // 只做协议入口，不跑物理
    checkTimeoutInterval: 120000,
  })
  currentBot = bot
  const client = bot._client

  // 关键：respondToPing=false。库自己会回 neoforge:register 的 ping；再回一次会重复，
  // 服务器报 "Task neoforge:sync_registries has not finished yet" 踢人。
  forge.neoforgeHandshake(client, {
    respondToPing: false,
    configurationChannels: entriesFor('configuration'),
    playChannels: entriesFor('play'),
  })

  // Better Combat 在配置阶段要求应用层 ack（带 UTF 串），库不认识这两个通道
  const writeUtf = (s) => {
    const len = Buffer.byteLength(s)
    const buf = Buffer.alloc(5 + len)
    let o = 0, n = len
    do { let b = n & 0x7f; n >>>= 7; if (n) b |= 0x80; buf[o++] = b } while (n)
    buf.write(s, o)
    return buf.slice(0, o + len)
  }
  client.on('custom_payload', (p) => {
    if (client.state !== 'configuration') return
    if (p.channel === 'bettercombat:config_sync') client.write('custom_payload', { channel: 'bettercombat:ack', data: writeUtf('bettercombat:config') })
    if (p.channel === 'bettercombat:weapon_registry') client.write('custom_payload', { channel: 'bettercombat:ack', data: writeUtf('bettercombat:weapon_registry') })
  })

  if (process.env.MC_DEBUG_STATE) client.on('state', (s) => console.log('[state]', s))

  // 插件在 inject_allowed 之后才注册 handler；mod 实体 metadata / 命令树 / block_action
  // 与 mod 协议不兼容，库内 handler 会炸掉包解析流 → 全部换 no-op（bot 不需要这些数据）
  bot.on('inject_allowed', () => {
    for (const ev of ['entity_metadata', 'entity_equipment', 'declare_commands', 'block_action']) {
      client.removeAllListeners(ev)
      client.on(ev, () => {})
    }
    console.log('[diag] no-op listeners:', ['entity_metadata', 'entity_equipment', 'declare_commands', 'block_action'].map((ev) => ev + '=' + client.listenerCount(ev)).join(' '))
  })
  // chat 插件登录成功后才注册 declare_commands，登录后再盖一次
  bot.on('login', () => {
    client.removeAllListeners('declare_commands')
    client.on('declare_commands', () => {})
    console.log('[bot] login')
  })

  const setGod = () => {
    try {
      bot.chat('/gamemode spectator ' + USER)
      bot.chat('/effect give ' + USER + ' minecraft:invisibility 999999 0 true')
      console.log('[god] spectator + invisible (attempt)')
    } catch (e) {}
  }
  bot.on('spawn', () => {
    try { bot.setViewDistance(5) } catch (e) {}
    if (bot._godInit) {
      setGod()
      log('bot', USER, 're-spawned')
      console.log('[bot] 重生上线')
      return
    }
    bot._godInit = true
    setGod()
    // 看门狗：还没进旁观者模式就每 3 秒重发（OP 可能滞后）
    const wd = setInterval(() => {
      try { if (bot.game && bot.game.gameMode !== 'spectator') setGod() } catch (e) {}
    }, 3000)
    // 地面心跳：物理关停且出生点在半空时，allow-flight=false 会 ~4s 把人当浮空踢掉
    const hb = setInterval(() => {
      try {
        const e = bot.entity
        if (e && e.position) {
          client.write('position', { x: e.position.x, y: e.position.y, z: e.position.z, yaw: e.yaw || 0, pitch: e.pitch || 0, onGround: true })
        }
      } catch (e) {}
    }, 2000)
    bot.once('end', () => { clearInterval(wd); clearInterval(hb); bot._godInit = false })
    log('bot', USER, 'spawned')
    console.log('[bot] 上线')
  })
  bot.on('death', () => {
    console.log('[bot] 死亡, 自动重生')
    log('bot', USER, 'death, auto-respawn')
    try { bot.respawn() } catch (e) {}
  })
  bot.on('respawn', () => { console.log('[bot] 重生完成, 恢复状态'); setGod() })

  bot.on('chat', (username, message) => {
    if (username === USER) return
    const CHAT_NOISE = /^(set own game mode to |teleported |commands\.|backup |.* joined the game|.* has (made|completed|reached|achieved) )/i
    const lower = message.toLowerCase()
    const isTrigger = lower.indexOf('神') !== -1 || lower.indexOf('god') !== -1 || lower.indexOf('@claude') !== -1
    const isPlayer = username === 'ludwigxu' || username === 'PIGGOD'
    if (CHAT_NOISE.test(message)) console.log('[chat-skip]', username + ':', message)
    else if (isPlayer || isTrigger) { log('chat', username, message); console.log('[chat]', username + ':', message) }
    else console.log('[chat-skip]', username + ':', message)
  })

  bot.on('message', (json) => {
    try {
      const text = json.toString().replace(/§[0-9a-fk-or]/g, '')
      if (text) console.log('[msg]', text)
      for (const name of Object.keys(HP_MAP)) {
        if (text.includes(name) && DEATH_CAUSES.test(text)) {
          log('death', name, text)
          const hp = HP_MAP[name]
          if (hp) setTimeout(() => { bot.chat('/attribute ' + name + ' minecraft:generic.max_health base set ' + hp); log('revive', name, 'hp restored') }, 3000)
        }
      }
    } catch (e) {}
  })

  bot.on('playerJoined', (p) => {
    if (p.username !== USER) { log('join', p.username, 'joined'); console.log('[join]', p.username) }
  })

  bot.on('kicked', (r) => { console.log('[bot] 被踢:', r); log('bot', USER, 'kicked: ' + r) })
  bot.on('end', () => {
    console.log('[bot] 连接断开, 5 秒后重连...')
    log('bot', USER, 'disconnected')
    if (currentBot === bot) currentBot = null   // 重连窗口挂起 outbox 消费
    setTimeout(start, 5000)
  })
  bot.on('error', (e) => console.error('[bot err]', e.message))
}

// scanchests：扫描 ludwigxu 附近的存储方块，把位置发到 inbox
function handleScanChests (bot) {
  const t = bot.players['ludwigxu']
  const p = t && t.entity ? t.entity.position : null
  if (!p) { console.log('[scan] ludwigxu 不在线'); return }
  const here = p.floored()
  console.log('[scan] ludwigxu @ ' + here.x + ',' + here.y + ',' + here.z)
  const found = bot.findBlocks({ matching: (b) => /(chest|barrel|shulker)/i.test(b.name), maxDistance: 10, point: p, count: 64 })
  const list = found.map((b) => b.name + ' ' + b.position.x + ',' + b.position.y + ',' + b.position.z)
  log('exec', 'god', 'scanchests: ' + (list.length ? list.join(' | ') : '无'), '')
  console.log('[scan] chests:', list.length ? list.join(' | ') : '无')
}

process.on('uncaughtException', (e) => console.error('[uncaught]', e && e.stack ? e.stack.split('\n').slice(0, 3).join('\n') : e))
process.on('unhandledRejection', (e) => console.error('[unhandled]', e))

// outbox 轮询：模块级只注册一次（避免重连堆叠多个轮询抢读）
setInterval(() => {
  const bot = currentBot
  if (!bot) return
  try {
    if (!fs.existsSync(OUTBOX)) return
    const content = fs.readFileSync(OUTBOX, 'utf8')
    fs.rmSync(OUTBOX, { force: true })
    for (const l of content.split('\n').filter((x) => x.trim())) {
      try {
        const cmd = JSON.parse(l.trim()).cmd
        if (!cmd) continue
        if (cmd === 'scanchests') { handleScanChests(bot); continue }
        // '!' 开头 = 纯聊天（不拼 /），用于触发 kubejs PlayerEvents.chat
        if (cmd.startsWith('!')) bot.chat(cmd.slice(1))
        else bot.chat('/' + cmd)
        log('exec', 'god', cmd, 'sent')
        console.log('[exec]', cmd)
      } catch (e) { console.error('[outbox bad line]', l) }
    }
  } catch (e) { console.error('[outbox err]', e.message) }
}, 1000)

start()
