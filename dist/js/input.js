/**
 * Pointer + keyboard controls.
 * Holds are tracked by source, so two fingers may move and aim at once.
 * Cancellation never launches a shot.
 */
const MOVE_KEYS = new Map([
  ['ArrowLeft', 'left'], ['a', 'left'], ['A', 'left'],
  ['ArrowRight', 'right'], ['d', 'right'], ['D', 'right'],
]);
const AIM_KEYS = new Map([
  ['ArrowUp', 'up'], ['w', 'up'], ['W', 'up'],
  ['ArrowDown', 'down'], ['s', 'down'], ['S', 'down'],
]);

export class InputController {
  constructor({
    root,
    fireButton,
    moveButtons,
    aimButtons,
    onChargeStart = () => {},
    onChargeRelease = () => {},
    onChargeCancel = () => {},
    onAngleTap = () => {},
    onAngleScrub = () => {},
    onChargeScrub = () => {},
    onAbort = () => {},
    onSkillSlot = () => {},
    onPowShortcut = () => {},
    onCarryShortcut = () => {},
    onHealShortcut = () => {},
    onUserGesture = () => {},
    canAcceptInput = () => true,
    angleScrubSurface = null,
  }) {
    this.root = root;
    this.fireButton = fireButton;
    this.moveButtons = moveButtons;
    this.aimButtons = aimButtons;
    this.onChargeStart = onChargeStart;
    this.onChargeRelease = onChargeRelease;
    this.onChargeCancel = onChargeCancel;
    this.onAngleTap = onAngleTap;
    this.onAngleScrub = onAngleScrub;
    this.onChargeScrub = onChargeScrub;
    this.onAbort = onAbort;
    this.onSkillSlot = onSkillSlot;
    this.onPowShortcut = onPowShortcut;
    this.onCarryShortcut = onCarryShortcut;
    this.onHealShortcut = onHealShortcut;
    this.onUserGesture = onUserGesture;
    this.canAcceptInput = canAcceptInput;
    this.angleScrubSurface = angleScrubSurface;
    this.lastAimPressAt = 0;
    this.sources = new Map();
    this.activePointers = new Map();
    this.angleDrag = null;
    this.firePointer = null;
    this.spaceDown = false;
    // 调角的「档数」不直接落到角度上，而是先记成待应用的净档数，交给帧循环
    // 每帧限量消费（consumeAngleTaps）。主线程卡住时浏览器会把连点排队，
    // 恢复后如果逐条回调，角度会一次性跳好几度；合并成净档数后仍然是「用户
    // 点了 N 下就 N 度」，只是分几帧走完，不会突然补跳。
    this.pendingAngleTaps = 0;
    this._bound = false;
  }

  bind() {
    if (this._bound) return;
    this._bound = true;

    for (const button of [...this.moveButtons, ...this.aimButtons]) {
      button.addEventListener('pointerdown', (event) => this._holdPointerDown(event, button));
      button.addEventListener('lostpointercapture', (event) => {
        if (this.activePointers.get(event.pointerId)?.pointerType === 'hold') {
          this._clearPointer(event.pointerId, true);
        }
      });
      button.addEventListener('click', (event) => {
        if (event.detail !== 0) return;
        const action = button.dataset.hold;
        if (action === 'up' || action === 'down') {
          this._queueAngleTap(action === 'up' ? 1 : -1);
        }
      });
    }

    if (this.angleScrubSurface) {
      this.angleScrubSurface.addEventListener('pointerdown', (event) => this._anglePointerDown(event));
      this.angleScrubSurface.addEventListener('lostpointercapture', (event) => this._endAngleDrag(event.pointerId));
    }

    this.fireButton.addEventListener('pointerdown', (event) => this._firePointerDown(event));
    this.fireButton.addEventListener('lostpointercapture', (event) => {
      if (event.pointerId === this.firePointer) this._clearPointer(event.pointerId, true);
    });

    window.addEventListener('pointerup', (event) => {
      this._endAngleDrag(event.pointerId);
      this._clearPointer(event.pointerId, false);
    }, { passive: false });
    window.addEventListener('pointercancel', (event) => {
      this._endAngleDrag(event.pointerId);
      this._clearPointer(event.pointerId, true);
    }, { passive: false });
    // Touch pointers emit pointermove even when a finger slides slightly.
    // Keep the hold alive and suppress native scrolling/selection side effects.
    // Mouse pointers can scrub angle (over the readout) and power (on fire).
    window.addEventListener('pointermove', (event) => this._pointerMove(event), { passive: false });
    window.addEventListener('keydown', (event) => this._keyDown(event), { passive: false });
    window.addEventListener('keyup', (event) => this._keyUp(event), { passive: false });
    window.addEventListener('blur', () => this.cancelAll('blur'));
    window.addEventListener('pagehide', () => this.cancelAll('pagehide'));
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.cancelAll('hidden');
    });
    window.addEventListener('contextmenu', (event) => event.preventDefault());
  }

  _holdPointerDown(event, button) {
    if (!this.canAcceptInput()) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();
    const action = button.dataset.hold;
    try { button.setPointerCapture(event.pointerId); } catch { /* no-op */ }
    this.activePointers.set(event.pointerId, { pointerType: 'hold', action, button });
    this._addSource(action, `p:${event.pointerId}`);
    button.classList.add('is-held');
    if (action === 'up' || action === 'down') this._queueAngleTap(action === 'up' ? 1 : -1);
  }

  _firePointerDown(event) {
    if (!this.canAcceptInput()) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (this.firePointer != null) return;
    event.preventDefault();
    try { this.fireButton.setPointerCapture(event.pointerId); } catch { /* no-op */ }
    this.firePointer = event.pointerId;
    this.activePointers.set(event.pointerId, {
      pointerType: 'fire', action: 'fire', button: this.fireButton, lastY: event.clientY,
    });
    this.fireButton.classList.add('is-held');
    const accepted = this.onChargeStart() !== false;
    if (!accepted) {
      this.firePointer = null;
      this.activePointers.delete(event.pointerId);
      this.fireButton.classList.remove('is-held');
    }
  }

  _anglePointerDown(event) {
    if (event.pointerType !== 'mouse' || event.button !== 0) return;
    if (!this.canAcceptInput() || this.angleDrag) return;
    event.preventDefault();
    this.angleDrag = { pointerId: event.pointerId, lastY: event.clientY };
    try { this.angleScrubSurface.setPointerCapture(event.pointerId); } catch { /* no-op */ }
  }

  _endAngleDrag(pointerId) {
    if (this.angleDrag?.pointerId === pointerId) this.angleDrag = null;
  }

  _pointerMove(event) {
    if (this.angleDrag?.pointerId === event.pointerId) {
      event.preventDefault();
      const dy = this.angleDrag.lastY - event.clientY;
      if (Math.abs(dy) >= 1) {
        this.onAngleScrub(dy);
        this.angleDrag.lastY = event.clientY;
      }
      return;
    }

    const info = this.activePointers.get(event.pointerId);
    if (!info) return;
    event.preventDefault();
    if (info.pointerType === 'fire' && event.pointerType === 'mouse') {
      const dy = info.lastY - event.clientY;
      if (Math.abs(dy) >= 1) {
        this.onChargeScrub(dy);
        info.lastY = event.clientY;
      }
    }
  }

  _clearPointer(pointerId, cancelled) {
    const info = this.activePointers.get(pointerId);
    if (!info) return;
    this.activePointers.delete(pointerId);
    if (info.pointerType === 'fire') {
      if (this.firePointer !== pointerId) return;
      this.firePointer = null;
      this.fireButton.classList.remove('is-held');
      if (cancelled) this.onChargeCancel('pointercancel');
      else this.onChargeRelease('pointerup');
      return;
    }
    this._removeSource(info.action, `p:${pointerId}`);
    if (![...this.activePointers.values()].some(({ button }) => button === info.button)) {
      info.button.classList.remove('is-held');
    }
  }

  _addSource(action, source) {
    if (!this.sources.has(action)) this.sources.set(action, new Set());
    this.sources.get(action).add(source);
  }

  _removeSource(action, source) {
    const set = this.sources.get(action);
    if (!set) return;
    set.delete(source);
    if (set.size === 0) this.sources.delete(action);
  }

  isHeld(action) {
    return (this.sources.get(action)?.size || 0) > 0;
  }

  /** 记录一次调角连点（+1 上 / -1 下），由帧循环批量消费。 */
  _queueAngleTap(dir) {
    this.lastAimPressAt = performance.now();
    // 只保留净档数并做上限保护：极端连点也不会让队列无限长、更不会在卡顿
    // 恢复后补跳几十度。±24 档 ≈ 单帧最多消化 2 档时的 12 帧，足够跟手。
    const next = this.pendingAngleTaps + dir;
    this.pendingAngleTaps = Math.max(-24, Math.min(24, next));
  }

  /**
   * 取走本帧要应用的调角档数（带符号），单帧最多 maxSteps 档。
   * 返回 0 表示没有待处理输入——卡顿后不会把历史点击一次性补完。
   */
  consumeAngleTaps(maxSteps = 2) {
    if (!this.pendingAngleTaps) return 0;
    const cap = Math.max(1, Math.floor(maxSteps));
    const magnitude = Math.min(Math.abs(this.pendingAngleTaps), cap);
    const step = Math.sign(this.pendingAngleTaps) * magnitude;
    this.pendingAngleTaps -= step;
    return step;
  }

  /** 清空待应用调角（阶段变化 / 蓄力中不允许调角时调用，避免之后补跳）。 */
  clearAngleTaps() {
    this.pendingAngleTaps = 0;
  }

  getMoveDirection() {
    return (this.isHeld('right') ? 1 : 0) - (this.isHeld('left') ? 1 : 0);
  }

  getAimDirection(holdDelayMs = 0) {
    if (holdDelayMs && performance.now() - this.lastAimPressAt < holdDelayMs) return 0;
    return (this.isHeld('up') ? 1 : 0) - (this.isHeld('down') ? 1 : 0);
  }

  isMovementHeld() {
    return this.isHeld('left') || this.isHeld('right');
  }

  _isTypingTarget(target) {
    if (!(target instanceof Element)) return false;
    return !!target.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]');
  }

  _isForeignButton(target) {
    if (!(target instanceof Element)) return false;
    const control = target.closest('button, a, [role="button"]');
    return !!control && !control.closest('#controls');
  }

  _keyDown(event) {
    if (!this.canAcceptInput()) return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (this._isTypingTarget(event.target)) return;
    if (event.repeat) return;
    this.onUserGesture();

    const skillSlot = /^Digit([1-8])$/.exec(event.code);
    if (skillSlot) {
      event.preventDefault();
      this.onSkillSlot(Number(skillSlot[1]) - 1);
      return;
    }
    if (event.code === 'KeyR') {
      event.preventDefault();
      this.onPowShortcut();
      return;
    }
    // SOURCE: WeaponPropCell("f") — the original fly prop answers to F.
    if (event.code === 'KeyF') {
      event.preventDefault();
      this.onCarryShortcut();
      return;
    }
    if (event.code === 'KeyH') {
      event.preventDefault();
      this.onHealShortcut();
      return;
    }
    // A mouse click leaves focus on a HUD button. Space must still charge;
    // otherwise the first shot after choosing a skill is swallowed. Native
    // Space on help/sound/restart remains untouched.
    if (this._isForeignButton(event.target)) return;

    if (MOVE_KEYS.has(event.key)) {
      const action = MOVE_KEYS.get(event.key);
      event.preventDefault();
      this._addSource(action, `k:${event.key}`);
    } else if (AIM_KEYS.has(event.key)) {
      const action = AIM_KEYS.get(event.key);
      event.preventDefault();
      this._addSource(action, `k:${event.key}`);
      this._queueAngleTap(action === 'up' ? 1 : -1);
    } else if (event.code === 'Space') {
      event.preventDefault();
      if (this.spaceDown) return;
      this.spaceDown = true;
      this.fireButton.classList.add('is-held');
      const accepted = this.onChargeStart() !== false;
      if (!accepted) {
        this.spaceDown = false;
        this.fireButton.classList.remove('is-held');
      }
    }
  }

  _keyUp(event) {
    if (MOVE_KEYS.has(event.key)) {
      const action = MOVE_KEYS.get(event.key);
      this._removeSource(action, `k:${event.key}`);
    } else if (AIM_KEYS.has(event.key)) {
      const action = AIM_KEYS.get(event.key);
      this._removeSource(action, `k:${event.key}`);
    } else if (event.code === 'Space' && this.spaceDown) {
      event.preventDefault();
      this.spaceDown = false;
      this.fireButton.classList.remove('is-held');
      this.onChargeRelease('keyup');
    }
  }

  cancelAll(reason = 'cancel') {
    const hadCharge = this.firePointer != null || this.spaceDown;
    const active = [...this.activePointers];
    if (this.angleDrag) active.push([this.angleDrag.pointerId, { button: this.angleScrubSurface }]);
    this.activePointers.clear();
    this.angleDrag = null;
    this.firePointer = null;
    for (const [pointerId, { button }] of active) {
      try { button.releasePointerCapture?.(pointerId); } catch { /* no-op */ }
    }
    this.spaceDown = false;
    this.sources.clear();
    this.pendingAngleTaps = 0;
    this.fireButton.classList.remove('is-held');
    for (const button of [...this.moveButtons, ...this.aimButtons]) button.classList.remove('is-held');
    if (hadCharge) this.onChargeCancel(reason);
    this.onAbort(reason);
  }
}
