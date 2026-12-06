// UI 画布辅助：客体材质缩略图、评分环、比对叠加图。
import type { Specimen } from '../core/types';
import type { FingerprintField, RidgeGeometry } from '../core/fingerprint';
import type { ScoringOutput } from '../core/scoring';
import { mulberry32, hashString } from '../core/rng';
import { scoreColor } from './dom';

/** 客体库材质缩略图（确定性程序化绘制） */
export function paintSpecimenSwatch(canvas: HTMLCanvasElement, spec: Specimen): void {
  const W = 480, H = 300;
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  const rng = mulberry32(hashString(spec.id));
  const [r, g, b] = spec.baseColor.map((c) => Math.round(c * 255));
  ctx.fillStyle = `rgb(${r},${g},${b})`;
  ctx.fillRect(0, 0, W, H);

  // 整体明暗渐变
  const grad = ctx.createLinearGradient(0, 0, W, H);
  grad.addColorStop(0, 'rgba(255,255,255,0.10)');
  grad.addColorStop(0.5, 'rgba(255,255,255,0)');
  grad.addColorStop(1, 'rgba(0,0,0,0.22)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  if (spec.material === 'glass') {
    // 玻璃高光带
    for (let i = 0; i < 3; i++) {
      const x = rng() * W;
      const lg = ctx.createLinearGradient(x - 60, 0, x + 60, H);
      lg.addColorStop(0, 'rgba(255,255,255,0)');
      lg.addColorStop(0.5, `rgba(255,255,255,${0.10 + rng() * 0.12})`);
      lg.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = lg;
      ctx.save();
      ctx.translate(W / 2, H / 2);
      ctx.rotate(-0.5 + rng() * 0.3);
      ctx.fillRect(-W, -H, W * 2, H * 2);
      ctx.restore();
    }
    // 边缘反光
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.lineWidth = 3;
    ctx.strokeRect(2, 2, W - 4, H - 4);
  } else if (spec.material === 'metal') {
    // 拉丝纹理
    for (let y = 0; y < H; y += 1) {
      const a = 0.04 + rng() * 0.10 * spec.texture;
      ctx.strokeStyle = rng() > 0.5 ? `rgba(255,255,255,${a})` : `rgba(0,0,0,${a})`;
      ctx.beginPath();
      ctx.moveTo(0, y + rng());
      ctx.lineTo(W, y + rng());
      ctx.stroke();
    }
    const sheen = ctx.createLinearGradient(0, 0, W, 0);
    sheen.addColorStop(0, 'rgba(255,255,255,0.02)');
    sheen.addColorStop(0.45, 'rgba(255,255,255,0.22)');
    sheen.addColorStop(0.6, 'rgba(255,255,255,0.05)');
    sheen.addColorStop(1, 'rgba(0,0,0,0.18)');
    ctx.fillStyle = sheen;
    ctx.fillRect(0, 0, W, H);
  } else if (spec.material === 'paper') {
    // 纤维
    for (let i = 0; i < 900; i++) {
      const x = rng() * W, y = rng() * H;
      const len = 4 + rng() * 22;
      const ang = (rng() - 0.5) * 0.7 + (rng() < 0.5 ? 0 : Math.PI / 2);
      const dark = rng() > 0.5;
      ctx.strokeStyle = dark ? `rgba(60,45,25,${0.05 + rng() * 0.12 * spec.texture})` : `rgba(255,255,255,${0.05 + rng() * 0.1})`;
      ctx.lineWidth = 0.7 + rng() * 0.8;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
      ctx.stroke();
    }
    if (spec.id.includes('news')) {
      // 报纸文字栏示意
      ctx.fillStyle = 'rgba(20,20,20,0.55)';
      for (let col = 0; col < 4; col++) {
        const x0 = 18 + col * 118;
        for (let y = 18; y < H - 14; y += 7) {
          const w = 70 + rng() * 34;
          ctx.fillRect(x0, y, w, 2.2);
        }
      }
    }
  } else {
    // 塑料：细颗粒 + 柔和高光
    for (let i = 0; i < 2600; i++) {
      const x = rng() * W, y = rng() * H;
      const a = rng() * 0.08 * spec.texture;
      ctx.fillStyle = rng() > 0.5 ? `rgba(255,255,255,${a})` : `rgba(0,0,0,${a})`;
      ctx.fillRect(x, y, 1.4, 1.4);
    }
    const hl = ctx.createRadialGradient(W * 0.32, H * 0.25, 10, W * 0.32, H * 0.25, W * 0.7);
    hl.addColorStop(0, 'rgba(255,255,255,0.16)');
    hl.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = hl;
    ctx.fillRect(0, 0, W, H);
  }

  // 暗角
  const vig = ctx.createRadialGradient(W / 2, H / 2, H * 0.35, W / 2, H / 2, W * 0.72);
  vig.addColorStop(0, 'rgba(0,0,0,0)');
  vig.addColorStop(1, 'rgba(0,0,0,0.35)');
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, W, H);
}

/** 评分环 */
export function drawScoreRing(canvas: HTMLCanvasElement, score: number): void {
  const S = 132;
  canvas.width = S; canvas.height = S;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, S, S);
  const cx = S / 2, cy = S / 2, rad = 52, lw = 10;
  ctx.lineWidth = lw;
  ctx.lineCap = 'round';
  ctx.strokeStyle = 'rgba(255,255,255,0.09)';
  ctx.beginPath(); ctx.arc(cx, cy, rad, 0, Math.PI * 2); ctx.stroke();
  const color = scoreColor(score);
  ctx.strokeStyle = color;
  ctx.shadowColor = color;
  ctx.shadowBlur = 12;
  const start = -Math.PI / 2;
  ctx.beginPath();
  ctx.arc(cx, cy, rad, start, start + (Math.PI * 2 * Math.max(0, Math.min(100, score))) / 100);
  ctx.stroke();
  ctx.shadowBlur = 0;
}

/** 比对叠加图：照片 + 真值纹线(琥珀) + 恢复掩膜(青) + 特征点 */
export function paintOverlay(
  canvas: HTMLCanvasElement,
  photo: ImageData,
  field: FingerprintField | RidgeGeometry,
  score: ScoringOutput,
): void {
  const N = field.N;
  canvas.width = N; canvas.height = N;
  const ctx = canvas.getContext('2d')!;
  const out = new ImageData(N, N);
  const ph = photo.data;
  const gt = field.ridge;
  const rec = score.recovered;
  for (let i = 0; i < N * N; i++) {
    const o = i * 4;
    let r = ph[o], g = ph[o + 1], b = ph[o + 2];
    // 恢复掩膜：青色半透明
    if (rec[i]) {
      r = r * 0.55 + 57 * 0.45;
      g = g * 0.55 + 194 * 0.45;
      b = b * 0.55 + 215 * 0.45;
    }
    // 真值纹线：琥珀色叠加
    const a = gt[i] * 0.75;
    if (a > 0.02) {
      r = r * (1 - a) + 232 * a;
      g = g * (1 - a) + 179 * a;
      b = b * (1 - a) + 75 * a;
    }
    out.data[o] = r; out.data[o + 1] = g; out.data[o + 2] = b; out.data[o + 3] = 255;
  }
  ctx.putImageData(out, 0, 0);
  // 特征点
  if ('minutiae' in field && Array.isArray(field.minutiae)) {
    for (const m of field.minutiae) {
      ctx.strokeStyle = m.type === 'ending' ? 'rgba(255,99,90,0.95)' : 'rgba(90,170,255,0.95)';
      ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.arc(m.x, m.y, 5.5, 0, Math.PI * 2); ctx.stroke();
    }
  }
}

/** 把 ImageData 画到 canvas 并返回 dataURL */
export function imageDataToDataUrl(img: ImageData, type = 'image/jpeg', q = 0.92): string {
  const c = document.createElement('canvas');
  c.width = img.width; c.height = img.height;
  c.getContext('2d')!.putImageData(img, 0, 0);
  return c.toDataURL(type, q);
}
