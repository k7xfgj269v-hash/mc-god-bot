'use strict'

// NeoForge 1.21.1 的模组数据超出了 minecraft-data 原版 schema：
// 配方/工具/命令树/实体 metadata 一旦解析越界，整个收包流会错位并最终断线。
// 这些包 bot 都不使用，登录前把它们改成 restBuffer，交给 protodef 原样吞掉。
// 必须在 createBot/createClient 之前调用（修改的是 minecraft-data 的内存对象）。

const PATCHED = {
  packet_declare_recipes: ['container', [{ name: 'data', type: 'restBuffer' }]],
  packet_entity_metadata: ['container', [{ name: 'entityId', type: 'varint' }, { name: 'metadata', type: 'restBuffer' }]],
  packet_entity_equipment: ['container', [{ name: 'entityId', type: 'varint' }, { name: 'equipments', type: 'restBuffer' }]],
  packet_unlock_recipes: ['container', [{ name: 'data', type: 'restBuffer' }]],
  packet_declare_commands: ['container', [{ name: 'data', type: 'restBuffer' }]],
}

function patchProtocol (version) {
  version = version || '1.21.1'
  const types = require('minecraft-data')(version).protocol.play.toClient.types
  let changed = false
  for (const [name, type] of Object.entries(PATCHED)) {
    if (!types[name]) continue
    types[name] = type
    changed = true
  }
  return changed
}

module.exports = { patchProtocol }
