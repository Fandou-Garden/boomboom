/** Original solo enemy sprites, baked once per scene by the renderer. */
const CAST = {
  scout: { shape: 'ant', size: 0.78, dark: '#4a343a', light: '#cf7e48', eye: '#fff6b3' },
  'ant-guard': { shape: 'ant', size: 0.92, dark: '#462c3c', light: '#bd5962', eye: '#ffe591' },
  queen: { shape: 'ant', size: 1.14, dark: '#3f2434', light: '#db9150', eye: '#fff1ae' },
  lookout: { shape: 'guard', size: 0.8, dark: '#39485f', light: '#9aaac6', eye: '#90f1e6' },
  'keep-guard': { shape: 'guard', size: 0.94, dark: '#37364c', light: '#a67e8c', eye: '#c5d9ff' },
  warden: { shape: 'guard', size: 1.14, dark: '#4c354a', light: '#e6a466', eye: '#ffe3ac' },
};

function oval(ctx, x, y, rx, ry, color) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  if (rx >= 8) ctx.stroke();
}

function plate(ctx, points, color) {
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (const point of points.slice(1)) ctx.lineTo(...point);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.stroke();
}

function drawAnt(ctx, visual, spec, metal) {
  for (const side of [-1, 1]) {
    for (const offset of [-19, -3, 13]) {
      const stride = side * 7;
      plate(ctx, [[offset, -27], [offset + stride + 5, -11], [offset + stride - 4, -2],
        [offset + stride + 3, -2], [offset + stride + 10, -12], [offset + 7, -27]], spec.dark);
    }
  }
  oval(ctx, -21, -30, 20, 20, metal);
  oval(ctx, 3, -22, 13, 13, spec.dark);
  oval(ctx, 23, -28, 17, 16, metal);
  plate(ctx, [[29, -18], [39, -24], [45, -20], [37, -13]], spec.light);
  ctx.beginPath();
  ctx.moveTo(18, -40); ctx.quadraticCurveTo(18, -53, 9, -55);
  ctx.moveTo(28, -40); ctx.quadraticCurveTo(30, -56, 41, -58);
  ctx.stroke();
  oval(ctx, 28, -31, 5.5, 5, spec.eye);
  oval(ctx, 30, -31, 2, 3, '#241927');
  if (visual === 'queen') {
    plate(ctx, [[-38, -39], [-43, -53], [-29, -48], [-19, -64], [-9, -49], [4, -56],
      [1, -39], [-17, -32]], spec.light);
    plate(ctx, [[-23, -49], [-18, -54], [-12, -47], [-18, -40]], '#fff4a0');
  }
}

function drawGuard(ctx, visual, spec, metal) {
  plate(ctx, [[-34, -11], [-25, -22], [25, -22], [36, -10], [30, -2], [-32, -2]], spec.dark);
  plate(ctx, [[-33, -24], [-26, -47], [16, -48], [34, -30], [25, -11], [-23, -11]], metal);
  oval(ctx, -10, -29, 15, 14, spec.dark);
  oval(ctx, -10, -29, 8, 8, spec.eye);
  oval(ctx, -10, -29, 3, 3, spec.dark);
  plate(ctx, [[12, -38], [38, -46], [44, -43], [47, -32], [23, -24]], spec.light);
  plate(ctx, [[37, -43], [44, -45], [48, -34], [43, -32]], spec.dark);
  for (const x of [-24, 4, 23]) oval(ctx, x, -15, 2, 2, spec.eye);
  if (visual === 'warden') {
    plate(ctx, [[-33, -45], [-36, -54], [-31, -62], [-19, -62], [-11, -76],
      [1, -63], [13, -64], [17, -55], [15, -45]], metal);
    oval(ctx, -10, -56, 4, 5, spec.eye);
  }
}

export function drawPveSprite(ctx, visual) {
  const spec = CAST[visual];
  if (!spec) return;
  ctx.save();
  ctx.translate(ctx.canvas.width / 2, ctx.canvas.height - 1);
  ctx.scale(spec.size, spec.size);
  ctx.strokeStyle = '#241e2b';
  ctx.lineWidth = 2.2;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  const metal = ctx.createLinearGradient(0, -62, 0, -12);
  metal.addColorStop(0, spec.eye);
  metal.addColorStop(0.46, spec.light);
  metal.addColorStop(1, spec.dark);
  if (spec.shape === 'ant') drawAnt(ctx, visual, spec, metal);
  else drawGuard(ctx, visual, spec, metal);
  ctx.restore();
}

export function drawPveProjectile(ctx, visual, x, y) {
  const spec = CAST[visual];
  const acid = spec.shape === 'ant';
  ctx.strokeStyle = '#241e2b';
  ctx.lineWidth = 2;
  oval(ctx, x, y, 10, 9, acid ? '#aaa051' : spec.dark);
  oval(ctx, x - 2, y - 3, 4.5, 3, acid ? '#f8e984' : spec.eye);
}
