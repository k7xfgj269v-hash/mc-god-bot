// 连通性探针：用完整通道表登录，要求 15 秒后仍在线。
// 退出码：0 = SPAWN 且存活；1 = 被踢/断开；2 = 90 秒超时
const path = require('path')
const mineflayer = require('mineflayer')
const forge = require('minecraft-protocol-forge')
const fs = require('fs')
const { patchProtocol } = require(path.join(__dirname, '..', 'protocol.js'))

const HOST = process.env.MC_HOST || '127.0.0.1'
const PORT = Number(process.env.MC_PORT || 57680)
const USER = process.env.MC_USER || 'ludwiggod'
const learned = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'channels.json'), 'utf8'))

const LIB_HANDLED = new Set([
  'neoforge:extensible_enum_data', 'neoforge:extensible_enum_ack',
  'neoforge:feature_flags', 'neoforge:feature_flags_ack',
  'neoforge:frozen_registry_sync_start', 'neoforge:frozen_registry', 'neoforge:frozen_registry_sync_completed',
  'neoforge:known_registry_data_maps', 'neoforge:known_registry_data_maps_reply',
])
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

patchProtocol('1.21.1')
const bot = mineflayer.createBot({ host: HOST, port: PORT, username: USER, auth: 'offline', version: '1.21.1', checkTimeoutInterval: 120000 })
const client = bot._client
// 这些包已被 protocol.js 改成 restBuffer，mineflayer/chat 插件按原版结构消费会抛错。
// chat 插件在登录流程里才注册 declare_commands 校验器，所以进入 play 时再盖一次。
const silence = () => {
  for (const ev of ['declare_commands', 'entity_metadata', 'entity_equipment']) {
    client.removeAllListeners(ev)
    client.on(ev, () => {})
  }
}
client.once('login', silence)
forge.neoforgeHandshake(client, { respondToPing: false, configurationChannels: entriesFor('configuration'), playChannels: entriesFor('play') })

const writeUtf = (s) => { const len = Buffer.byteLength(s); const buf = Buffer.alloc(5 + len); let o = 0, n = len; do { let b = n & 0x7f; n >>>= 7; if (n) b |= 0x80; buf[o++] = b } while (n); buf.write(s, o); return buf.slice(0, o + len) }
client.on('custom_payload', (p) => {
  if (client.state !== 'configuration') return
  if (p.channel === 'bettercombat:config_sync') client.write('custom_payload', { channel: 'bettercombat:ack', data: writeUtf('bettercombat:config') })
  if (p.channel === 'bettercombat:weapon_registry') client.write('custom_payload', { channel: 'bettercombat:ack', data: writeUtf('bettercombat:weapon_registry') })
})

client.on('state', (s) => console.log('[state]', s))
bot.once('spawn', () => {
  console.log('[SPAWN] pos=', bot.entity && bot.entity.position)
  setTimeout(() => { console.log('[alive] state=', client.state); process.exit(0) }, 15000)
})
bot.on('kicked', (r) => { console.log('[kicked]', JSON.stringify(r).slice(0, 300)); process.exit(1) })
bot.on('error', (e) => console.log('[error]', e.message))
bot.on('end', (r) => { console.log('[end]', r); process.exit(1) })
setTimeout(() => { console.log('[timeout] state=', client.state); process.exit(2) }, 90000)
