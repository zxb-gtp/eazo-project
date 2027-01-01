/** Canvas 2D renderer — verbatim port of the reference Demo's rhythm stage drawing. */

import { clamp } from "@/lib/ui/demo-format";
import { mulberry32 } from "@/lib/game/rng";
import {
  computeLayout,
  KEY_LABEL,
  LANE_KEYS,
  NOTE_COLORS,
  RING_KEYS,
  type ActiveHold,
  type ChartTrackLike,
  type DemoEffect,
  type DemoLayout,
  type DemoNote,
  type LaneLayout,
  type RadialLayout,
} from "@/lib/game/demo-chart";

export interface DrawState {
  track: ChartTrackLike & { mode: "lane" | "trackless" | "ring" };
  notes: readonly DemoNote[];
  effects: readonly DemoEffect[];
  pressed: Record<number, number>;
  holds: readonly ActiveHold[];
}

export function rr(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rad = Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function drawBackground(ctx: CanvasRenderingContext2D, W: number, H: number, t: number): void {
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, "#081116");
  bg.addColorStop(0.55, "#0c181e");
  bg.addColorStop(1, "#10222a");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  const glow = ctx.createRadialGradient(W / 2, H * 0.46, 0, W / 2, H * 0.46, Math.max(W, H) * 0.62);
  glow.addColorStop(0, "rgba(255,200,87,0.12)");
  glow.addColorStop(0.5, "rgba(143,182,194,0.07)");
  glow.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);
  const rng = mulberry32(4242);
  for (let i = 0; i < 26; i++) {
    const x = rng() * W;
    const y = rng() * H;
    const sp = 0.3 + rng() * 1.1;
    const ph = rng() * 6.28;
    const a = 0.1 + 0.26 * (0.5 + 0.5 * Math.sin(t * sp + ph));
    ctx.fillStyle = `rgba(255,255,255,${a.toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(x, y, 0.9 + rng() * 0.7, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawLaneTail(ctx: CanvasRenderingContext2D, cx: number, headY: number, tailY: number, tailW: { color: string; w: number }): void {
  const top = Math.min(headY, tailY);
  const bottom = Math.max(headY, tailY) + 6;
  ctx.save();
  ctx.globalAlpha = 0.3;
  ctx.fillStyle = tailW.color;
  rr(ctx, cx - tailW.w / 2, top, tailW.w, Math.max(14, bottom - top), tailW.w / 2);
  ctx.fill();
  ctx.globalAlpha = 0.78;
  ctx.strokeStyle = tailW.color;
  ctx.lineWidth = 1.3;
  rr(ctx, cx - tailW.w / 2, top, tailW.w, Math.max(14, bottom - top), tailW.w / 2);
  ctx.stroke();
  ctx.restore();
}

function drawLane(ctx: CanvasRenderingContext2D, L: LaneLayout, t: number, state: DrawState, H: number): void {
  const { lanes, laneW, totalW, left, topY, hitY, travel } = L;
  for (let i = 0; i < lanes; i++) {
    const x = left + i * laneW;
    const col = ctx.createLinearGradient(0, 0, 0, hitY + 64);
    col.addColorStop(0, "rgba(255,255,255,0.006)");
    col.addColorStop(0.75, "rgba(255,255,255,0.024)");
    col.addColorStop(1, i % 2 === 0 ? "rgba(255,200,87,0.055)" : "rgba(143,182,194,0.05)");
    ctx.fillStyle = col;
    ctx.fillRect(x + 1, 0, laneW - 2, hitY + 70);
    ctx.strokeStyle = "rgba(255,255,255,0.055)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, 6);
    ctx.lineTo(x, hitY + 66);
    ctx.stroke();
  }
  ctx.save();
  ctx.shadowColor = "rgba(255,200,87,0.85)";
  ctx.shadowBlur = 16;
  const lineGrad = ctx.createLinearGradient(left, 0, left + totalW, 0);
  lineGrad.addColorStop(0, "rgba(255,200,87,0.45)");
  lineGrad.addColorStop(0.5, "rgba(255,255,255,0.95)");
  lineGrad.addColorStop(1, "rgba(143,182,194,0.55)");
  ctx.fillStyle = lineGrad;
  rr(ctx, left, hitY - 2, totalW, 4, 2);
  ctx.fill();
  ctx.restore();

  const keyCodes = LANE_KEYS[lanes] || LANE_KEYS[4];
  const now = performance.now();
  for (let i = 0; i < lanes; i++) {
    const x = left + i * laneW;
    const padW = laneW - 10;
    const px = x + 5;
    const py = hitY + 12;
    const ph = Math.max(24, Math.min(58, H - py - 12));
    const active = state.pressed[i] && now - state.pressed[i] < 140;
    ctx.save();
    if (active) {
      ctx.shadowColor = "rgba(255,200,87,0.7)";
      ctx.shadowBlur = 16;
    }
    ctx.fillStyle = active ? "rgba(255,200,87,0.26)" : "rgba(255,255,255,0.045)";
    ctx.strokeStyle = active ? "rgba(255,214,130,0.9)" : "rgba(255,255,255,0.13)";
    ctx.lineWidth = 1.2;
    rr(ctx, px, py, padW, ph, 10);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
    ctx.fillStyle = active ? "#ffffff" : "rgba(222,232,224,0.72)";
    ctx.font = '700 10px "Space Grotesk", "Noto Sans SC", sans-serif';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(KEY_LABEL[keyCodes[i]] || String(i + 1), x + laneW / 2, py + ph / 2);
  }

  const noteY = (time: number) => hitY - ((time - t) / travel) * (hitY - topY);
  const tailW = Math.max(10, Math.min(26, laneW - 24));
  for (const n of state.notes) {
    if (n.missed) continue;
    if (n.time - t > travel + 0.08) break;
    if (!n.hit && n.time - t < -0.25) continue;
    const cx = left + n.lane * laneW + laneW / 2;
    const color = NOTE_COLORS[n.lane % NOTE_COLORS.length];
    if (n.hit) {
      if (n.hold && n.activeHold) {
        const tailY = clamp(noteY(n.holdEnd), topY, hitY);
        drawLaneTail(ctx, cx, hitY, tailY, { color, w: tailW });
      }
      continue;
    }
    const y = noteY(n.time);
    if (y < topY - 36 || y > hitY + 40) continue;
    if (n.hold) {
      const tailY = clamp(noteY(n.holdEnd), topY, y);
      drawLaneTail(ctx, cx, y, tailY, { color, w: tailW });
    }
    const noteW = Math.min(laneW - 16, 58);
    const noteH = 22;
    ctx.save();
    ctx.shadowColor = color;
    ctx.shadowBlur = 15;
    const grad = ctx.createLinearGradient(0, y - noteH / 2, 0, y + noteH / 2);
    grad.addColorStop(0, "#ffffff");
    grad.addColorStop(0.35, color);
    grad.addColorStop(1, color);
    ctx.fillStyle = grad;
    rr(ctx, cx - noteW / 2, y - noteH / 2, noteW, noteH, 10);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.fillStyle = "rgba(255,255,255,0.6)";
    rr(ctx, cx - noteW / 2 + 4, y - noteH / 2 + 4, noteW - 8, 4, 2);
    ctx.fill();
    ctx.restore();
  }

  for (const e of state.effects) {
    const age = t - e.t0;
    if (age < 0 || age > 0.62) continue;
    const cx = left + e.lane * laneW + laneW / 2;
    const y = hitY - 4;
    if (e.judge === "tap") {
      ctx.strokeStyle = `rgba(255,255,255,${Math.max(0, 0.32 * (1 - age / 0.25))})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cx, y, 10 + age * 42, 0, Math.PI * 2);
      ctx.stroke();
      continue;
    }
    const col = e.judge === "perfect" ? "#FFC857" : e.judge === "great" ? "#8FB6C2" : e.judge === "good" ? "#E8A83B" : "#FF7A45";
    ctx.save();
    ctx.globalAlpha = Math.max(0, 1 - age / 0.62);
    ctx.strokeStyle = col;
    ctx.lineWidth = 2.4;
    ctx.shadowColor = col;
    ctx.shadowBlur = 12;
    ctx.beginPath();
    ctx.arc(cx, y, 12 + age * 52, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = Math.max(0, 1 - age / 0.46);
    ctx.shadowBlur = 0;
    ctx.fillStyle = col;
    ctx.font = '800 10px "Space Grotesk", "Noto Sans SC", sans-serif';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const txt = e.judge === "perfect" ? "PERFECT" : e.judge === "great" ? "GREAT" : e.judge === "good" ? "GOOD" : "MISS";
    ctx.fillText(txt, cx, y - 24 - age * 22);
    ctx.restore();
  }
}

function drawRadialTail(ctx: CanvasRenderingContext2D, cx: number, cy: number, ang: number, rInner: number, rOuter: number, color: string): void {
  if (rOuter <= rInner + 1) return;
  const cos = Math.cos(ang);
  const sin = Math.sin(ang);
  ctx.save();
  ctx.lineCap = "round";
  ctx.globalAlpha = 0.3;
  ctx.strokeStyle = color;
  ctx.lineWidth = 11;
  ctx.beginPath();
  ctx.moveTo(cx + cos * rInner, cy + sin * rInner);
  ctx.lineTo(cx + cos * rOuter, cy + sin * rOuter);
  ctx.stroke();
  ctx.globalAlpha = 0.82;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(cx + cos * rInner, cy + sin * rInner);
  ctx.lineTo(cx + cos * rOuter, cy + sin * rOuter);
  ctx.stroke();
  ctx.restore();
}

function drawRadial(ctx: CanvasRenderingContext2D, L: RadialLayout, t: number, state: DrawState): void {
  const { count, cx, cy, outerR, hitR, travel } = L;
  const type = state.track.mode;
  ctx.save();
  ctx.strokeStyle = "rgba(255,255,255,0.09)";
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 8]);
  ctx.beginPath();
  ctx.arc(cx, cy, outerR, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
  for (let i = 0; i < count; i++) {
    const ang = -Math.PI / 2 + (i * Math.PI * 2) / count;
    const cos = Math.cos(ang);
    const sin = Math.sin(ang);
    ctx.strokeStyle = "rgba(255,255,255,0.05)";
    ctx.beginPath();
    ctx.moveTo(cx + cos * hitR * 0.8, cy + sin * hitR * 0.8);
    ctx.lineTo(cx + cos * outerR, cy + sin * outerR);
    ctx.stroke();
  }
  ctx.save();
  ctx.shadowColor = type === "ring" ? "rgba(143,182,194,0.8)" : "rgba(255,200,87,0.8)";
  ctx.shadowBlur = 16;
  ctx.strokeStyle = "rgba(255,255,255,0.55)";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(cx, cy, hitR, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
  const core = ctx.createRadialGradient(cx, cy, 0, cx, cy, hitR * 0.68);
  core.addColorStop(0, "rgba(255,200,87,0.26)");
  core.addColorStop(0.55, "rgba(143,182,194,0.1)");
  core.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = core;
  ctx.beginPath();
  ctx.arc(cx, cy, hitR * 0.68, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "rgba(255,255,255,0.16)";
  ctx.font = '700 9px "Space Grotesk", sans-serif';
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(type === "ring" ? "RING" : "TRACKLESS", cx, cy);

  const padR = count === 12 ? 13 : 16;
  const keyCodes = type === "ring" ? RING_KEYS : LANE_KEYS[8];
  const now = performance.now();
  for (let i = 0; i < count; i++) {
    const ang = -Math.PI / 2 + (i * Math.PI * 2) / count;
    const px = cx + Math.cos(ang) * hitR;
    const py = cy + Math.sin(ang) * hitR;
    const active = state.pressed[i] && now - state.pressed[i] < 140;
    ctx.save();
    if (active) {
      ctx.shadowColor = NOTE_COLORS[i % NOTE_COLORS.length];
      ctx.shadowBlur = 16;
    }
    ctx.fillStyle = active ? "rgba(255,255,255,0.24)" : "rgba(10,21,27,0.88)";
    ctx.strokeStyle = active ? "#ffffff" : "rgba(255,255,255,0.28)";
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(px, py, padR, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
    ctx.fillStyle = active ? "#ffffff" : "rgba(222,232,224,0.82)";
    ctx.font = '700 9px "Space Grotesk", sans-serif';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(KEY_LABEL[keyCodes[i]] || String(i + 1), px, py + 0.5);
  }
  ctx.restore();

  for (const n of state.notes) {
    if (n.missed) continue;
    if (n.time - t > travel + 0.08) break;
    if (!n.hit && n.time - t < -0.25) continue;
    const ang = -Math.PI / 2 + (n.lane * Math.PI * 2) / count;
    const cos = Math.cos(ang);
    const sin = Math.sin(ang);
    const color = NOTE_COLORS[n.lane % NOTE_COLORS.length];
    if (n.hit) {
      if (n.hold && n.activeHold) {
        const tailR = clamp(hitR + ((n.holdEnd - t) / travel) * (outerR - hitR), hitR, outerR);
        drawRadialTail(ctx, cx, cy, ang, hitR, tailR, color);
      }
      continue;
    }
    const r = hitR + ((n.time - t) / travel) * (outerR - hitR);
    if (r > outerR + 26 || r < hitR - 34) continue;
    if (n.hold) {
      const tailR = hitR + ((n.holdEnd - t) / travel) * (outerR - hitR);
      drawRadialTail(ctx, cx, cy, ang, clamp(r, hitR, outerR), clamp(tailR, hitR, outerR), color);
    }
    const nx = cx + cos * r;
    const ny = cy + sin * r;
    ctx.save();
    ctx.shadowColor = color;
    ctx.shadowBlur = 18;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(nx, ny, count === 12 ? 8.5 : 10, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.fillStyle = "rgba(255,255,255,0.85)";
    ctx.beginPath();
    ctx.arc(nx - 2, ny - 2, 2.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  for (const e of state.effects) {
    const age = t - e.t0;
    if (age < 0 || age > 0.62) continue;
    const ang = -Math.PI / 2 + (e.lane * Math.PI * 2) / count;
    const ex = cx + Math.cos(ang) * hitR;
    const ey = cy + Math.sin(ang) * hitR;
    if (e.judge === "tap") {
      ctx.strokeStyle = `rgba(255,255,255,${Math.max(0, 0.32 * (1 - age / 0.25))})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(ex, ey, 8 + age * 38, 0, Math.PI * 2);
      ctx.stroke();
      continue;
    }
    const col = e.judge === "perfect" ? "#FFC857" : e.judge === "great" ? "#8FB6C2" : e.judge === "good" ? "#E8A83B" : "#FF7A45";
    ctx.save();
    ctx.globalAlpha = Math.max(0, 1 - age / 0.62);
    ctx.strokeStyle = col;
    ctx.lineWidth = 2.4;
    ctx.shadowColor = col;
    ctx.shadowBlur = 12;
    ctx.beginPath();
    ctx.arc(ex, ey, 10 + age * 46, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = Math.max(0, 1 - age / 0.46);
    ctx.shadowBlur = 0;
    ctx.fillStyle = col;
    ctx.font = '800 9px "Space Grotesk", "Noto Sans SC", sans-serif';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const txt = e.judge === "perfect" ? "PERFECT" : e.judge === "great" ? "GREAT" : e.judge === "good" ? "GOOD" : "MISS";
    const tx = ex + Math.cos(ang) * (18 + age * 20);
    const ty = ey + Math.sin(ang) * (18 + age * 20) - age * 18;
    ctx.fillText(txt, tx, ty);
    ctx.restore();
  }
}

export function drawDemoScene(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  dpr: number,
  t: number,
  track: DrawState["track"] | null,
  state: DrawState
): DemoLayout | null {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  drawBackground(ctx, W, H, t);
  if (!track) return null;
  const L = computeLayout(W, H, track);
  if (L.type === "lane") drawLane(ctx, L, t, state, H);
  else drawRadial(ctx, L, t, state);
  return L;
}

/** Exact Demo laneFromPoint (pointer position -> lane/direction index, or -1). */
export function laneFromPoint(x: number, y: number, L: DemoLayout | null, cssH: number): number {
  if (!L) return -1;
  if (L.type === "lane") {
    if (x < L.left || x > L.left + L.totalW) return -1;
    if (y < 8 || y > cssH - 4) return -1;
    return clamp(Math.floor((x - L.left) / L.laneW), 0, L.lanes - 1);
  }
  const dx = x - L.cx;
  const dy = y - L.cy;
  const dist = Math.hypot(dx, dy);
  if (dist < 14 || dist > L.outerR + 80) return -1;
  const ang = Math.atan2(dy, dx) + Math.PI / 2;
  const full = Math.PI * 2;
  const norm = ((ang % full) + full) % full;
  return Math.round(norm / (full / L.count)) % L.count;
}
