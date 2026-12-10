# 协议笔记（NeoForge 21.1.264 / MC 1.21.1）

## 协商流程

1. 登录成功后进入 configuration，服务端发 `neoforge:register`
   （ModdedNetworkQueryPayload）。空 map 即 hello。
2. 客户端用**自己的**查询回 `neoforge:register`（包含自己宣称的全部通道）。
3. 服务端逐项比对：通道 id、version 字符串必须相等；flow 必须匹配（clientbound /
   serverbound / 双向），optional 通道可缺。失败项打包进
   `neoforge:modded_network_setup_failed`（NBT: channel → Component），
   客户端断线报 `multiplayer.disconnect.incompatible`。
4. 全部匹配后服务端发 `neoforge:network`（ModdedNetworkPayload 逐通道 setup），
   随后是 `ClientboundPingPacket(0)`，**必须回 pong**。

失败 Component 的 translate key 决定纠正方向（learn.js 的 applyFailure）：
- `...version.mismatch` → args[0] 是服务端版本
- `...flow.client.mismatch` / `flow.client.missing` → args[0] 是服务端 flow
- `...flow.server.mismatch` → args[1] 是服务端 flow
- `...missing.client.server` → 我们缺服务端需要的通道（该通道 phase 在 configuration）
- `...missing.server.client` → 服务端缺我们宣称的通道（去掉/改 flow）

## channels.json

```json
{ "mod:channel": { "version": "1", "flow": "clientbound|serverbound", "phase": "configuration|play" } }
```

flow 为 null = 双向。clientbound/双向要挂空 handler 把包收掉，否则压缩流里残留字节会毁连接。
1146 条 = dsh 导出的全量表（1152）减去 6 条已知由库处理的同步通道，再减 known_registry_data_maps。

## mineflayer 侧必须做的四件事

1. `respondToPing: false`：库已回 ping，重复回包会让服务端任务队列错乱
   （"Task neoforge:sync_registries has not finished yet"）。
2. `packet_declare_recipes` → restBuffer：模组配方带自定义 item components，
   原版 schema 解析即抛。
3. `entity_metadata` / `declare_commands` / `block_action` 换 no-op：
   mod 实体 metadata 与命令树结构超出库内 handler 假设，异常会从解析流抛出毁连接。
   declare_commands 要在 inject_allowed 和 login 后各盖一次（chat 插件会重注册）。
4. 地面心跳：physicsEnabled=false 时服务器按"浮空太久"踢人，2 秒一次 onGround=true。

## 三个 node_modules 补丁（patches/）+ protocol.js

- `compression.js`：官方单段实现。NeoForge 的 CompressionEncoder 逐包
  `setInput → finish → deflate → reset`，一帧只有一个 `[DataLength][Data]` 段。
  旧的多段循环 + 二分找 zlib 边界会在 deflate 块尾提前截断，把校验尾当新段推，
  产生 4 字节乱码 chunk。
- `commandRegistry.js`：未知（模组/新版原版）命令参数类型不再抛错，
  按 void（无 properties 字节）进 schema，命令树能整体解码。
- `neoforgeChecks.js`：枚举扩展/特性开关解码后 ack，不再对未知条目抛错。
- `protocol.js`（项目模块，非 node_modules 补丁）：创建客户端前把
  `declare_recipes` / `entity_metadata` / `entity_equipment` / `unlock_recipes` /
  `declare_commands` 改成 restBuffer。模组 item components / 实体 metadata /
  命令树超出 minecraft-data schema，解析越界会错位收包流。bot.js 与 probe.js 共用。

## 主机侧要点

- 集成服务器 `IntegratedServer.setUsesAuthentication(true)` 写死正版验证 → 用
  mcwifipnp 1.9.0 在"对局域网开放"界面切「正版验证：禁用」。
- Spark 1.10.124 backgroundProfiler 在 macOS arm64 SIGSEGV（hs_err 栈顶
  ThreadFilter::accept / WallClock::threadEntry）→ config/spark/config.json
  `backgroundProfiler:false`。
- Weeping Angels 的 DonationChecker 在 Render 线程同步 HTTPS，网络不通会卡启动
  （fal 那边用 hosts 拦 api.jeryn.dev / mc-api.craig.software）。
