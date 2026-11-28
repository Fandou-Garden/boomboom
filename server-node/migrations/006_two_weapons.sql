-- 006_two_weapons.sql —— 运行时只保留两把武器（2026-11-29 用户决定）
--
-- 保留：brick（司马砸缸）、appliance（极·黑白家电）。
-- 其余武器（axe/bow/gun/goldgun/fire/cannon/wind/thunder/fruit/scalpel/toilet）
-- 以及基于它们的高阶形态，全部退出运行时注册表，不再出现在房间、背包、
-- 初始发放与奖励池中。
--
-- 兼容迁移原则：**不删除任何玩家资产**。旧存档里已下线武器的实例被就地
-- 改为司马砸缸 —— 保留实例 id、强化等级、强化数值、金币、材料、房间与
-- 战斗记录；只有「武器本身」这一项变成司马砸缸。
--
-- 幂等：迁移后 base_weapon_id 已是 'brick'，再次执行不会被本 UPDATE 命中。

-- 1) 已下线武器的实例 → 司马砸缸。
--    weapon_id 带上实例 id 后缀，避免与玩家已有的 'brick' 实例撞
--    UNIQUE(player_id, weapon_id)；弹道/表现由 base_weapon_id 决定。
UPDATE weapon_instances
   SET weapon_id = 'brick#migrated#' || id,
       base_weapon_id = 'brick',
       label = '司马砸缸',
       appearance = 'normal'
 WHERE (base_weapon_id IS NULL OR base_weapon_id NOT IN ('brick', 'appliance'))
   AND weapon_id NOT IN ('brick', 'appliance')
   AND weapon_id NOT LIKE 'brick#%'
   AND weapon_id NOT LIKE 'appliance#%';

-- 2) 已下线武器的历史发放记录：保留发放历史（不删），只把 weapon_key
--    归一到仍在目录中的高阶武器 key，避免旧奖励盘再次领取时报错。
UPDATE weapon_grants
   SET weapon_key = CASE WHEN weapon_key LIKE 'hq_appliance%' THEN 'hq_appliance' ELSE 'hq_brick' END
 WHERE weapon_key NOT IN ('hq_brick', 'hq_appliance');
