-- 005 黑白家电四态外观：独立外观字段，不改等级/攻击/弹道/坑洞
--
-- 只做一件事：给武器实例加「外观」列。外观仅影响渲染（房间缩略图 + 战斗持武/弹丸图），
-- 不进入强化、不进入伤害、不进入弹道、不进入坑洞掩码。
-- 外观取值：normal(默认，对应 television) / v2(television2) / v3(television3) / v4(television4)。
-- 旧存档默认 normal，不影响已有 weapon key / 装备 / 强化等级。

ALTER TABLE weapon_instances ADD COLUMN appearance TEXT NOT NULL DEFAULT 'normal';
ALTER TABLE battles ADD COLUMN appearance TEXT NOT NULL DEFAULT 'normal';
