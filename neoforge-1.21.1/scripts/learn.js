// 迭代学习服务器要求的 NeoForge 通道矩阵（按阶段），从协商失败回包里纠正
// 并保存到项目根目录 channels.json。
const mc = require('minecraft-protocol')
const forge = require('minecraft-protocol-forge')
const fs = require('fs')
const path = require('path')

const HOST = process.env.MC_HOST || '127.0.0.1'
const PORT = Number(process.env.MC_PORT || 57680)
const USER = process.env.MC_USER || 'ludwiggod'
const MAP = path.join(__dirname, '..', 'channels.json')

// 种子：Better Combat 三个通道在配置阶段必需
const SEED = {
  'bettercombat:ack': { version: '1', flow: 'serverbound', phase: 'configuration' },
  'bettercombat:config_sync': { version: '1', flow: 'clientbound', phase: 'configuration' },
  'bettercombat:weapon_registry': { version: '1', flow: 'clientbound', phase: 'configuration' },
}
let learned = fs.existsSync(MAP) ? JSON.parse(fs.readFileSync(MAP, 'utf8')) : { ...SEED }
const save = () => fs.writeFileSync(MAP, JSON.stringify(learned, null, 2))

function rv (p, st) { let v = 0, s = 0, b; do { b = p[st.o++]; v |= (b & 0x7f) << s; s += 7 } while (b & 0x80); return v >>> 0 }
function decodeFailures (buf) {
  const st = { o: 0 }
  const count = rv(buf, st)
  const u8 = () => buf[st.o++]
  const u16 = () => { const v = buf.readUInt16BE(st.o); st.o += 2; return v }
  const i32 = () => { const v = buf.readInt32BE(st.o); st.o += 4; return v }
  const i64 = () => { const v = buf.readBigInt64BE(st.o); st.o += 8; return v }
  const str16 = () => { const l = u16(); const s = buf.slice(st.o, st.o + l).toString('utf8'); st.o += l; return s }
  function payload (t) {
    switch (t) {
      case 0: return null
      case 1: return u8()
      case 2: return u16()
      case 3: return i32()
      case 4: return i64().toString()
      case 5: { const v = buf.readFloatBE(st.o); st.o += 4; return v }
      case 6: { const v = buf.readDoubleBE(st.o); st.o += 8; return v }
      case 7: { const l = i32(); st.o += l; return null }
      case 8: return str16()
      case 9: { const et = u8(), n = i32(), a = []; for (let i = 0; i < n; i++) a.push(payload(et)); return a }
      case 10: { const o = {}; for (;;) { const tt = u8(); if (tt === 0) break; const n = str16(); o[n] = payload(tt) } return o }
      case 11: { const n = i32(), a = []; for (let i = 0; i < n; i++) a.push(i32()); return a }
      case 12: { const n = i32(), a = []; for (let i = 0; i < n; i++) a.push(i64().toString()); return a }
      default: throw new Error('nbt tag ' + t)
    }
  }
  const out = []
  for (let i = 0; i < count; i++) {
    const l = rv(buf, st)
    const key = buf.slice(st.o, st.o + l).toString()
    st.o += l
    const t = buf[st.o++]
    out.push({ key, reason: payload(t) })
  }
  return out
}
const inner = (r) => (r && r.translate === 'neoforge.network.negotiation.failure.mod') ? r.with.find((x) => x && x.translate) : r
function entriesFor (phase) {
  const out = {}
  for (const [name, e] of Object.entries(learned)) {
    if (e.phase !== phase) continue
    const entry = { version: e.version }
    if (e.flow) entry.flow = e.flow
    if (e.flow !== 'serverbound') entry.handler = () => {}
    out[name] = entry
  }
  return out
}
function applyFailure (channel, reason) {
  const r = inner(reason)
  if (!r || !r.translate) return false
  const key = r.translate
  const args = r.with || []
  const isNew = !learned[channel]
  const cur = learned[channel] || { version: '1', flow: null, phase: 'play' }
  const before = JSON.stringify(cur)
  if (key.endsWith('version.mismatch')) cur.version = String(args[0]) // [server, client]
  else if (key.endsWith('flow.client.mismatch')) cur.flow = String(args[0]).toLowerCase() // [server, client]
  else if (key.endsWith('flow.server.mismatch')) cur.flow = String(args[1]).toLowerCase() // [client, server]
  else if (key.endsWith('flow.client.missing')) cur.flow = String(args[0]).toLowerCase()
  else if (key.endsWith('flow.server.missing')) cur.flow = null
  else if (key.endsWith('missing.client.server')) cur.phase = cur.phase === 'play' ? 'configuration' : 'play'
  else if (key.endsWith('missing.server.client')) { if (isNew) cur.phase = 'play' }
  else return false
  learned[channel] = cur
  return isNew || JSON.stringify(cur) !== before
}

let round = 0
let retrying = false
function attempt () {
  round++
  retrying = false
  if (round > 60) { console.log('[abort] too many rounds'); process.exit(1) }
  console.log('[round ' + round + '] channels=' + Object.keys(learned).length)
  const client = mc.createClient({ host: HOST, port: PORT, username: USER, auth: 'offline', version: '1.21.1' })
  forge.neoforgeHandshake(client, { configurationChannels: entriesFor('configuration'), playChannels: entriesFor('play') })
  let done = false
  const finish = (why, code) => { if (done) return; done = true; save(); console.log('[finish] ' + why); setTimeout(() => process.exit(code), 300) }
  client.on('custom_payload', (p) => {
    if (p.channel === 'neoforge:network') { finish('negotiation-ok', 0); return }
    if (p.channel !== 'neoforge:modded_network_setup_failed') return
    let fails
    try { fails = decodeFailures(p.data) } catch (e) { console.log('[decode-err]', e.message); finish('decode-error', 1); return }
    const kinds = {}
    for (const f of fails) {
      const k = ((inner(f.reason) || {}).translate || '?').split('.').pop()
      kinds[k] = (kinds[k] || 0) + 1
    }
    console.log('[fail-set]', fails.length, 'items:', JSON.stringify(kinds))
    let changed = 0
    for (const f of fails) if (applyFailure(f.key, f.reason)) changed++
    save()
    if (!changed) {
      console.log('[stuck]', fails.slice(0, 8).map((f) => f.key + ':' + (inner(f.reason) || {}).translate).join(' | '))
      finish('no-progress', 1)
      return
    }
    retrying = true
    setTimeout(attempt, 400)
  })
  client.on('error', (e) => {
    if (e.code === 'NEOFORGE_CHANNEL_MISMATCH' || retrying || e.code === 'ECONNRESET' || /reset|socket/i.test(e.message)) return
    console.log('[error]', e.message)
    finish('error', 1)
  })
  client.on('login', () => console.log('[login]'))
  client.on('spawn', () => { console.log('[SPAWN]'); finish('spawn', 0) })
  client.on('kick', (r) => { console.log('[kick]', JSON.stringify(r).slice(0, 200)); finish('kick', 1) })
}
attempt()
