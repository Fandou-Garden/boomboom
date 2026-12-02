-- 008_pve_stages.sql —— 啵咕王城双关副本
--
-- 一局副本跨 1073 巴罗夫与 1076 国王两张地图，但仍只对应一条 battles
-- 记录、只在最终胜利时生成一张奖励盘。新增两列记录权威副本/关卡，不改动
-- 任何既有普通对战数据；旧记录两列为 NULL，按普通对战处理。
ALTER TABLE battles ADD COLUMN dungeon_id TEXT;
ALTER TABLE battles ADD COLUMN stage_id TEXT;
