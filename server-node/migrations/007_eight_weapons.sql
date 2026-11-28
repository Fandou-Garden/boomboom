-- 007_eight_weapons.sql —— 运行时只保留八个原版武器形态（2026-11-29）
--
-- 八个可选武器（四个 RefineryLevel 形态 × 两个家族，各自独立可选）：
--   stelevision-1..4 → TemplateID 7023 / 70231 / 70232 / 70233，Pic Stelevision..4
--   sbrick-1..4      → TemplateID 7019 / 70191 / 70192 / 70193，Pic Sbrick..4
--
-- 兼容迁移原则：**不删除任何玩家资产**。
--   * 旧武器实例（brick / appliance / 已下线家族 / hq_* 高阶形态）原样留在
--     weapon_instances 里，只是不再进入运行时目录、API 与 UI（服务端按
--     WEAPON_ORDER 过滤）。
--   * 旧存档装备的武器若不在八项内，回退到 sbrick-1，等级与强化数值不丢。
--   * 房间指针与已装备标记都指向八项内的实例。
--
-- 幂等：本文件只做数值回填与指针修复，重复执行结果一致。

-- 1) 八把武器的原版 TemplateID / 形态元数据回填（不存在的实例不会凭空创建，
--    创建由 GameStore.ensurePlayer 的 INSERT OR IGNORE 负责）。
UPDATE weapon_instances SET template_id = 7023,  base_weapon_id = 'stelevision-1', template_level = 3 WHERE weapon_id = 'stelevision-1';
UPDATE weapon_instances SET template_id = 70231, base_weapon_id = 'stelevision-2', template_level = 3 WHERE weapon_id = 'stelevision-2';
UPDATE weapon_instances SET template_id = 70232, base_weapon_id = 'stelevision-3', template_level = 3 WHERE weapon_id = 'stelevision-3';
UPDATE weapon_instances SET template_id = 70233, base_weapon_id = 'stelevision-4', template_level = 3 WHERE weapon_id = 'stelevision-4';
UPDATE weapon_instances SET template_id = 7019,  base_weapon_id = 'sbrick-1',      template_level = 3 WHERE weapon_id = 'sbrick-1';
UPDATE weapon_instances SET template_id = 70191, base_weapon_id = 'sbrick-2',      template_level = 3 WHERE weapon_id = 'sbrick-2';
UPDATE weapon_instances SET template_id = 70192, base_weapon_id = 'sbrick-3',      template_level = 3 WHERE weapon_id = 'sbrick-3';
UPDATE weapon_instances SET template_id = 70193, base_weapon_id = 'sbrick-4',      template_level = 3 WHERE weapon_id = 'sbrick-4';

-- 2) 旧武器实例：保留等级 / 强化 / 历史，只把弹道归属标到兜底武器，
--    这样任何遗留引用都不会指向不存在的弹道。
UPDATE weapon_instances
   SET base_weapon_id = 'sbrick-1'
 WHERE weapon_id NOT IN ('stelevision-1','stelevision-2','stelevision-3','stelevision-4',
                         'sbrick-1','sbrick-2','sbrick-3','sbrick-4')
   AND (base_weapon_id IS NULL
        OR base_weapon_id IN ('brick','appliance'));

-- 3) 房间指针：指向的实例不在八项内时改为 sbrick-1 的实例。
UPDATE rooms
   SET weapon_instance_id = (
         SELECT id FROM weapon_instances
          WHERE player_id = rooms.player_id AND weapon_id = 'sbrick-1')
 WHERE weapon_instance_id IS NULL
    OR weapon_instance_id IN (
         SELECT id FROM weapon_instances
          WHERE weapon_id NOT IN ('stelevision-1','stelevision-2','stelevision-3','stelevision-4',
                                  'sbrick-1','sbrick-2','sbrick-3','sbrick-4'));

-- 4) 已装备标记：没有任何一件八项武器处于装备状态时，装备 sbrick-1。
UPDATE weapon_instances
   SET equipped = 1
 WHERE weapon_id = 'sbrick-1'
   AND player_id IN (
         SELECT p.id FROM players p
          WHERE NOT EXISTS (
            SELECT 1 FROM weapon_instances w
             WHERE w.player_id = p.id AND w.equipped = 1
               AND w.weapon_id IN ('stelevision-1','stelevision-2','stelevision-3','stelevision-4',
                                   'sbrick-1','sbrick-2','sbrick-3','sbrick-4')));

-- 5) 其余旧实例取消装备标记，避免同屏出现两个 equipped。
UPDATE weapon_instances
   SET equipped = 0
 WHERE equipped = 1
   AND weapon_id NOT IN ('stelevision-1','stelevision-2','stelevision-3','stelevision-4',
                         'sbrick-1','sbrick-2','sbrick-3','sbrick-4');
