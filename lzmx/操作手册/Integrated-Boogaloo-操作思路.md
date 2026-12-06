# Integrated Boogaloo 世界操作思路（2026-12-06）

NeoForge 1.21.1 局域网开房同样没有 RCON，所有世界操作走假玩家 `ludwiggod`：
`outbox.jsonl` 每行一条 `{"cmd":"..."}`，bot 每秒轮询执行；`!` 前缀是聊天，其余按命令执行。命令回显与游戏内事件落 `inbox`。

## 总原则

- **先读后写**：坐标、实体类型、地面高度先探清，再决定动作。
- **幂等**：填充一律 `replace minecraft:air`，重复执行只补空洞，不覆盖已有结构。
- **可回退**：移动优先于删除；删除、清背包一类不可逆操作先问过再动。
- **回读验证**：命令发出去不等于成功，位置/方块/实体数都要读回来确认。
- **不碰存档文件**：全部走游戏内命令。

## 大范围填充

- `/fill` 单条上限 32768 格，按 32×32×32 切块。
- 目标区块未加载时 fill 直接拒绝，先 `forceload`；单次 forceload 上限 256 区块，超了报 `Too many chunks`，按 16×16 区块分段加载（例：350×360 的区域拆成 3 段）。
- 填完立刻 `forceload remove`，不留常驻加载。
- 验证：在顶层/中层/底层/边缘各取采样点，用 `execute if block <pos> minecraft:dirt run tell <bot> ...` 逐点确认，并统计各条 fill 的 `Successfully filled N block(s)` 总数。

## 探测与定位

- `execute if block` 在未加载区块里**静默失败**（不报错、判定为假），必须先加载再探。
- 玩家定位：`data get entity <player> Pos`；维度：`data get entity <player> Dimension`。
- 实体类型：先用选择器试探，`execute at <player> if entity @e[type=<id>,distance=..N] run tell <bot> MARK`。
- `data get entity @s id` 不可靠（保存时走 saveWithoutId，不含 id）；要定位就用 `@s Pos`，要类型就用 `type=` 过滤。
- 选择器先用小半径 + `limit`，确认后再扩大，避免 `@e` 全量误伤。

## 实体移动（优于删除）

1. 目标区域先 forceload，探落点：`y-1` 实心、`y` 与 `y+1` 空气。
2. `tp` 过去，落点留 1 格余量。
3. 回读目标点 `Pos` 确认，再回原位置复查已无该实体。
4. 撤 forceload。
5. 删除不可逆，动手前先说明后果并等确认。

## 崩溃 / 踢人排查

- 先看服务端日志和 `crash-reports` 顶部的调用链，定位到具体 mod 的方法，不猜。
- 最小干预：能改一个方块或一个实体解决，就不动环境。
- 修完回读验证，再观察一轮连接。
- 本次两例：
  - 玩家登录 1 秒被踢：morph 的 Nightmare 变形眼高 AABB 与烟熏炉重叠 0.004 格 → in-wall 伤害 → ApothicAttributes 空栈异常 → 踢人。移走烟熏炉即恢复，随后主动 demorph。
  - 服务器整体崩溃：celestisynth 的 Aquaflora 被箭命中时触发 `StackTagUtil` 空指针（`/give` 直给的武器缺内部 tag）。按崩溃报告定位后提醒玩家不要持用。

## 杂项

- e4mc 域名随世界重启变化；朋友用固定公网 IPv6 直连时不受影响。
- forceload 只是临时工具，用完即撤；长期加载会拖慢存档。
- 聊天过滤只回两位玩家的关键消息，bot 自己的 `!` 广播不会触发监听。
