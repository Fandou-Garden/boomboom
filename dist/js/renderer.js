/** Canvas renderer. World layers use world coordinates; HUD stays in DOM. */
import { PHYSICS, COMBAT, WORLD, COLORS } from './config.js?v=53';
import { clamp, muzzlePoint, weaponGripPoint } from './physics.js?v=53';
import { projectPoint } from './camera.js?v=53';
import { WEAPON_DEFS, appliancePicForTemplate } from './engine/constants.js?v=53';

// SOURCE: GameCharacter.as action frame arrays. The 3×13 sheet is a frame atlas,
// not three independent suit rows: STAND/WALK/SHOWGUN/SHOT/HIT all index into it.
export const ACTOR_FRAMES = {
  // 人物改用 Gunny 原版「训练场默认女性」图集
  // (Tank.Flash/flash/ui/vietnam/img/trainer/character/female.png, 1482x285)。
  // 该图集 3 行 x 11 帧（第 11/12 列空），帧序为：
  //   row0 (0..10)   蹲伏低姿态（训练场俯身，战斗不用）
  //   row1 col0..2 (13..15) 低伏持枪  col3..5 (16..18) 倒地受击  col6..10 (19..23) 站立序列
  //   row2 col0..9 (26..35) 站立序列：待机/行走/举臂投掷   col10 (36) 死亡灵魂（战斗由 Canvas 单独画灵魂，不用）
  // 平铺索引 = row*13 + col。
  // 待机 = row0 的趴伏帧。不做任何动作时人物必须整个人压在坑里、抱枪贴地
  // 往前看（原版 STAND 就是这一组），前几版误用 row2 的 26（半起身、上身
  // 立起）当待机，看起来像随时要出手。26/30/31 那批半起身帧只属于
  // 准备/出手（SHOWGUN/SHOT），不能拿到待机用。
  // 单帧循环避免行内表情帧（6..10）以 5fps 切换造成抖动。
  stand: [0],
  walk: [13, 14, 15],
  show: [30, 31],
  shot: [31, 32, 31],
  hit: [16, 17, 18, 16],
  showgun: [30, 31, 31],
  showthrows: [33, 34, 34],
  throws: [34, 35],
};

// 黑白家电战斗背层（arm/<Pic>/1/1/game.png，13×3 × 114×95）用的是原版
// GameCharacter.as 的帧号，和上面女性训练场人物图集的帧号不是同一套。
// SHOWTHROWS → THROWS → HIDETHROWS 必须照源码顺序走，不能拿蓄力开始当投掷。
const APPLIANCE_FRAMES = Object.freeze({
  carry: 0,                              // STAND 0：银灰家电背在身后
  showThrows: [28, 29, 30, 30, 30],       // GameCharacter.SHOWTHROWS
  throws: [31, 32, 33, 34],               // GameCharacter.THROWS 前四帧
  hideThrows: 35,                         // GameCharacter.HIDETHROWS = THROWS 末帧
});
const APPLIANCE_RELEASE_SECONDS = 0.35;
const FIRE_ANIM_SECONDS = 0.28;
const HURT_ANIM_SECONDS = 0.5;

/**
 * 人物/持武图集的水平翻转符号，唯一权威，三处人物绘制共用。
 *
 * 依据（不要凭「看起来朝哪边」再改）：
 *  - dist/assets/character-player-sheet.png 是原版训练场 female.png 的
 *    **逐帧水平镜像**（tests/ 里逐帧比对 flip(female) 差值为 0），所以本作图集
 *    默认朝左，而不是上一版注释里写的「默认朝右」。
 *  - 原版 GameLiving.__dirChanged(): direction > 0（面向右）时 movie.scaleX = -1，
 *    direction < 0 时 = 1，即 scaleX = -direction。本作 actor.facing 与 direction
 *    同义：+1 面向右、−1 面向左（见 Match.syncFacingLocked）。
 *  - 因此视觉必须是 scaleX = -facing = ACTOR_VISUAL_FLIP * facing。
 *
 * 注意：这是**视觉翻转**，不是弹道方向。_drawAimGuide 的 direction、
 * fireLocked / muzzlePoint、net-client 枪口特效都用 +facing，不能乘这个常量，
 * 否则瞄准线与炮弹会跟着人物一起反过去。
 * 之前写成 +facing 时，玩家在左、敌人在右，人物却朝左（用户手机实拍可复现）；
 * 用 tests/facing_visual.mjs 做 A/B 渲染对照来锁定这个符号。
 */
const ACTOR_VISUAL_FLIP = -1;

// One shared timeline for the whole death presentation. 倒地 -> 墓碑落下成形 ->
// 灵魂升起 -> 停留一拍 -> 结算。main.js advances each actor's `tombAge` and only
// opens the result screen once every dead actor has passed `total`, so
// simultaneous deaths wait for both tombstones and settlement can never cover
// a half-built grave. Keep every phase length here — nowhere else.
const DEATH_STONE_SECONDS = 0.45 + 0.38 + 0.47;
export const DEATH_SEQUENCE = Object.freeze({
  collapse: 0.45,
  drop: 0.38,
  form: 0.47,
  soulDelay: DEATH_STONE_SECONDS,
  soulRise: 1.05,
  hold: 0.55,
  total: DEATH_STONE_SECONDS + 1.05 + 0.55,
});

function roundedRect(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function ellipseShadow(ctx, x, y, width, alpha = 0.26) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = '#0a2b3a';
  ctx.beginPath();
  ctx.ellipse(x, y + 2, width / 2, 9, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

// A plain 2D surface used for one-time asset baking. Kept local to the renderer
// so the baked sprites can be blitted with drawImage instead of rebuilding a
// gradient every frame (the same "bake once, reuse" idea as the reference game).
function makeSurface(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return canvas;
}

export class Renderer {
  constructor({ canvas, terrain, images }) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.terrain = terrain;
    this.images = images;
    this.width = 1;
    this.height = 1;
    this.dpr = 1;
    this.lastView = null;
    this.hintBoxes = [];
    this._skyGradient = null;
    this._skyGradientHeight = 0;
    this._overlayCanvas = null;
    this._glowSprite = null;
  }

  resize(width, height, dpr) {
    width = Math.max(1, width);
    height = Math.max(1, height);
    dpr = Math.max(0.1, Math.min(2, dpr || 1));
    if (this.width === width && this.height === height && this.dpr === dpr && this._overlayCanvas) return;
    this.width = width;
    this.height = height;
    // Sky gradient only depends on height; cache it instead of allocating a
    // fresh CanvasGradient every frame (that churn shows up on mobile GPUs).
    this._skyGradient = null;
    // Limit DPR on phones/tablets: a 4000 px world with chunk canvases does
    // not need 3× backing-store pixels.
    this.dpr = dpr;
    this.canvas.width = Math.round(this.width * this.dpr);
    this.canvas.height = Math.round(this.height * this.dpr);
    // Full-screen finish (vignette + bottom shade) and the muzzle glow are
    // static; bake them once per resize instead of rebuilding gradients in the
    // per-frame hot path. Redrawing here keeps them correct after a rotate.
    this._bakeOverlay();
    if (!this._glowSprite) this._bakeGlow();
  }

  _bakeOverlay() {
    const { width, height } = this;
    const surface = makeSurface(width, height);
    const ctx = surface.getContext('2d');
    const vignette = ctx.createRadialGradient(
      width / 2, height * 0.48, Math.min(width, height) * 0.2,
      width / 2, height * 0.48, Math.max(width, height) * 0.72,
    );
    vignette.addColorStop(0, 'rgba(8,38,52,0)');
    vignette.addColorStop(1, 'rgba(3,23,34,0.3)');
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, width, height);

    const bottom = ctx.createLinearGradient(0, height * 0.72, 0, height);
    bottom.addColorStop(0, 'rgba(3,24,35,0)');
    bottom.addColorStop(1, 'rgba(3,20,30,0.2)');
    ctx.fillStyle = bottom;
    ctx.fillRect(0, height * 0.72, width, height * 0.28);
    this._overlayCanvas = surface;
  }

  _bakeGlow() {
    const radius = 62;
    const size = radius * 2;
    const surface = makeSurface(size, size);
    const ctx = surface.getContext('2d');
    const glow = ctx.createRadialGradient(radius, radius, 4, radius, radius, radius);
    glow.addColorStop(0, 'rgba(255,255,235,0.9)');
    glow.addColorStop(1, 'rgba(255,255,235,0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(radius, radius, radius, 0, Math.PI * 2);
    ctx.fill();
    this._glowSprite = surface;
  }

  draw(game, view, reducedMotion = false) {
    const ctx = this.ctx;
    const { width, height, dpr } = this;
    this.lastView = view;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingEnabled = true;

    if (!this._skyGradient || this._skyGradientHeight !== height) {
      const sky = ctx.createLinearGradient(0, 0, 0, height);
      sky.addColorStop(0, '#8fd7ef');
      sky.addColorStop(0.52, '#b7dfe1');
      sky.addColorStop(1, '#edcda9');
      this._skyGradient = sky;
      this._skyGradientHeight = height;
    }
    ctx.fillStyle = this._skyGradient;
    ctx.fillRect(0, 0, width, height);

    const shake = game.effects.shake || 0;
    const t = game.visualTime ?? game.time;
    const sx = reducedMotion ? 0 : Math.sin(t * 91) * shake * 8;
    const sy = reducedMotion ? 0 : Math.cos(t * 73) * shake * 5;

    ctx.save();
    ctx.translate(view.left + sx, view.top + sy);
    ctx.scale(view.zoom, view.zoom);

    this._drawBackground(ctx, view);
    this._drawWind(ctx, game, view);
    this.terrain.draw(ctx, view);
    this.terrain.drawDead(ctx, view);
    this._drawAimGuide(ctx, game, view);

    game.actors.forEach((actor) => this._drawActor(ctx, game, actor));
    this._drawShots(ctx, game);
    this._drawMuzzle(ctx, game);
    this._drawHeal(ctx, game);
    this._drawParticles(ctx, game.effects.particles);
    this._drawBooms(ctx, game);
    this._drawTeleports(ctx, game);

    ctx.restore();

    this._drawActorLabels(ctx, game, view);
    this._drawShotRecords(ctx, game, view);
    this._drawFloats(ctx, game, view);
    this._drawOffscreenHints(ctx, game, view);
    this._drawScreenFinish(ctx, width, height, game);
  }

  _drawBackground(ctx, view) {
    const back = this.images.back;
    const tileW = back.naturalWidth || back.width;
    const tileH = back.naturalHeight || back.height;
    // Lower turn zoom can put the map edge on screen. Stretching the outermost
    // source column outward keeps the water/sky tone continuous instead of
    // exposing the flat sky gradient, which read as "unfinished" next to the
    // Atlantis artwork. A soft darkening veil hides the 1 px streak.
    const edgeH = Math.min(tileH, WORLD.height);
    const leftGap = Math.max(0, -view.worldLeft);
    if (leftGap > 0) {
      // Blur the stretched column so the artwork's horizontal bands do not
      // read as stripes on the exposed margin.
      ctx.save();
      ctx.filter = 'blur(14px)';
      ctx.drawImage(back, 0, 0, Math.max(2, Math.round(tileW * 0.02)), edgeH, view.worldLeft - 8, 0, leftGap + 16, edgeH);
      ctx.restore();
      const fade = ctx.createLinearGradient(view.worldLeft, 0, view.worldLeft + leftGap, 0);
      fade.addColorStop(0, 'rgba(2,18,28,0.04)');
      fade.addColorStop(1, 'rgba(2,18,28,0.62)');
      ctx.fillStyle = fade;
      ctx.fillRect(view.worldLeft, 0, leftGap, edgeH);
    }
    const worldRight = Math.min(WORLD.width, view.worldLeft + view.viewW + 2);
    const startIndex = Math.max(0, Math.floor(view.worldLeft / tileW));
    const endIndex = Math.min(Math.ceil(WORLD.width / tileW), Math.ceil(worldRight / tileW) + 1);
    for (let i = startIndex; i < endIndex; i += 1) {
      const x = i * tileW;
      if (x > worldRight || x + tileW < view.worldLeft - 2) continue;
      ctx.save();
      if (i % 2 === 1) {
        ctx.translate(x + tileW, 0);
        ctx.scale(-1, 1);
      } else {
        ctx.translate(x, 0);
      }
      ctx.drawImage(back, 0, 0, tileW, edgeH);
      ctx.restore();
    }
    const rightGap = Math.max(0, view.worldLeft + view.viewW - WORLD.width);
    if (rightGap > 0) {
      ctx.save();
      ctx.filter = 'blur(14px)';
      ctx.drawImage(back, tileW - Math.max(2, Math.round(tileW * 0.02)), 0, Math.max(2, Math.round(tileW * 0.02)), edgeH, WORLD.width - 8, 0, rightGap + 16, edgeH);
      ctx.restore();
      const fade = ctx.createLinearGradient(WORLD.width, 0, WORLD.width + rightGap, 0);
      fade.addColorStop(0, 'rgba(2,18,28,0.04)');
      fade.addColorStop(1, 'rgba(2,18,28,0.62)');
      ctx.fillStyle = fade;
      ctx.fillRect(WORLD.width, 0, rightGap, edgeH);
    }
    // A little deep-water/ground tone below the original image if a device
    // ever exposes the last few pixels at the bottom.
    if (tileH < WORLD.height) {
      ctx.fillStyle = '#7a5a3d';
      ctx.fillRect(view.worldLeft, tileH, Math.min(view.viewW, WORLD.width - view.worldLeft), WORLD.height - tileH);
    }
  }

  _drawWind(ctx, game, view) {
    const w = game.wind.value;
    const magnitude = Math.abs(w);
    const dir = Math.sign(w) || 1;
    const count = 14;
    const left = Math.max(0, view.worldLeft - 80);
    const right = Math.min(WORLD.width, view.worldLeft + view.viewW + 80);
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineWidth = 2;
    for (let i = 0; i < count; i += 1) {
      const speed = 8 + magnitude * 16;
      const span = Math.max(1, right - left + 180);
      const visualTime = game.visualTime ?? game.time;
      const x = left + ((i * 277 + visualTime * speed * dir) % span + span) % span;
      const y = 245 + (i % 7) * 83 + Math.sin(i * 2.1) * 22;
      const length = 20 + magnitude * 18 + (i % 3) * 5;
      ctx.globalAlpha = 0.07 + Math.min(0.1, magnitude * 0.026);
      ctx.strokeStyle = '#ffffff';
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.quadraticCurveTo(x + length * 0.5 * dir, y - 7, x + length * dir, y);
      ctx.stroke();
    }
    ctx.restore();
  }

  // SOURCE: PrepareShootAction.doPrepareToShootAction() → ShootBombAction.prepare()
  // 原版从 SHOWTHROWS（举臂准备）直接切到 THROWS（抡臂扔出），中间不回 STAND。
  // 重制版走网络同步：客户端 releaseCharge() 本地立刻把 charging 置 false，
  // 但 fireTimer 要等服务端快照回传，这一个 RTT 空档里 _frameForActor 会掉回
  // stand、_weaponVisible 会隐藏武器，表现为「扔之前抖一下 / 武器闪一下」。
  // net-client 已有 _releaseAt 本地时间戳（_applyState 用它保持 350ms 松手态），
  // 这里复用同一窗口把准备姿态和武器撑住，直到 fireTimer 接管，衔接原版动作。
  _releaseHolding(game, actor) {
    if (actor.index !== 0) return false;
    if (game.charging || (actor.fireTimer || 0) > 0) return false;
    const releaseAt = game._releaseAt || 0;
    return releaseAt > 0 && performance.now() < releaseAt + 350;
  }

  _weaponVisible(game, actor) {
    if (!actor.alive) return false;
    if ((actor.fireTimer || 0) > 0) return true;
    if (actor.index === 0) return !!game.charging || this._releaseHolding(game, actor);
    return game.turn === 1 && ['enemy_think', 'enemy_aim'].includes(game.phase);
  }

  poseForActor(game, actor) {
    const appliance = this._appliancePose(game, actor);
    return {
      frame: this._frameForActor(game, actor),
      weaponVisible: this._weaponVisible(game, actor),
      holdStyle: this._holdStyle(game, actor),
      weapon: this._weaponPose(game, actor),
      // 不把 HTMLImageElement 塞进测试快照，避免 Puppeteer 序列化失败。
      appliance: appliance ? { pic: appliance.pic, frame: appliance.frame, phase: appliance.phase } : null,
    };
  }

  // 黑白家电专用：按当前武器 TemplateID 查到的原版战斗背层。
  // 返回 null 表示这不是黑白家电（或素材缺失），渲染层维持原有投掷逻辑。
  // 帧序：待机/瞄准/蓄力 → carry(0)；松手 → SHOWTHROWS → THROWS →
  // HIDETHROWS；收招 → 回到 carry。蓄力期间绝不隐藏、绝不提前播投掷。
  _appliancePose(game, actor) {
    const local = WEAPON_DEFS[actor.weapon] || null;
    const runtime = this._weaponDef(game, actor) || local;
    if ((local?.family || runtime?.family) !== 'stelevision') return null;
    const templateId = runtime?.originalTemplateId ?? runtime?.templateId
      ?? local?.originalTemplateId ?? local?.templateId;
    const pic = appliancePicForTemplate(templateId) || local?.armPic || null;
    if (!pic) return null;
    const sheet = this.images.applianceBack?.[pic] || this.images.arms?.[actor.weapon]?.[1];
    if (!sheet) return null;

    let frame = APPLIANCE_FRAMES.carry;
    let phase = 'carry';
    if ((actor.fireTimer || 0) > 0) {
      const p = clamp(1 - actor.fireTimer / FIRE_ANIM_SECONDS, 0, 0.999);
      if (p >= 0.8) {
        frame = APPLIANCE_FRAMES.hideThrows;
        phase = 'hidethrows';
      } else {
        frame = APPLIANCE_FRAMES.throws[
          Math.floor(p / 0.8 * APPLIANCE_FRAMES.throws.length)
        ];
        phase = 'throws';
      }
    } else if (this._releaseHolding(game, actor)) {
      const elapsed = performance.now() - (game._releaseAt || 0);
      const p = clamp(elapsed / (APPLIANCE_RELEASE_SECONDS * 1000), 0, 0.999);
      frame = APPLIANCE_FRAMES.showThrows[
        Math.floor(p * APPLIANCE_FRAMES.showThrows.length)
      ];
      phase = 'showthrows';
    }
    return { pic, frame, phase, sheet };
  }

  // 持握武器的几何（人物局部坐标，x 向人物正面为正，y 向上为负）。
  // 投掷类武器：准备阶段挂在人物后肩上方（x 为负、y 在头部高度），
  // 出手时从后肩甩到脱手位置（炮口），之后脱离人物交给炮弹实体。
  _weaponPose(game, actor) {
    const style = this._holdStyle(game, actor);
    if (style !== 'throw') {
      const grip = weaponGripPoint(
        { ...actor, x: actor.renderX ?? actor.x, y: actor.renderY ?? actor.y, slope: actor.falling ? 0 : actor.slope },
        Math.sign(actor.facing) || 1,
        COMBAT,
      );
      return { style, visible: this._weaponVisible(game, actor), x: grip.x, y: grip.y, local: true };
    }
    const firing = (actor.fireTimer || 0) > 0;
    const fireProgress = firing ? clamp(1 - actor.fireTimer / FIRE_ANIM_SECONDS, 0, 1) : 0;
    if (firing && fireProgress > COMBAT.weaponReleaseRatio) {
      return { style, visible: false, released: true, x: 0, y: 0, local: true };
    }
    const swing = firing ? clamp(fireProgress / COMBAT.weaponReleaseRatio, 0, 1) : 0;
    const eased = swing * swing * (3 - 2 * swing);
    const aim = actor.index === 0 ? game.angle : (actor.aimAngle || game.enemyAimAngle || 45);
    const rad = aim * Math.PI / 180;
    // 脱手位置 = 炮口（炮弹生成点）在人物局部坐标里的位置。
    const releaseX = COMBAT.weaponGripX + COMBAT.weaponBarrelLength * Math.cos(rad);
    const releaseY = COMBAT.weaponGripY - COMBAT.weaponBarrelLength * Math.sin(rad);
    return {
      style,
      visible: this._weaponVisible(game, actor),
      released: false,
      swing,
      x: COMBAT.weaponBackX + (releaseX - COMBAT.weaponBackX) * eased,
      y: COMBAT.weaponBackY + (releaseY - COMBAT.weaponBackY) * eased,
      local: true,
    };
  }

  // 武器定义查找：本地引擎快照里 `weapons` 是完整 WEAPON_DEFS（含 actionType），
  // 服务端房间态里同一个字段是实例列表（id = 实例 id），因此三种匹配都要兜底，
  // 最后回落到本地 WEAPON_DEFS，保证战斗中的动作判断永远有 ActionType。
  _weaponDef(game, actor) {
    const id = actor.weapon;
    if (!id) return null;
    const list = game?.weapons;
    if (Array.isArray(list)) {
      const hit = list.find((w) => w && w.id === id) || list.find((w) => w && w.weaponId === id);
      if (hit) return hit;
    }
    return WEAPON_DEFS[id] || null;
  }

  // SOURCE: PrepareShootAction.doPrepareToShootAction() —
  //   _actionType = ball.ActionType == 0 ? GameCharacter.SHOWTHROWS
  //                                       : GameCharacter.SHOWGUN;
  // 枪炮类（弓箭/AK/黄金枪/轰天/雷霆/马桶）开火举枪 SHOWGUN，武器举在身前；
  // 投掷类（司马砸缸 / 极·黑白家电）开火抡臂
  // SHOWTHROWS/THROWS，武器挂在人物后肩上方。
  // POW 大招按 Special 弹自己的 ActionType（数据上与普通弹一致）。
  _actionType(game, actor) {
    const def = this._weaponDef(game, actor);
    if (!def) return null;
    const pow = !!(game.shot && game.shot.owner === actor.index && game.shot.pow);
    const actionType = pow ? def.specialActionType : def.actionType;
    return Number.isFinite(actionType) ? actionType : null;
  }

  // 'throw' = 投掷类（武器在身后），'gun' = 枪炮类（武器在身前随准星）。
  _holdStyle(game, actor) {
    const actionType = this._actionType(game, actor);
    if (actionType === null) return 'gun';
    return actionType === 0 ? 'throw' : 'gun';
  }

  // SOURCE: ShootBombAction.prepare() — ActionType 0 播 THROWS(31..35)，
  // 1 播 SHOT(22,23,26,27)。原版出手动作与准备动作（SHOWTHROWS/SHOWGUN）
  // 是两组不同的帧。
  _fireFrames(game, actor) {
    const actionType = this._actionType(game, actor);
    if (actionType === null) return ACTOR_FRAMES.shot;
    return actionType === 0 ? ACTOR_FRAMES.throws : ACTOR_FRAMES.showgun;
  }

  // 准备阶段（蓄力 / 敌方瞄准）的动作帧。
  _prepareFrames(game, actor) {
    return this._holdStyle(game, actor) === 'throw'
      ? ACTOR_FRAMES.showthrows
      : ACTOR_FRAMES.show;
  }

  _frameForActor(game, actor) {
    if ((actor.hurtTimer || 0) > 0) {
      const progress = clamp(1 - actor.hurtTimer / HURT_ANIM_SECONDS, 0, 0.999);
      return ACTOR_FRAMES.hit[Math.floor(progress * ACTOR_FRAMES.hit.length)];
    }
    if ((actor.fireTimer || 0) > 0) {
      const progress = clamp(1 - actor.fireTimer / FIRE_ANIM_SECONDS, 0, 0.999);
      const frames = this._fireFrames(game, actor);
      return frames[Math.floor(progress * frames.length)];
    }
    // SOURCE: PrepareShootAction plays SHOWGUN / SHOWTHROWS while the weapon is
    // raised — 投掷类武器此刻挂在人物后肩上方，人物做的是准备投掷的动作。
    // 玩家蓄力用 chargeElapsed 驱动，单调推进后停在最后一帧，不会循环挥臂。
    // 蓄力判断必须先于走路判断：按住发射键蓄力的同时哪怕 moveDir 尚未清零、
    // 走路帧残留非零，人物也必须停在「准备投掷」姿态，否则会在举臂与迈步
    // 之间来回跳（「扔武器前乱动」）。
    if (actor.index === 0 && game.charging) {
      const progress = clamp((game.chargeElapsed || 0) / 0.16, 0, 0.999);
      const frames = this._prepareFrames(game, actor);
      return frames[Math.floor(progress * frames.length)];
    }
    // 松手到 fireTimer 到位之间的网络空档：本地 charging 已 false、服务端
    // 出手帧还没回来。原版 SHOWTHROWS→THROWS 连续衔接不回 STAND，这里保持
    // 准备末帧（举臂），避免人物先趴回 0 再弹回 34 的「扔之前乱动」。
    if (this._releaseHolding(game, actor)) {
      const frames = this._prepareFrames(game, actor);
      return frames[frames.length - 1];
    }
    if (actor.walkDirection) {
      const phase = actor.walkPhase ?? actor.walkTime ?? 0;
      return ACTOR_FRAMES.walk[Math.floor(phase * 7.2) % ACTOR_FRAMES.walk.length];
    }
    // 敌方在 enemy_think / enemy_aim 阶段武器可见，但人物身体必须保持待机：
    // 武器由 _drawThrownWeapon 单独叠加在后肩，人物无需做投掷挥臂动作。
    // 原版 AI 的 SHOWTHROWS 是「举臂准备」的静止姿态，而非循环挥臂，
    // 因此这里直接落到下方待机分支，避免持续播放 show/showthrows 挥出帧。
    // SOURCE: GameCharacter.as STAND includes 0,6,7,8,9,10, but frames 6/7
    // throw the head back and read as a reaction, not idle. Loop the calm
    // forward-facing frames instead; frame 0 has the weapon stowed on the back.
    const t = game.visualTime ?? game.time ?? 0;
    const index = Math.floor(t * 5 + actor.index * 2) % ACTOR_FRAMES.stand.length;
    return ACTOR_FRAMES.stand[index];
  }

  // SOURCE: GamePlayer death handler creates a TombView at the death spot and
  // lifts the player to y-70 in the SOUL/SOUL_MOVE state; GhostMoveAction then
  // drifts the soul upward. Here the whole presentation is a single timeline
  // driven by `actor.tombAge` (stamped by main.js from DEATH_SEQUENCE):
  //   倒地 -> 墓碑落下并刻好 -> 灵魂升起 -> 停留一拍.
  // Nothing loops and nothing depends on wall-clock time, so the animation is
  // deterministic and the settlement gate can measure exactly when it ends.
  _drawTombAndSoul(ctx, game, actor, x, y) {
    const D = DEATH_SEQUENCE;
    const age = Math.max(0, Number.isFinite(actor.tombAge) ? actor.tombAge : 0);
    const stoneStart = D.collapse;
    const landed = stoneStart + D.drop;
    const direction = Math.sign(actor.facing) || 1;

    // 1) 倒地: the body topples around its feet and settles before the stone.
    if (age < stoneStart) {
      const p = clamp(age / D.collapse, 0, 1);
      const ease = p * p * (3 - 2 * p);
      const scale = COMBAT.characterScale;
      const frame = ACTOR_FRAMES.hit[ACTOR_FRAMES.hit.length - 1];
      const sheet = actor.index === 0 ? this.images.playerSheet : this.images.enemySheet;
      ellipseShadow(ctx, x, y, 82, 0.24 - ease * 0.07);
      ctx.save();
      ctx.globalAlpha = 1 - ease * 0.4;
      ctx.translate(x + direction * ease * 12, y - ease * 5);
      ctx.rotate(direction * ease * 1.3);
      // 死亡倒地也必须用同一个视觉翻转，否则阵亡瞬间人物会突然镜像回来。
      ctx.scale(ACTOR_VISUAL_FLIP * direction * scale, scale);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(
        sheet,
        (frame % 13) * COMBAT.characterFrameWidth,
        Math.floor(frame / 13) * COMBAT.characterFrameHeight,
        COMBAT.characterFrameWidth, COMBAT.characterFrameHeight,
        -COMBAT.characterFrameWidth / 2, -COMBAT.characterAnchorY,
        COMBAT.characterFrameWidth, COMBAT.characterFrameHeight,
      );
      ctx.restore();
      return;
    }

    const dropP = clamp((age - stoneStart) / D.drop, 0, 1);
    const dropEase = 1 - Math.pow(1 - dropP, 3);
    const sinceLand = age - landed;
    // A single damped hop when the stone hits the ground; purely decorative.
    const bounce = sinceLand > 0 && sinceLand < 0.24
      ? Math.sin((sinceLand / 0.24) * Math.PI) * 9 * (1 - sinceLand / 0.24)
      : 0;
    const formP = clamp(sinceLand / D.form, 0, 1);
    const moundP = clamp(age / landed, 0, 1);

    ctx.save();
    ctx.translate(x, y);

    // 2) 墓碑: soil mound rises while the stone falls from above.
    ctx.fillStyle = 'rgba(6,20,28,0.32)';
    ctx.beginPath();
    ctx.ellipse(0, 2, 32 + 4 * moundP, 8, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#5b4632';
    ctx.beginPath();
    ctx.ellipse(0, 2, 26 + 6 * moundP, 6 + 4 * moundP, 0, 0, Math.PI * 2);
    ctx.fill();

    // Dust ring kicked up by the landing.
    if (sinceLand >= 0 && sinceLand < 0.5) {
      const dp = sinceLand / 0.5;
      ctx.save();
      ctx.globalAlpha = (1 - dp) * 0.5;
      ctx.strokeStyle = 'rgba(214,232,214,0.9)';
      ctx.lineWidth = 1 + 3 * (1 - dp);
      ctx.beginPath();
      ctx.ellipse(0, 1, 22 + dp * 48, 6 + dp * 12, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    ctx.save();
    ctx.translate(0, -(1 - dropEase) * 84 + bounce);
    ctx.globalAlpha = clamp(dropP * 4, 0, 1);
    // stone slab
    ctx.fillStyle = '#7d8a8f';
    ctx.strokeStyle = '#3c4a50';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-18, 0);
    ctx.lineTo(-18, -30);
    ctx.arc(0, -30, 18, Math.PI, 0);
    ctx.lineTo(18, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    // bevel highlight reveals as the stone settles
    if (formP > 0) {
      ctx.save();
      ctx.globalAlpha *= formP;
      ctx.fillStyle = 'rgba(255,255,255,0.16)';
      ctx.beginPath();
      ctx.moveTo(-14, -2);
      ctx.lineTo(-14, -30);
      ctx.arc(-2, -30, 12, Math.PI, 0);
      ctx.lineTo(10, -6);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
      // carved cross, engraved from the centre outwards
      const cross = 0.25 + formP * 0.75;
      ctx.strokeStyle = '#e9f2f4';
      ctx.lineWidth = 3.4;
      ctx.beginPath();
      ctx.moveTo(0, -39); ctx.lineTo(0, -39 + 21 * cross);
      ctx.moveTo(-8 * cross, -32); ctx.lineTo(8 * cross, -32);
      ctx.stroke();
    }
    ctx.restore();

    // Engraving glint right before the soul leaves the body.
    if (age >= D.soulDelay - 0.3 && age < D.soulDelay + 0.15) {
      const gp = clamp((age - (D.soulDelay - 0.3)) / 0.45, 0, 1);
      ctx.save();
      ctx.globalAlpha = Math.sin(gp * Math.PI) * 0.8;
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = 'rgba(220,250,255,0.95)';
      ctx.lineWidth = 1.6;
      const s = 3 + gp * 7;
      ctx.beginPath();
      ctx.moveTo(-s, -32); ctx.lineTo(s, -32);
      ctx.moveTo(0, -32 - s); ctx.lineTo(0, -32 + s);
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();

    // 3) 灵魂: rises once after the stone is complete, then fades. The hold
    // phase (last `hold` seconds) is the quiet beat before settlement.
    if (age < D.soulDelay) return;
    const pS = clamp((age - D.soulDelay) / D.soulRise, 0, 1);
    const riseEase = 1 - Math.pow(1 - pS, 2);
    const rise = 26 + riseEase * 108;
    const sway = Math.sin(pS * Math.PI * 2 + actor.index) * 5;
    const fadeOut = clamp((pS - 0.7) / 0.3, 0, 1);
    const alpha = Math.min(1, pS / 0.15) * (1 - fadeOut);
    if (alpha <= 0.002) return;
    ctx.save();
    ctx.globalAlpha = Math.max(0, alpha) * 0.55;
    ctx.globalCompositeOperation = 'lighter';
    ctx.translate(x + sway, y - rise);
    // halo
    const halo = ctx.createRadialGradient(0, -18, 4, 0, -18, 40);
    halo.addColorStop(0, 'rgba(180,240,255,0.55)');
    halo.addColorStop(1, 'rgba(180,240,255,0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(0, -18, 40, 0, Math.PI * 2);
    ctx.fill();
    // ghost body (rounded head + tapered tail)
    ctx.fillStyle = 'rgba(198,244,255,0.85)';
    ctx.beginPath();
    ctx.arc(0, -30, 12, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(-12, -26);
    ctx.quadraticCurveTo(-16, 4, -6, 12);
    ctx.quadraticCurveTo(0, 4, 4, 12);
    ctx.quadraticCurveTo(12, 6, 12, -26);
    ctx.closePath();
    ctx.fill();
    // eyes
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = 'rgba(30,80,110,0.85)';
    ctx.beginPath(); ctx.arc(-4.5, -31, 2, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(4.5, -31, 2, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  _drawActor(ctx, game, actor) {
    const x = actor.renderX ?? actor.x;
    const y = actor.renderY ?? actor.y;
    if (!actor.alive) {
      this._drawTombAndSoul(ctx, game, actor, x, y);
      return;
    }
    const opponent = game.actors[1 - actor.index];
    // 弹道/瞄准/枪口只认引擎权威的 actor.facing（±1 = 面向对手），由
    // Match.syncFacingLocked() 每帧从双方位置派生，开火瞬间不会突然镜像。
    // 但原版左右键同时承担转身与移动：爬行走位时头和身体必须跟着移动方向。
    // 本作左右键只移动，所以视觉方向在 walkDirection 非零时取移动方向，
    // 站定后恢复面向对手；_drawAimGuide / muzzlePoint 仍用 actor.facing，
    // 不受这里的视觉翻转影响。
    const facing = Math.sign(actor.facing) || Math.sign(opponent.x - actor.x) || 1;
    const direction = actor.walkDirection ? Math.sign(actor.walkDirection) : facing;
    const theme = actor.index === 0 ? COLORS.player : COLORS.enemy;
    const aim = actor.index === 0 ? game.angle : (actor.aimAngle || game.enemyAimAngle || 45);
    const slope = actor.falling ? 0 : (actor.slope || 0) * Math.PI / 180;
    const visualTime = game.visualTime ?? game.time ?? 0;
    const walkPhase = actor.walkPhase ?? actor.walkTime ?? 0;
    const walkWave = actor.walkDirection ? Math.sin(walkPhase * 7.2) : 0;
    const bob = actor.walkDirection
      ? Math.abs(walkWave) * 2.2
      : Math.sin(visualTime * 2.1 + actor.index * 1.7) * 0.7;
    // A short backward kick while the SHOT frames play; it decays before the
    // next turn so the prone sprite never drifts away from its terrain anchor.
    const fireProgress = (actor.fireTimer || 0) > 0
      ? clamp(1 - actor.fireTimer / FIRE_ANIM_SECONDS, 0, 1)
      : 1;
    const recoil = (actor.fireTimer || 0) > 0
      ? -direction * Math.sin(Math.min(1, fireProgress * 2.2) * Math.PI) * 5
      : 0;
    const visualX = x + recoil;
    const visualY = y + bob;
    const scale = COMBAT.characterScale;
    const frame = this._frameForActor(game, actor);
    const sx = (frame % 13) * COMBAT.characterFrameWidth;
    const sy = Math.floor(frame / 13) * COMBAT.characterFrameHeight;
    const shadowW = 82 + Math.abs(walkWave) * 8;

    if (actor.grounded !== false && !actor.falling) {
      ctx.save();
      ctx.translate(x, y + 1);
      ctx.rotate(slope);
      ellipseShadow(ctx, 0, 0, shadowW, actor.alive ? 0.28 : 0.12);
      ctx.restore();
    }

    ctx.save();
    ctx.globalAlpha = actor.alive ? 1 : 0.35;

    const weaponVisible = actor.alive && this._weaponVisible(game, actor);
    const holdStyle = this._holdStyle(game, actor);
    const appliance = this._appliancePose(game, actor);

    // SOURCE: PrepareShootAction / ShootBombAction — 投掷类（ActionType 0）
    // 蓄力时武器挂在 GameCharacter.weaponX/Y（左后肩上方），出手时随 THROWS
    // 动作从后肩抡到炮口再脱手。黑白家电改用原版 arm/<Pic>/1/1/game.png
    // 背层逐帧（含 SHOWTHROWS→THROWS→HIDETHROWS），不再叠 shootMovie 的
    // 红色替代帧；司马砸缸等其他投掷武器维持原来的武器 MovieClip 逻辑。
    if (weaponVisible && holdStyle === 'throw' && !appliance) {
      this._drawThrownWeapon(ctx, game, actor, visualX, visualY, direction, slope, aim);
    }

    // 原版战斗背层是「纯武器」贴图集，与人物同坐标、同缩放、同水平翻转，
    // 不随瞄准角度单独旋转。必须先画武器、再画人物，才能压出「背在身后」。
    if (appliance) {
      this._drawApplianceBack(ctx, appliance, visualX, visualY, slope, walkWave, direction);
    }

    // Prone combat avatar from the original 3×13 GameCharacter sheet. The
    // STAND frames already contain the stowed weapon on the back.
    ctx.save();
    ctx.translate(visualX, visualY);
    ctx.rotate(slope + walkWave * 0.012);
    // scaleX = -facing：本作图集默认朝左，面向右侧对手时必须水平翻转。
    // 详见 ACTOR_VISUAL_FLIP 注释；人物与 _drawHeldSheet 的持武图集共用该符号，
    // 否则武器会挂到与身体相反的一侧（GamePlayer: weaponMovie.scaleX = body.scaleX）。
    ctx.scale(ACTOR_VISUAL_FLIP * direction, 1);
    ctx.scale(scale, scale);
    ctx.imageSmoothingEnabled = false;
    const sheet = actor.index === 0 ? this.images.playerSheet : this.images.enemySheet;
    ctx.drawImage(
      sheet,
      sx, sy, COMBAT.characterFrameWidth, COMBAT.characterFrameHeight,
      -COMBAT.characterFrameWidth / 2, -COMBAT.characterAnchorY,
      COMBAT.characterFrameWidth, COMBAT.characterFrameHeight,
    );
    ctx.restore();

    // SOURCE: GamePlayer adds weaponMovie after the body, so the held weapon is
    // in front. It is only visible for SHOWGUN/SHOT, never during STAND.
    if (weaponVisible && holdStyle === 'gun') {
      this._drawHeldSheet(ctx, actor, frame, visualX, visualY, slope, direction, walkWave);
    }

    if (actor.flash > 0 && this._glowSprite) {
      ctx.save();
      ctx.globalAlpha = Math.min(0.45, actor.flash * 0.5);
      ctx.globalCompositeOperation = 'lighter';
      ctx.drawImage(this._glowSprite, visualX - 62, visualY - 32 - 62, 124, 124);
      ctx.restore();
    }

    if (game.charging && actor.index === 0) {
      const pct = game.force / PHYSICS.forceMax;
      ctx.save();
      ctx.globalAlpha = 0.24 + Math.sin(visualTime * 12) * 0.06;
      ctx.strokeStyle = theme;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(visualX, visualY - 38, 58 + pct * 24, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    ctx.restore();
  }

  // SOURCE: GamePlayer.set weaponMovie / GameCharacter.as
  //   武器本体 MovieClip = createShootMovieMovie(ballId) 内部的 fla._<形态>_5，
  //   挂点 weaponX/Y=-62/-83（人物左后肩），随 body.scaleX 水平翻转。
  //   PrepareShootAction 播 "start"（蓄力举臂）、ShootBombAction 播 "shot"
  //   （甩出电花）再生成 SimpleBomb、收尾 "end"。
  // 战斗素材与 UI 图标严格分离：arm/Stelevision*/1/icon.png 是武器栏紫底卡片，
  // 只留在 HUD；这里一律用原版 fla._<形态>_5 的逐帧图（images.weaponMovies）。
  // 找不到帧就直接不画（报缺），绝不回退到卡片或别的武器图标。
  _weaponMovieKey(game, actor) {
    const pow = actor.index === 0
      ? !!game.powSelected || !!(game.shot && game.shot.owner === 0 && game.shot.pow)
      : !!(game.shot && game.shot.owner === actor.index && game.shot.pow);
    return pow ? `${actor.weapon}::pow` : actor.weapon;
  }

  // 用原版 arm/<Pic>/1/1/game.png 的一整格（114×95，含透明边距）绘制背层。
  // 变换与人物完全一致：同一 visualX/Y、同一 slope + walkWave、同一
  // ACTOR_VISUAL_FLIP * direction 水平翻转、同一 characterScale；没有瞄准角
  // 旋转、没有额外锚点补偿，因此家电会跟着人物翻面而不是跟着炮口转。
  _drawApplianceBack(ctx, appliance, visualX, visualY, slope, walkWave, direction) {
    const { sheet, frame } = appliance;
    const sx = (frame % 13) * COMBAT.characterFrameWidth;
    const sy = Math.floor(frame / 13) * COMBAT.characterFrameHeight;
    ctx.save();
    ctx.translate(visualX, visualY);
    ctx.rotate(slope + walkWave * 0.012);
    ctx.scale(ACTOR_VISUAL_FLIP * direction, 1);
    ctx.scale(COMBAT.characterScale, COMBAT.characterScale);
    ctx.imageSmoothingEnabled = false;
    ctx.globalAlpha = 0.98;
    ctx.drawImage(
      sheet,
      sx, sy, COMBAT.characterFrameWidth, COMBAT.characterFrameHeight,
      -COMBAT.characterFrameWidth / 2, -COMBAT.characterAnchorY,
      COMBAT.characterFrameWidth, COMBAT.characterFrameHeight,
    );
    ctx.restore();
  }

  _drawThrownWeapon(ctx, game, actor, visualX, visualY, direction, slope, aim) {
    const wm = this.images.weaponMovies?.[this._weaponMovieKey(game, actor)];
    if (!wm?.frames?.length) return;
    const frames = wm.frames;
    const shot = wm.shot ?? 3;
    const end = wm.end ?? frames.length - 1;

    const pose = this._weaponPose(game, actor);
    if (!pose.visible || pose.released) return;

    const eased = pose.swing * pose.swing * (3 - 2 * pose.swing);
    // 蓄力（swing=0）：停在 shot 标签帧 f004——武器本体最清晰、举臂待投。
    // 出手（swing>0）：从 shot 帧向 end 帧推进（end 起是残影/空帧，不含武器
    // 本体，交给已有的炮弹实体），所以只在 [shot, end-1] 之间选帧。
    const idx = Math.min(end - 1, shot + Math.floor(eased * Math.max(1, end - shot - 1)));
    const weaponImage = frames[Math.max(0, Math.min(frames.length - 1, idx))];
    if (!weaponImage) return;

    // 蓄力时武器后仰（准备投掷），脱手时转到发射方向。
    const carryAngle = COMBAT.weaponCarryAngle;
    const releaseAngle = -(aim - COMBAT.weaponArtAngle) * Math.PI / 180;
    const rot = carryAngle + (releaseAngle - carryAngle) * eased;

    const natW = weaponImage.naturalWidth || weaponImage.width || 117;
    const natH = weaponImage.naturalHeight || weaponImage.height || 97;
    ctx.save();
    ctx.translate(visualX, visualY);
    ctx.rotate(slope);
    // 这里用 direction（不是 ACTOR_VISUAL_FLIP*direction）：_weaponPose 的
    // 局部 x 以「人物正面为正」，weaponBackX=-46 表示背后；朝右(direction=1)
    // 时 scale=+1 让 -46 落在屏幕左侧=人物背后（与人物翻转同步）。
    ctx.scale(direction, 1);
    ctx.scale(COMBAT.characterScale, COMBAT.characterScale);
    ctx.translate(pose.x, pose.y);
    ctx.rotate(rot);
    ctx.imageSmoothingEnabled = false;
    ctx.globalAlpha = 0.98;
    // 原版 fla._<形态>_5 的注册点是 PNG 左上角（GamePlayer 把 weaponMovie.x/y
    // 设为 weaponX/Y=-62/-83，武器像素在该注册点右下 bbox 9..54/33..82）。
    // 因此按注册点对齐（左上角）挂到 pose 锚点，而不是整图中心对齐——中心
    // 对齐会把武器本体推到锚点外侧约半个画布，看起来「飘在头顶」。按原始
    // 像素尺寸绘制（117×97，司马砸缸 14 帧态尺寸略有不同）。
    ctx.drawImage(weaponImage, 0, 0, natW, natH);
    ctx.restore();
  }

  // SOURCE: arm/<Pic>/1/<dir>/game.png —— 原版把「角色 + 手持武器」导出成
  // 与人物图集完全同构的 13×3 × 114×95 贴图集，武器帧与人物帧一一对齐。
  // 因此这里不再自己算武器锚点/旋转，而是用与身体完全相同的变换绘制同一
  // 帧索引：注册点天然正确，1/0 与 1/1 两套朝向也都按原版选择。
  _drawHeldSheet(ctx, actor, frame, visualX, visualY, slope, direction, walkWave = 0) {
    const arms = this.images.arms?.[actor.weapon];
    if (!arms) return false;
    // 原版 arm/<Pic>/1/0/game.png 对这两个家族是空壳（1/1 才有持武器像素），
    // 所以不能按朝向各取一张：优先用有内容的那张，另一朝向靠 scale(direction)
    // 镜像，保证武器与人物始终同向、同帧对齐。
    const sheet = arms[1] || arms[0];
    if (!sheet) return false;
    const sx = (frame % 13) * COMBAT.characterFrameWidth;
    const sy = Math.floor(frame / 13) * COMBAT.characterFrameHeight;
    ctx.save();
    ctx.translate(visualX, visualY);
    ctx.rotate(slope + walkWave * 0.012);
    // 与身体完全相同的水平翻转（GamePlayer: weaponMovie.scaleX = body.scaleX）。
    ctx.scale(ACTOR_VISUAL_FLIP * direction, 1);
    ctx.scale(COMBAT.characterScale, COMBAT.characterScale);
    ctx.imageSmoothingEnabled = false;
    ctx.globalAlpha = 0.98;
    ctx.drawImage(
      sheet,
      sx, sy, COMBAT.characterFrameWidth, COMBAT.characterFrameHeight,
      -COMBAT.characterFrameWidth / 2, -COMBAT.characterAnchorY,
      COMBAT.characterFrameWidth, COMBAT.characterFrameHeight,
    );
    ctx.restore();
    return true;
  }

  _drawActorLabels(ctx, game, view) {
    const width = this.width;
    const labelWidth = clamp(width * 0.14, 72, 104);
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const actor of game.actors) {
      const projected = projectPoint(view, actor.renderX ?? actor.x, (actor.renderY ?? actor.y) - 112);
      if (projected.x < -labelWidth || projected.x > width + labelWidth) continue;
      if (projected.y < -40 || projected.y > this.height + 30) continue;
      const x = clamp(projected.x, labelWidth / 2 + 8, width - labelWidth / 2 - 8);
      const barY = clamp(projected.y, 54, this.height - 112);
      const theme = actor.index === 0 ? COLORS.player : COLORS.enemy;
      const isActive = game.turn === actor.index
        && ['player', 'enemy_move', 'enemy_think', 'enemy_aim'].includes(game.phase);
      const hpRatio = clamp(actor.hp / actor.maxHp, 0, 1);

      if (isActive && actor.alive) {
        const bounce = Math.sin(game.time * 5) * 3;
        ctx.save();
        ctx.translate(x, barY - 28 + bounce);
        ctx.fillStyle = theme;
        ctx.strokeStyle = 'rgba(4,25,34,0.5)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(-7, 0);
        ctx.lineTo(7, 0);
        ctx.lineTo(0, 8);
        ctx.closePath();
        ctx.stroke();
        ctx.fill();
        ctx.restore();
      }

      ctx.font = '800 10px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(3,24,34,0.82)';
      ctx.strokeText(actor.name, x, barY);
      ctx.fillStyle = actor.alive ? '#f6feff' : '#9fb5bd';
      ctx.fillText(actor.name, x, barY);

      ctx.fillStyle = 'rgba(3,24,34,0.66)';
      roundedRect(ctx, x - labelWidth / 2 - 2, barY + 6, labelWidth + 4, 7, 3.5);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.18)';
      roundedRect(ctx, x - labelWidth / 2, barY + 8, labelWidth, 3, 1.5);
      ctx.fill();
      if (hpRatio > 0) {
        ctx.fillStyle = theme;
        roundedRect(ctx, x - labelWidth / 2, barY + 8, labelWidth * hpRatio, 3, 1.5);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  _drawAimGuide(ctx, game, view) {
    if (!game || game.phase !== 'player' || game.shot || game.player?.falling) return;
    const actor = game.player;
    const visualActor = {
      ...actor,
      x: actor.renderX ?? actor.x,
      y: actor.renderY ?? actor.y,
    };
    // 与人物共用同一个 facing：瞄准线、炮口与弹道方向永远一致。
    const direction = Math.sign(actor.facing) || Math.sign(game.enemy.x - actor.x) || 1;
    const angle = game.angle * Math.PI / 180;
    const muzzle = muzzlePoint(visualActor, game.angle, direction);
    const screenLength = game.charging ? 58 : 44;
    const length = screenLength / view.zoom;
    const wedge = 6.5 * Math.PI / 180;
    const x0 = muzzle.x;
    const y0 = muzzle.y;
    const x1 = x0 + direction * Math.cos(angle) * length;
    const y1 = y0 - Math.sin(angle) * length;
    const wx1 = x0 + direction * Math.cos(angle - wedge) * (length * 0.46);
    const wy1 = y0 - Math.sin(angle - wedge) * (length * 0.46);
    const wx2 = x0 + direction * Math.cos(angle + wedge) * (length * 0.46);
    const wy2 = y0 - Math.sin(angle + wedge) * (length * 0.46);

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = 'rgba(255,210,106,0.13)';
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(wx1, wy1);
    ctx.lineTo(wx2, wy2);
    ctx.closePath();
    ctx.fill();
    ctx.globalCompositeOperation = 'source-over';
    ctx.strokeStyle = 'rgba(255,226,148,0.9)';
    ctx.lineWidth = 2.1 / view.zoom;
    ctx.setLineDash([5 / view.zoom, 5 / view.zoom]);
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(255,236,178,0.95)';
    ctx.beginPath();
    ctx.arc(x1, y1, 2.6 / view.zoom, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  _drawShots(ctx, game) {
    const shots = game.shots?.length ? game.shots : (game.shot ? [game.shot] : []);
    for (const shot of shots) {
      if (!shot?.alive) continue;
      this._drawShot(ctx, game, shot);
    }
  }

  _drawShot(ctx, game, shot) {
    if (!shot) return;
    // RemoteMatch dead-reckons the shell from the newest authoritative sample
    // with x+v*t+0.5*a*t². This keeps the 60/120 Hz render smooth while the
    // server still owns collision and damage at 25 Hz snapshots.
    const x = shot.renderX ?? shot.x;
    const y = shot.renderY ?? shot.y;
    const trail = (shot.trail || []).slice(-8);
    // 八武器：司马砸缸家族（sbrick-*）弹体自旋（BallList SpinV=90），
    // 黑白家电家族（stelevision-*）不自旋；拖尾色调按家族区分。
    const isSbrick = String(shot.weapon || '').startsWith('sbrick');
    const tint = isSbrick ? '255,143,86' : '143,218,255';

    ctx.save();
    ctx.lineCap = 'round';
    if (trail.length > 1) {
      for (let i = 1; i < trail.length; i += 1) {
        const q = i / trail.length;
        ctx.strokeStyle = `rgba(${tint},${0.06 + q * 0.3})`;
        ctx.lineWidth = 3.5 + q * 5;
        ctx.beginPath();
        ctx.moveTo(trail[i - 1].x, trail[i - 1].y);
        ctx.lineTo(trail[i].x, trail[i].y);
        ctx.stroke();
      }
      const last = trail[trail.length - 1];
      ctx.strokeStyle = `rgba(255,255,255,${shot.weapon === 'cannon' ? 0.45 : 0.8})`;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(last.x, last.y);
      ctx.lineTo(x, y);
      ctx.stroke();
    }

    // 大招用各自的 Special 弹体（BallList Special → bullet<ID>），
    // 与普通弹是两份不同资源，不能共用一张图。
    const ammoKey = shot.carry ? 'carry' : (shot.pow ? `${shot.weapon}::pow` : shot.weapon);
    const image = this.images.projectiles?.[ammoKey]
      || this.images.projectiles?.[shot.weapon]
      || this.images.shell;
    // 原版按 bullet<ID> 的原始像素尺寸绘制：形态Ⅱ/Ⅲ/Ⅳ 的弹体本来就比
    // 普通形态大（例如 324 是 94×56、321 是 44×49），不统一拉伸。
    const natW = image.naturalWidth || image.width || 32;
    const natH = image.naturalHeight || image.height || 32;
    const AMMO_SCALE = 1;
    const AMMO_MAX = 120, AMMO_MIN = 20;
    let drawW = natW * AMMO_SCALE;
    let drawH = natH * AMMO_SCALE;
    const longest = Math.max(drawW, drawH);
    if (longest > AMMO_MAX) { const k = AMMO_MAX / longest; drawW *= k; drawH *= k; }
    else if (longest < AMMO_MIN) { const k = AMMO_MIN / longest; drawW *= k; drawH *= k; }
    const heading = Math.atan2(shot.vy || 0, shot.vx || shot.direction || 1);
    const spin = isSbrick ? (game.visualTime ?? game.time) * 3.4 * Math.sign(shot.direction || 1) : 0;
    ctx.translate(x, y);
    ctx.rotate(heading + spin);
    ctx.shadowColor = `rgba(${tint},0.9)`;
    ctx.shadowBlur = 14;
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(image, -drawW / 2, -drawH / 2, drawW, drawH);
    ctx.restore();
  }

  // SOURCE: SimpleBomb.as → BallManager.createBlastOutMovie(info.Template.blastOutID)
  // → bomb/bullet/bullet<BombPartical>.swf 的 blastOutMovie<BombPartical>。
  // 命中爆炸是 51 帧原版动画（24fps），不是程序化粒子圆圈。
  _drawBooms(ctx, game) {
    const booms = game.effects?.booms;
    if (!booms || !booms.length) return;
    for (const b of booms) {
      const sheet = this.images.explosions?.[b.art];
      if (!sheet || !sheet.frames?.length) continue;
      const fps = sheet.fps || 24;
      const idx = Math.min(sheet.frames.length - 1, Math.floor(b.age * fps));
      const img = sheet.frames[Math.max(0, idx)];
      if (!img) continue;
      const scale = sheet.scale ?? 0.9;
      const w = (sheet.width || img.width) * scale;
      const h = (sheet.height || img.height) * scale;
      ctx.save();
      // 最后一帧淡出，避免 51 帧播放完突然消失。
      const left = sheet.frames.length - idx;
      ctx.globalAlpha = left <= 3 ? Math.max(0, left / 3) : 1;
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(img, b.x - w / 2, b.y - h / 2, w, h);
      ctx.restore();
    }
  }

  // SOURCE: GameLocalPlayer.as:271-275 — asset.game.transmittedEffoct 挂在
  // _player.x/_player.y，14 帧 124×279 青绿光柱 + 白色星芒，从脚底向上罩住人物。
  // 原版落点同时有 blastOutMovie3 光柱（_drawBooms 的 art='3'），两者是不同资源。
  _drawTeleports(ctx, game) {
    const list = game.effects?.teleports;
    const sheet = this.images.teleport;
    if (!list?.length || !sheet?.frames?.length) return;
    const fps = sheet.fps || 24;
    for (const t of list) {
      const idx = Math.min(sheet.frames.length - 1, Math.floor(t.age * fps));
      const img = sheet.frames[Math.max(0, idx)];
      if (!img) continue;
      const w = sheet.width || img.width;
      const h = sheet.height || img.height;
      ctx.save();
      // 末 3 帧淡出，避免 14 帧播完突然消失。
      const left = sheet.frames.length - idx;
      ctx.globalAlpha = left <= 3 ? Math.max(0, left / 3) : 1;
      ctx.imageSmoothingEnabled = true;
      // 帧内光柱居中、下沿贴近脚底，锚点即原版 _player.x/_player.y。
      ctx.drawImage(img, t.x - w / 2, t.y - h * 0.82, w, h);
      ctx.restore();
    }
  }

  _drawMuzzle(ctx, game) {
    for (const m of game.effects.muzzle) {
      const alpha = m.life / m.maxLife;
      // SOURCE: PrepareShootAction.as:84 → createShootMovieMovie(currentBomb)。
      // 飞行弹 currentBomb=3，出手特效是 shootMovie3（blastout3.swf），
      // 不是当前武器那份；大招用 Special 弹的那份。
      const key = m.carry ? 'carry' : (m.pow ? `${m.weapon}::pow` : m.weapon);
      const shoot = this.images.shoot?.[key] || (m.carry ? null : this.images.shoot?.[m.weapon]);
      if (shoot) {
        const w = shoot.naturalWidth || shoot.width;
        const h = shoot.naturalHeight || shoot.height;
        ctx.save();
        ctx.translate(m.x, m.y);
        ctx.scale(m.direction, 1);
        ctx.rotate(-m.angle * Math.PI / 180);
        ctx.globalAlpha = Math.min(1, alpha * 1.7);
        ctx.imageSmoothingEnabled = true;
        ctx.drawImage(shoot, -w * 0.12, -h / 2, w, h);
        ctx.restore();
        continue;
      }
      ctx.save();
      ctx.translate(m.x, m.y);
      ctx.scale(m.direction, 1);
      ctx.rotate(-m.angle * Math.PI / 180);
      ctx.globalAlpha = alpha * 0.9;
      ctx.fillStyle = '#fff5bf';
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(22 + (1 - alpha) * 18, -10);
      ctx.lineTo(15, 0);
      ctx.lineTo(22 + (1 - alpha) * 18, 10);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#ffb43f';
      ctx.beginPath();
      ctx.arc(0, 0, 7 + (1 - alpha) * 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  _drawHeal(ctx, game) {
    for (const h of game.effects.heal || []) {
      const t = 1 - h.life / h.maxLife;
      const alpha = clamp(h.life / h.maxLife, 0, 1);
      ctx.save();
      ctx.translate(h.x, h.y);
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = '#86ffab';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(0, 0, 18 + t * 42, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = alpha * 0.3;
      ctx.fillStyle = '#6dff9c';
      ctx.beginPath();
      ctx.arc(0, 0, 12 + t * 26, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = alpha * 0.9;
      ctx.fillStyle = '#d8ffe2';
      ctx.font = '900 26px "PingFang SC", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('+', 0, -34 - t * 18);
      ctx.restore();
    }
  }

  _drawParticles(ctx, particles) {
    ctx.save();
    for (const p of particles) {
      const alpha = clamp(p.life / p.maxLife, 0, 1);
      ctx.globalAlpha = p.smoke ? alpha * 0.58 : alpha;
      ctx.fillStyle = p.color;
      if (p.shape === 'rock') {
        const r = p.size * (0.7 + alpha * 0.3);
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.x * 0.17 + p.y * 0.11);
        ctx.fillRect(-r, -r * 0.7, r * 2, r * 1.4);
        ctx.restore();
      } else if (p.shape === 'dirt') {
        ctx.beginPath();
        ctx.ellipse(p.x, p.y, p.size * (0.8 + alpha * 0.5), p.size * 0.65, 0.4, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * (p.smoke ? 1 : 0.6 + alpha * 0.7), 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  _drawShotRecords(ctx, game, view) {
    const record = game.playerVolley;
    if (!record?.from) return;
    const drawPin = (point, color, label, filled) => {
      const p = projectPoint(view, point.x, point.y);
      if (p.x < -60 || p.x > this.width + 60 || p.y < -40 || p.y > this.height + 40) return;
      ctx.save();
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineWidth = 1.4;
      ctx.globalAlpha = 0.95;
      ctx.beginPath();
      ctx.arc(p.x, p.y, filled ? 6 : 5, 0, Math.PI * 2);
      ctx.stroke();
      if (filled) {
        ctx.globalAlpha = 0.22;
        ctx.fill();
        ctx.globalAlpha = 1;
      }
      ctx.beginPath();
      ctx.moveTo(p.x, p.y - 5);
      ctx.lineTo(p.x, p.y - 17);
      ctx.stroke();
      ctx.fillStyle = 'rgba(4,25,34,0.88)';
      roundedRect(ctx, p.x - 10, p.y - 28, 20, 13, 5);
      ctx.fill();
      ctx.fillStyle = color;
      ctx.font = '800 9px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, p.x, p.y - 21);
      ctx.restore();
    };

    drawPin(record.from, '#8de9ff', '起', false);
    for (const impact of record.impacts || []) {
      drawPin(impact, impact.type === 'out' ? '#ffb38b' : '#ffd36a', '落', true);
    }
  }

  _drawFloats(ctx, game, view) {
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const f of game.effects.floats) {
      const point = projectPoint(view, f.x, f.y);
      if (point.x < -50 || point.x > this.width + 50 || point.y < -30 || point.y > this.height + 30) continue;
      const alpha = clamp(f.life / f.maxLife, 0, 1);
      ctx.globalAlpha = Math.min(1, alpha * 1.8);
      // SOURCE: a critical is drawn as a second, larger damage number.
      const size = f.size || 22;
      ctx.font = `${f.weight || 800} ${size}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.lineWidth = size > 22 ? 6 : 5;
      ctx.strokeStyle = 'rgba(4,26,36,0.82)';
      ctx.strokeText(f.text, point.x, point.y);
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, point.x, point.y);
    }
    ctx.restore();
  }

  _drawOffscreenHints(ctx, game, view) {
    const width = this.width;
    const height = this.height;
    this.hintBoxes = [];
    // During flight both actors may legitimately leave the frame; the minimap
    // carries that information. Direction hints are only for a panned aim view.
    if (game.phase === 'flight' || game.phase === 'resolve' || game.phase === 'over') return;
    const margin = 24;
    const bottomSafe = Math.max(120, height - 108);
    // Keep the hint in a dedicated lane between the top HUD/utility buttons
    // and the right-side aim cluster. It must never cover a control.
    const hintY = Math.min(106, bottomSafe);
    const hints = { left: null, right: null };

    const consider = (hint) => {
      const side = hint.p.x < width / 2 ? 'left' : 'right';
      // Shot focus has priority; opponent next; the player last.
      const rank = hint.kind === 'shot' ? 3 : hint.kind === 'enemy' ? 2 : 1;
      if (!hints[side] || rank > hints[side].rank) hints[side] = { ...hint, side, rank };
    };

    for (const actor of game.actors) {
      if (!actor?.alive) continue;
      const p = projectPoint(view, actor.x, actor.y - 50);
      if (p.x < margin || p.x > width - margin || p.y < 54 || p.y > height - 96) {
        consider({
          p,
          kind: actor.index === 0 ? 'player' : 'enemy',
          color: actor.index === 0 ? COLORS.player : COLORS.enemy,
          label: actor.index === 0 ? '你' : `对手 ${Math.round(game.metrics().horizontal)}m`,
        });
      }
    }
    if (game.shot) {
      const p = projectPoint(view, game.shot.x, game.shot.y);
      if (p.x < margin || p.x > width - margin || p.y < 54 || p.y > height - 96) {
        consider({ p, kind: 'shot', color: COLORS.gold, label: '炮弹' });
      }
    }

    ctx.save();
    for (const side of ['left', 'right']) {
      const hint = hints[side];
      if (!hint) continue;
      const onLeft = side === 'left';
      const x = onLeft ? 13 : width - 13;
      const y = hintY;
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(onLeft ? 1 : -1, 1);
      ctx.fillStyle = hint.color;
      ctx.globalAlpha = 0.92;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(13, -8);
      ctx.lineTo(13, 8);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      ctx.font = '700 10px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = onLeft ? 'left' : 'right';
      ctx.textBaseline = 'middle';
      const textW = ctx.measureText(hint.label).width;
      const boxW = textW + 12;
      const boxX = onLeft ? x + 17 : x - 17 - boxW;
      const boxY = y - 8;
      ctx.fillStyle = 'rgba(5,26,35,0.70)';
      roundedRect(ctx, boxX, boxY, boxW, 16, 8);
      ctx.fill();
      ctx.fillStyle = hint.color;
      ctx.fillText(hint.label, onLeft ? boxX + 6 : boxX + boxW - 6, y);
      const arrowX0 = onLeft ? x : x - 13;
      const arrowX1 = onLeft ? x + 13 : x;
      const box0 = Math.min(boxX, arrowX0) - 1;
      const box1 = Math.max(boxX + boxW, arrowX1) + 1;
      this.hintBoxes.push({
        side, kind: hint.kind, label: hint.label,
        x: box0, y: boxY, width: box1 - box0, height: 16,
      });
    }
    ctx.restore();
  }

  _drawScreenFinish(ctx, width, height, game) {
    // Pre-baked in resize(); one blit replaces two gradient allocations/frame.
    if (this._overlayCanvas) ctx.drawImage(this._overlayCanvas, 0, 0, width, height);

    if (game.effects.flash > 0) {
      ctx.fillStyle = `rgba(255,240,200,${game.effects.flash * 0.25})`;
      ctx.fillRect(0, 0, width, height);
    }
  }
}
