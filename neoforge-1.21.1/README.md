# mc-god — Claude 之神假玩家桥（NeoForge 21.1 / MC 1.21.1）

一个 mineflayer 机器人，以 `ludwiggod` 离线身份加入本机局域网世界（默认 `127.0.0.1:57680`），
通过本地 JSONL 文件与 Claude 双向通信：玩家的聊天/死亡/加入写进 inbox，Claude 往 outbox
写命令，bot 以 OP 身份执行。

## 目录

```
bot.js               主程序：登录 + 神模式 + inbox/outbox 桥 + 重连
protocol.js          协议补丁：5 个模组数据包改 restBuffer（createBot 前调用）
channels.json        NeoForge 通道矩阵（1146 条，phase/version/flow），learn.js 维护
patches/             三个 node_modules 补丁 + apply.js（postinstall 自动应用）
scripts/probe.js     连通性探针：登录并存活 15 秒，退出码 0/1/2
scripts/learn.js     自动学习通道矩阵：从协商失败回包纠正 channels.json
```

## 前置条件（缺一不可）

1. 主机已进世界并「对局域网开放」，端口 57680，**正版验证：禁用**（mcwifipnp）。
2. 主机在游戏内执行过一次 `/op ludwiggod`（OP 决定 spectator/effect/命令能否生效）。
3. 主机 `config/spark/config.json` 的 `backgroundProfiler` 必须为 `false`
   —— Spark 1.10.124 的 async-profiler 在 macOS arm64 会 SIGSEGV 崩掉整个客户端。

## 安装与启动

```bash
npm install        # postinstall 自动把 patches/ 覆盖进 node_modules
node bot.js        # 或 npm start；环境变量 MC_HOST/MC_PORT/MC_USER/MC_BRIDGE 可覆盖
```

`node_modules` 已随目录提供（含补丁），无需重装即可运行。

## 桥的用法

- inbox：`~/Library/Application Support/minecraft/mc-bridge/inbox.jsonl`
  每行 `{t,p,m,x,ts}`，t ∈ chat/death/join/exec/bot。只增不减，超 8MB 自动改名归档。
- outbox：同目录 `outbox.jsonl`，每行 `{"cmd":"..."}`，每秒轮询一次：
  - `cmd` 普通命令自动补 `/`，如 `{"cmd":"time set day"}`；
  - `!` 开头发纯聊天（触发 kubejs PlayerEvents.chat），如 `{"cmd":"!hello"}`；
  - `scanchests` 特殊指令：扫描 ludwigxu 附近 10 格内箱子/木桶/潜影盒，结果进 inbox。

## 通道表维护

服务器加/删模组后，协商可能失败。维护流程：

1. 用原版客户端进一次服，确认 debug.log 里没有 `Payload ... may not be sent` 报错；
2. 跑 `node scripts/learn.js`，它从 `neoforge:modded_network_setup_failed` 回包逐项纠正
   version/flow/phase，直到收到 `neoforge:network`；
3. 若服务器在会话中途踢人并报某个 channel 缺失，把该 channel 以
   `{"version":"1","flow":"clientbound","phase":"play"}` 加进 channels.json 再跑 learn.js 收敛。

`neoforge:*` 的 9 个同步/枚举/特性开关通道由 minecraft-protocol-forge 自己处理，
bot.js 里有 `LIB_HANDLED` 过滤，**不要**写进 channels.json（否则会顶掉库的 handler，
配置阶段卡死）。

## 已知问题与判据

- **卡在 configuration**：基本是配置阶段通道被覆盖或 flow 标错。先确认 LIB_HANDLED 过滤生效，
  再核对 channels.json 里 bettercombat/framework 的配置阶段条目。
- **被踢 "Task neoforge:sync_registries has not finished yet"**：ping 回了两次。
  neoforgeHandshake 必须 `respondToPing: false`。
- **进服后马上被踢（浮空）**：bot 物理关停且出生点在半空，allow-flight=false 会踢人；
  bot.js 每 2 秒上报 onGround=true 心跳撑到拿到 OP。
- **主机客户端崩溃**：先看 `hs_err_pid*.log` 顶部崩溃线程。已知 Spark 后台 profiler 会崩。

## 边界

bot 只连 127.0.0.1，不对外网开放；inbox/outbox 在本机文件系统，无网络凭证。
