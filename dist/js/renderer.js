/** Canvas renderer. World layers use world coordinates; HUD stays in DOM. */
import { PHYSICS, COMBAT, WORLD, COLORS } from './config.js?v=72';
import { aimFacing, clamp, muzzlePoint } from './physics.js?v=72';
import { projectPoint } from './camera.js?v=72';
import { FALL_GRAVITY, PHYSICS_DT, WEAPON_DEFS, THROW_ANIM_SECONDS, THROW_FRAME_SECONDS, THROW_RELEASE_SECONDS } from './engine/constants.js?v=69';
import { drawPveProjectile, drawPveSprite } from './pve-art.js?v=1';

// SOURCE: GameCharacter.as action frame arrays. The 3×13 sheet is a frame atlas,
// not three independent suit rows: STAND/WALK/SHOWGUN/SHOT/HIT all index into it.
export const ACTOR_FRAMES = {
  // 人物改用 Gunny 原版「训练场默认女性」图集
  // (Tank.Flash/flash/ui/vietnam/img/trainer/character/female.png, 1482x285)。
  // 该图集 3 行 x 11 帧（第 11/12 列空），帧序为：
  //   row0 (0..10)   蹲伏低姿态（训练场俯身，战斗不用）
  //   row1 col0..2 (13..15) 低伏持枪  col3..5 (16..18) 倒地受击  col6..10 (19..23) 站立序列
  //   row2 col0..9 (26..35) 站立序列：待机/行走/举臂投掷   col10 (36) 死亡灵魂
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
  showthrows: [28, 29, 30, 30, 30],
  throws: [31, 32, 33, 34, 35],
};

// BallList rows 381–384: SpinV=90, SpinVA=0.96. SimpleBomb.updatePosition
// truncates velocity before adding it to the child clip on each 40 ms step.
const BRICK_SPIN_DEGREES = [0];
for (let velocity = 90; velocity > 1;) {
  velocity = Math.trunc(velocity * 0.96);
  BRICK_SPIN_DEGREES.push(BRICK_SPIN_DEGREES.at(-1) + velocity);
}
const HURT_ANIM_SECONDS = 0.5;

// The trainer body was mirrored cell-by-cell for this build. Original arm
// sheets and weaponMovie PNGs were exported unmirrored and face right.
const ACTOR_VISUAL_FLIP = -1;

// GameCharacter.drawSoul uses frame 36. Both shipped actor sheets already contain
// the complete grayscale soul in that cell. The short rise is local presentation.
const SOUL_FRAME = 36;
const SOUL_RISE_SECONDS = 0.4;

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

function drawEffectFrame(ctx, sheet, effect) {
  const index = Math.min(sheet.frames.length - 1, Math.max(0, Math.floor(effect.age * sheet.fps)));
  const frame = sheet.frames[index];
  if (!frame) return;
  const [sx, sy, width, height, dx, dy] = frame;
  const [anchorX, anchorY] = sheet.anchor;
  const scale = sheet.scale;
  ctx.save();
  ctx.globalAlpha = Math.min(1, (sheet.frames.length - index) / 3);
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(sheet.image, sx, sy, width, height,
    effect.x + (dx - anchorX) * scale, effect.y + (dy - anchorY) * scale,
    width * scale, height * scale);
  ctx.restore();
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
    this._overlayCanvas = null;
    this._glowSprite = null;
    this._pveSprites = new Map();
  }

  resize(width, height, dpr) {
    width = Math.max(1, width);
    height = Math.max(1, height);
    dpr = Math.max(0.1, Math.min(2, dpr || 1));
    if (this.width === width && this.height === height && this.dpr === dpr && this._overlayCanvas) return;
    this.width = width;
    this.height = height;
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

  dispose() {
    for (const surface of [this.canvas, this._overlayCanvas, this._glowSprite, ...this._pveSprites.values()]) {
      if (surface) surface.width = surface.height = 1;
    }
    this._pveSprites.clear();
    this._overlayCanvas = null;
    this._glowSprite = null;
    this.images = null;
    this.terrain = null;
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

    this._drawBackground(ctx, view);

    const shake = game.effects.shake || 0;
    const t = game.visualTime ?? game.time;
    const sx = reducedMotion ? 0 : Math.sin(t * 91) * shake * 8;
    const sy = reducedMotion ? 0 : Math.cos(t * 73) * shake * 5;

    ctx.save();
    ctx.translate(view.left + sx, view.top + sy);
    ctx.scale(view.zoom, view.zoom);

    this._drawWind(ctx, game, view);
    this.terrain.draw(ctx, view);
    this.terrain.drawDead(ctx, view);
    this._drawAimGuide(ctx, game, view);

    this._drawPveWarning(ctx, game, view);
    game.actors.forEach((actor) => this._drawActor(ctx, game, actor, reducedMotion));
    this._drawPveExtras(ctx, game);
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
    // The backdrop has no collision geometry. Cover the screen even when the
    // camera pans into the sky or past the sides; only the foreground uses world bounds.
    const w = back.naturalWidth || back.width;
    const h = back.naturalHeight || back.height;
    const scale = Math.max(this.width / w, this.height / h, view.zoom * 0.8);
    const drawW = w * scale;
    const drawH = h * scale;
    const focusX = clamp((view.worldLeft + view.viewW / 2) / WORLD.width, 0, 1);
    const focusY = clamp((view.worldTop + view.viewH / 2) / WORLD.height, 0, 1);
    ctx.drawImage(back, (this.width - drawW) * focusX, (this.height - drawH) * focusY, drawW, drawH);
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
    const frame = this._frameForActor(game, actor);
    const weapon = this._weaponPose(game, actor);
    const pic = WEAPON_DEFS[actor.weapon]?.armPic;
    return {
      frame, weaponVisible: weapon.visible, holdStyle: weapon.style, weapon,
      appliance: pic ? { pic, frame, phase: weapon.phase || 'carry' } : null,
    };
  }

  // The strip on the character is the pack. The separate labelled movie
  // contains the object in the hand. The offsets come from GameCharacter.
  _weaponPose(game, actor) {
    const style = this._holdStyle(game, actor);
    if (style !== 'throw') {
      const grip = muzzlePoint(actor, actor.aimAngle, Math.sign(actor.facing) || 1);
      return { style, visible: this._weaponVisible(game, actor), x: grip.x, y: grip.y, local: true };
    }
    const movie = this.images.weaponMovies?.[this._weaponMovieKey(game, actor)];
    const pose = { style, visible: false, phase: 'carry', movieFrame: null, x: 0, y: 0, local: true };
    if (!movie?.frames.length || !actor.alive) return pose;
    const brick = WEAPON_DEFS[actor.weapon]?.family === 'sbrick';
    // GameCharacter registers its body and weapon at the same source origin.
    // Our body is anchored at its feet; restore the movie PNG's SWF crop offset there.
    pose.x = -COMBAT.characterFrameWidth / 2 + movie.cropX;
    pose.y = -COMBAT.characterAnchorY + movie.cropY;
    if (actor.fireTimer > 0 && actor.fireTimer <= THROW_ANIM_SECONDS + 1e-8) {
      const elapsed = Math.max(0, THROW_ANIM_SECONDS - actor.fireTimer);
      const tick = Math.floor((elapsed + 1e-8) / THROW_FRAME_SECONDS);
      const recovery = elapsed + 1e-8 >= THROW_RELEASE_SECONDS;
      pose.phase = recovery ? 'hidethrows' : 'throws';
      if (brick) {
        // The old movies insert blank frames before release. Keep the fourth
        // hand pose through the launch tick and finish the swing at the muzzle.
        const reach = clamp((elapsed - THROW_FRAME_SECONDS) / (THROW_RELEASE_SECONDS - THROW_FRAME_SECONDS), 0, 1);
        pose.dx = 27 * reach ** 2;
        pose.dy = 10 * reach ** 2;
        if (!recovery) pose.movieFrame = movie.shot + Math.min(tick, 3);
        pose.sweep = recovery
          ? Math.max(0, 1 - (elapsed - THROW_RELEASE_SECONDS) / 0.12)
          : clamp((reach - 0.5) * 2, 0, 1);
      } else {
        pose.movieFrame = recovery
          ? Math.min(movie.frames.length - 1, movie.end + tick - ACTOR_FRAMES.throws.length)
          : Math.min(movie.end - 1, movie.shot + tick);
      }
    } else if (this._preparingThrow(game, actor)) {
      pose.phase = 'showthrows';
      pose.movieFrame = Math.min(brick ? movie.shot : movie.shot - 1, movie.start + this._prepareTick(game, actor));
    }
    pose.visible = pose.movieFrame !== null;
    return pose;
  }

  _preparingThrow(game, actor) {
    // The extra charge-release time holds the raised pose before THROWS begins.
    return actor.index === 0
      ? game.charging || actor.fireTimer > THROW_ANIM_SECONDS || this._releaseHolding(game, actor)
      : game.phase === 'enemy_aim';
  }

  _prepareTick(game, actor) {
    if (actor.index !== 0) return Math.floor((game.enemyAimElapsed || 0) / THROW_FRAME_SECONDS);
    if (!game.charging) return ACTOR_FRAMES.showthrows.length - 1;
    return Math.floor((game.chargeElapsed || 0) / THROW_FRAME_SECONDS);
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
    if (!actor.alive) return SOUL_FRAME;
    if ((actor.hurtTimer || 0) > 0) {
      const progress = clamp(1 - actor.hurtTimer / HURT_ANIM_SECONDS, 0, 0.999);
      return ACTOR_FRAMES.hit[Math.floor(progress * ACTOR_FRAMES.hit.length)];
    }
    if (actor.fireTimer > 0 && actor.fireTimer <= THROW_ANIM_SECONDS + 1e-8) {
      const frames = this._fireFrames(game, actor);
      const tick = Math.floor((THROW_ANIM_SECONDS - actor.fireTimer + 1e-8) / THROW_FRAME_SECONDS);
      return frames[clamp(tick, 0, frames.length - 1)];
    }
    if (this._preparingThrow(game, actor)) {
      const frames = this._prepareFrames(game, actor);
      return frames[Math.min(frames.length - 1, this._prepareTick(game, actor))];
    }
    if (actor.walkDirection) {
      const phase = actor.walkPhase ?? actor.walkTime ?? 0;
      return ACTOR_FRAMES.walk[Math.floor(phase * 7.2) % ACTOR_FRAMES.walk.length];
    }
    return ACTOR_FRAMES.stand[0];
  }

  _drawSoul(ctx, actor, x, y) {
    const age = actor.tombAge || 0;
    const progress = clamp(age / SOUL_RISE_SECONDS, 0, 1);
    // GamePlayer.die places the soul 70 world pixels above the death position.
    const rise = 70 * (1 - (1 - progress) ** 2);
    const scale = COMBAT.characterScale;
    const w = COMBAT.characterFrameWidth;
    const h = COMBAT.characterFrameHeight;
    if (y <= WORLD.height) ellipseShadow(ctx, x, y, 50, 0.2);
    ctx.save();
    // A fall through the map finishes below its bottom. Keep the soul at the lip
    // of the viewport without changing the actor's authoritative coordinates.
    ctx.translate(x, Math.min(y, WORLD.height) - rise);
    ctx.scale(ACTOR_VISUAL_FLIP * (Math.sign(actor.facing) || 1) * scale, scale);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(
      actor.index === 0 ? this.images.playerSheet : this.images.enemySheet,
      (SOUL_FRAME % 13) * w, Math.floor(SOUL_FRAME / 13) * h, w, h,
      -w / 2, -COMBAT.characterAnchorY, w, h,
    );
    ctx.restore();
  }

  _drawTomb(ctx, actor) {
    // TombView starts at the death position and rotates once it lands.
    const ground = actor.tombY ?? Math.min(actor.y, WORLD.height - 1);
    const start = actor.tombStartY ?? ground;
    const age = actor.tombAge || 0;
    const y = Math.min(ground, start + FALL_GRAVITY * age * age / 2);
    ctx.save();
    ctx.translate(actor.x, y);
    if (y >= ground) ctx.rotate((actor.tombSlope || 0) * Math.PI / 180);
    ellipseShadow(ctx, 0, 2, 44, 0.22);
    // SOURCE 原版 TombView：灰白圆顶石碑 + 内嵌碑面刻字 + 双层底座。
    ctx.fillStyle = '#9aa4a0';
    ctx.strokeStyle = '#3c4a50';
    ctx.lineWidth = 2;
    // 碑身：圆顶带肩，宽 36、高 44，立在底座上。
    ctx.beginPath();
    ctx.moveTo(-18, -8);
    ctx.lineTo(-18, -36);
    ctx.arc(0, -36, 18, Math.PI, 0);
    ctx.lineTo(18, -8);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    // 碑面内嵌浅色面与深色描边。
    ctx.fillStyle = '#e8ece6';
    ctx.strokeStyle = '#5c6662';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(-13, -10);
    ctx.lineTo(-13, -35);
    ctx.arc(0, -35, 13, Math.PI, 0);
    ctx.lineTo(13, -10);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    // 碑面刻字：顶端一道弧形纹 + 三行横线，对应截图里的铭文。
    ctx.strokeStyle = '#7b847e';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(-5, -40); ctx.quadraticCurveTo(0, -45, 5, -40);
    ctx.moveTo(-9, -30); ctx.lineTo(9, -30);
    ctx.moveTo(-9, -24); ctx.lineTo(9, -24);
    ctx.moveTo(-7, -18); ctx.lineTo(7, -18);
    ctx.stroke();
    // 双层底座（台阶状），比碑身略宽。
    ctx.fillStyle = '#b9c1bb';
    ctx.strokeStyle = '#3c4a50';
    ctx.lineWidth = 2;
    ctx.fillRect(-22, -8, 44, 5);
    ctx.strokeRect(-22, -8, 44, 5);
    ctx.fillStyle = '#8d9793';
    ctx.fillRect(-26, -3, 52, 5);
    ctx.strokeRect(-26, -3, 52, 5);
    ctx.restore();
  }

  _drawActor(ctx, game, actor, reducedMotion = false) {
    const x = actor.renderX ?? actor.x;
    const y = actor.renderY ?? actor.y;
    if (actor.index === 1 && game.pve?.visual) {
      this._drawPveActor(ctx, game.pve.visual, actor, x, y);
      return;
    }
    if (!actor.alive) {
      this._drawTomb(ctx, actor);
      this._drawSoul(ctx, actor, x, y);
      return;
    }
    const opponent = game.actors[1 - actor.index];
    // 弹道/瞄准/枪口只认引擎权威的 actor.facing（±1 = 面向对手），由
    // Match.syncFacingLocked() 每帧从双方位置派生，开火瞬间不会突然镜像。
    // 但原版左右键同时承担转身与移动：爬行走位时头和身体必须跟着移动方向。
    // 本作左右键只移动，所以视觉方向在 walkDirection 非零时取移动方向，
    // 站定后恢复面向对手；_drawAimGuide / muzzlePoint 仍用 actor.facing，
    // 不受这里的视觉翻转影响。
    const facing = aimFacing(actor, opponent);
    const direction = actor.walkDirection ? Math.sign(actor.walkDirection) : facing;
    const theme = actor.index === 0 ? COLORS.player : COLORS.enemy;
    const slope = actor.falling ? 0 : (actor.slope || 0) * Math.PI / 180;
    const walkPhase = actor.walkPhase ?? actor.walkTime ?? 0;
    const walkWave = actor.walkDirection ? Math.sin(walkPhase * 7.2) : 0;
    const bob = Math.abs(walkWave) * 2.2;
    const visualX = x;
    const visualY = y + bob;
    const scale = COMBAT.characterScale;
    const frame = this._frameForActor(game, actor);
    const sx = (frame % 13) * COMBAT.characterFrameWidth;
    const sy = Math.floor(frame / 13) * COMBAT.characterFrameHeight;
    const shadowW = 82 + Math.abs(walkWave) * 8;
    const customBody = actor.index === 0 && this.images.skinId && this.images.skinId !== 'default';

    if (actor.grounded !== false && !actor.falling) {
      ctx.save();
      ctx.translate(x, y + 1);
      ctx.rotate(slope);
      ellipseShadow(ctx, 0, 0, shadowW, actor.alive ? 0.28 : 0.12);
      ctx.restore();
    }

    ctx.save();
    ctx.globalAlpha = actor.hiddenTurns > 0 ? .42 : 1;

    const weaponVisible = actor.alive && this._weaponVisible(game, actor);
    const holdStyle = this._holdStyle(game, actor);
    if (holdStyle === 'throw') {
      this._drawHeldSheet(ctx, actor, frame, visualX, visualY, slope, direction, walkWave);
    }

    ctx.save();
    ctx.translate(visualX, visualY);
    const lean = walkWave * (customBody ? 0.035 : 0.012);
    ctx.rotate(slope + lean);
    ctx.scale(ACTOR_VISUAL_FLIP * direction, 1);
    ctx.scale(scale, scale);
    ctx.imageSmoothingEnabled = !!customBody;
    const sheet = actor.index === 0 ? this.images.playerSheet : this.images.enemySheet;
    ctx.drawImage(
      sheet,
      sx, sy, COMBAT.characterFrameWidth, COMBAT.characterFrameHeight,
      -COMBAT.characterFrameWidth / 2, -COMBAT.characterAnchorY,
      COMBAT.characterFrameWidth, COMBAT.characterFrameHeight,
    );
    ctx.restore();

    // GamePlayer attaches the labelled weaponMovie after the body.
    if (holdStyle === 'throw') {
      this._drawThrownWeapon(ctx, game, actor, visualX, visualY, direction, slope, reducedMotion);
    } else if (weaponVisible) {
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
      ctx.globalAlpha = 0.24 + Math.sin((game.visualTime ?? game.time) * 12) * 0.06;
      ctx.strokeStyle = theme;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(visualX, visualY - 38, 58 + pct * 24, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    ctx.restore();
  }

  pveSprite(visual) {
    if (!this._pveSprites.has(visual)) {
      const canvas = makeSurface(COMBAT.characterFrameWidth, COMBAT.characterFrameHeight);
      drawPveSprite(canvas.getContext('2d'), visual);
      this._pveSprites.set(visual, canvas);
    }
    return this._pveSprites.get(visual);
  }

  _drawPveActor(ctx, visual, actor, x, y) {
    if (!actor.alive) this._drawTomb(ctx, actor);
    else if (actor.grounded && !actor.falling) ellipseShadow(ctx, x, y, 80);
    const sprite = this.pveSprite(visual);
    const rise = actor.alive ? 0 : 46 * clamp((actor.tombAge || 0) / SOUL_RISE_SECONDS, 0, 1);
    ctx.save();
    ctx.translate(x, Math.min(y, WORLD.height) - rise);
    ctx.rotate((actor.slope || 0) * Math.PI / 180);
    ctx.scale(Math.sign(actor.facing) || 1, 1);
    ctx.globalAlpha = !actor.alive ? 0.45 : actor.hiddenTurns > 0 ? 0.42 : 1;
    ctx.drawImage(sprite, -sprite.width / 2, -sprite.height);
    if (actor.alive && actor.flash > 0 && this._glowSprite) {
      ctx.globalAlpha *= Math.min(0.42, actor.flash * 0.6);
      ctx.globalCompositeOperation = 'lighter';
      ctx.drawImage(this._glowSprite, -52, -84, 104, 104);
    }
    ctx.restore();
  }

  _drawPveExtras(ctx, game) {
    const pve = game.pve;
    if (!pve) return;
    for (const wall of pve.walls || []) {
      const h = wall.hitRect?.h || 72;
      const w = wall.hitRect?.w || 24;
      ellipseShadow(ctx, wall.x, wall.y, w);
      ctx.save();
      ctx.globalAlpha = 0.72;
      ctx.fillStyle = '#bfe9ff';
      ctx.strokeStyle = '#3f74a8';
      ctx.lineWidth = 3;
      ctx.fillRect(wall.x - w / 2, wall.y - h, w, h);
      ctx.strokeRect(wall.x - w / 2, wall.y - h, w, h);
      ctx.restore();
    }
    for (const ally of pve.allies || []) {
      ellipseShadow(ctx, ally.x, ally.y, 26);
      ctx.save();
      ctx.translate(ally.x, ally.y);
      ctx.fillStyle = '#3f8fd0';
      ctx.strokeStyle = '#1b3d6b';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(0, -20, 16, 21, 0, 0, Math.PI * 2);
      ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#ffd76a';
      ctx.beginPath(); ctx.arc(-5, -24, 4, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }
  }

  _drawPveWarning(ctx, game, view) {
    const range = game.pve?.warningRange;
    if (!range) return;
    const left = Math.max(0, range.x - range.radius);
    const right = Math.min(WORLD.width, range.x + range.radius);
    const top = view.worldTop;
    const height = view.viewH;
    ctx.fillStyle = 'rgba(255,194,76,0.13)';
    ctx.fillRect(left, top, right - left, height);
    ctx.fillStyle = 'rgba(255,207,110,0.68)';
    ctx.fillRect(left, top, 2, height);
    ctx.fillRect(right - 2, top, 2, height);
  }

  _weaponMovieKey(game, actor) {
    const pow = actor.fireTimer > 0 ? actor.firePow : actor.index === 0 && game.powSelected;
    return pow ? `${actor.weapon}::pow` : actor.weapon;
  }

  _drawThrownWeapon(ctx, game, actor, x, y, facing, slope, reducedMotion) {
    const pose = this._weaponPose(game, actor);
    const sweep = !reducedMotion && pose.sweep;
    if (!pose.visible && !sweep) return;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(slope);
    ctx.scale(facing * COMBAT.characterScale, COMBAT.characterScale);
    if (sweep) {
      // A short earthen slash follows the hand, rather than a second projectile.
      const gradient = ctx.createLinearGradient(-25, 0, 39, 0);
      gradient.addColorStop(0, 'rgba(153,68,25,0)');
      gradient.addColorStop(0.54, `rgba(218,109,37,${sweep * 0.53})`);
      gradient.addColorStop(1, `rgba(255,214,129,${sweep * 0.86})`);
      ctx.fillStyle = gradient;
      ctx.beginPath();
      ctx.moveTo(-25, -42);
      ctx.quadraticCurveTo(12, actor.firePow ? -62 : -58, 39, -21);
      ctx.quadraticCurveTo(7, -47, -25, -42);
      ctx.fill();
    }
    if (pose.visible) {
      const movie = this.images.weaponMovies[this._weaponMovieKey(game, actor)];
      ctx.imageSmoothingEnabled = WEAPON_DEFS[actor.weapon]?.family === 'sbrick';
      ctx.translate(pose.dx || 0, pose.dy || 0);
      ctx.drawImage(movie.frames[pose.movieFrame], pose.x, pose.y);
    }
    ctx.restore();
  }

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
    // Raw arm and shootMovie art faces right; only the shipped body is pre-mirrored.
    ctx.scale(direction, 1);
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
    const labelWidth = clamp(64 * COMBAT.characterScale * view.zoom, 38, 80);
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const actor of game.actors) {
      if (!actor.alive) continue;
      // Keep labels clear of the tallest standing pose.
      const headY = (actor.renderY ?? actor.y) - (COMBAT.characterAnchorY - 31) * COMBAT.characterScale;
      const projected = projectPoint(view, actor.renderX ?? actor.x, headY);
      if (projected.x < -labelWidth || projected.x > width + labelWidth) continue;
      if (projected.y < -40 || projected.y > this.height + 30) continue;
      const x = clamp(projected.x, labelWidth / 2 + 8, width - labelWidth / 2 - 8);
      const barY = clamp(projected.y - 17, 30, this.height - 16);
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
      const status = actor.frostTurns != null ? ' · 冰冻' : actor.noHole ? ' · 免坑' : actor.hiddenTurns > 0 ? ' · 隐身' : '';
      const title = actor.name + status;
      ctx.strokeText(title, x, barY);
      ctx.fillStyle = actor.frostTurns != null ? '#9ae7ff' : '#f6feff';
      ctx.fillText(title, x, barY);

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
    const direction = aimFacing(actor, game.enemy);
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
    const pveVisual = shot.owner === 1 && game.pve?.visual;
    const cure = shot.ballSkill === 'cure';
    const tint = cure ? '130,240,177' : pveVisual ? '255,206,120' : shot.ballSkill === 'frost' ? '123,232,255'
      : shot.ballSkill === 'nuke' ? '255,100,56' : isSbrick ? '255,143,86' : '143,218,255';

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

    if (pveVisual) {
      drawPveProjectile(ctx, pveVisual, x, y);
      ctx.restore();
      return;
    }
    if (cure) {
      ctx.fillStyle = '#e1fff0';
      ctx.strokeStyle = '#55bf8e';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(x, y, 10, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#397b5a';
      ctx.fillRect(x - 5, y - 1.5, 10, 3);
      ctx.fillRect(x - 1.5, y - 5, 3, 10);
      ctx.restore();
      return;
    }
    if (shot.ballSkill === 'frost') {
      ctx.fillStyle = '#b9f1ff';
      ctx.strokeStyle = '#56bce8';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(x, y, 11, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
      return;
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
    const AMMO_SCALE = shot.ballSkill === 'nuke' ? 1.35 : 1;
    const AMMO_MAX = 120, AMMO_MIN = 20;
    let drawW = natW * AMMO_SCALE;
    let drawH = natH * AMMO_SCALE;
    const longest = Math.max(drawW, drawH);
    if (longest > AMMO_MAX) { const k = AMMO_MAX / longest; drawW *= k; drawH *= k; }
    else if (longest < AMMO_MIN) { const k = AMMO_MIN / longest; drawW *= k; drawH *= k; }
    const heading = Math.atan2(shot.vy || 0, shot.vx || shot.direction || 1);
    const spins = isSbrick && !shot.pow && !shot.carry && !shot.ballSkill;
    const facing = Math.sign(shot.direction) || 1;
    const step = Math.min(BRICK_SPIN_DEGREES.length - 1, Math.round(shot.age / PHYSICS_DT));
    const spin = spins ? facing * BRICK_SPIN_DEGREES[step] * Math.PI / 180 : 0;
    ctx.translate(x, y);
    ctx.rotate(heading + spin);
    // SimpleBomb.init: spinning clips flip on X, other clips on Y.
    ctx.scale(spins ? facing : 1, spins ? 1 : facing);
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
      if (sheet) drawEffectFrame(ctx, sheet, b);
    }
  }

  // SOURCE: GameLocalPlayer.as:271-275 — asset.game.transmittedEffoct 挂在
  // _player.x/_player.y，14 帧 124×279 青绿光柱 + 白色星芒，从脚底向上罩住人物。
  // 原版落点同时有 blastOutMovie3 光柱（_drawBooms 的 art='3'），两者是不同资源。
  _drawTeleports(ctx, game) {
    const list = game.effects?.teleports;
    const sheet = this.images.teleport;
    if (!list?.length || !sheet) return;
    for (const t of list) drawEffectFrame(ctx, sheet, t);
  }

  _drawMuzzle(ctx, game) {
    for (const m of game.effects.muzzle) {
      // For both throw families the labelled movie already includes the release effect.
      if (!m.carry && WEAPON_DEFS[m.weapon]?.actionType === 0) continue;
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
    if (!record?.from || game.phase === 'over' || game.actors.some(actor => !actor.alive)) return;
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

    // The origin label sits at face height. Keep it off the raising/throwing
    // arm; the underlying shot record stays available for the next aim.
    if (!game.charging && !(game.player?.fireTimer > 0)) {
      drawPin(record.from, '#8de9ff', '起', false);
    }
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
