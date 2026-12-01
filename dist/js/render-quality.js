/** Presentation only: never changes world coordinates, input or physics. */
export class RenderQuality {
  constructor() { this.scale = 1; this.reset(); }
  reset() { this.elapsed = 0; this.frames = 0; this.fastWindows = 0; }
  sample(ms) {
    // Ignore tab switches and isolated loading stalls; require a full window.
    if (!Number.isFinite(ms) || ms <= 0 || ms > 250) { this.reset(); return false; }
    this.elapsed += ms;
    this.frames += 1;
    if (this.elapsed < 2000) return false;
    const average = this.elapsed / this.frames;
    const before = this.scale;
    if (average > 22) {
      this.scale = Math.max(0.5, this.scale - 0.125);
      this.fastWindows = 0;
    } else if (average < 18) {
      if (++this.fastWindows >= 5) {
        this.scale = Math.min(1, this.scale + 0.125);
        this.fastWindows = 0;
      }
    } else this.fastWindows = 0;
    this.elapsed = 0;
    this.frames = 0;
    return before !== this.scale;
  }
  dpr(width, height, deviceDpr, mobile) {
    const budget = mobile ? 1000000 : 2400000;
    const cap = mobile ? 1.5 : 2;
    return Math.min(cap, deviceDpr || 1, Math.sqrt(budget / Math.max(1, width * height))) * this.scale;
  }
}
