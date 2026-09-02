import { mulberry32 } from "./rng";
import type { CSSProperties } from "react";

/**
 * Deterministic procedural cover art: every track with the same coverSeed
 * gets the same neon gradient composition (cyan/pink/yellow blobs over a
 * deep space gradient). Purely CSS — no image assets needed.
 */
export function coverStyle(seed: number): CSSProperties {
  const rng = mulberry32((seed >>> 0) * 7919 + 17);
  const cyanH = 186 + Math.floor(rng() * 24);
  const pinkH = 305 + Math.floor(rng() * 26);
  const yellowH = 44 + Math.floor(rng() * 16);
  const cx = 18 + rng() * 40;
  const cy = 8 + rng() * 26;
  const px = 58 + rng() * 32;
  const py = 24 + rng() * 36;
  const yx = 24 + rng() * 50;
  const yy = 70 + rng() * 20;

  return {
    background: `radial-gradient(circle at ${cx.toFixed(1)}% ${cy.toFixed(1)}%, hsla(${cyanH},100%,62%,.85), transparent 26%),
      radial-gradient(circle at ${px.toFixed(1)}% ${py.toFixed(1)}%, hsla(${pinkH},100%,66%,.8), transparent 32%),
      radial-gradient(circle at ${yx.toFixed(1)}% ${yy.toFixed(1)}%, hsla(${yellowH},96%,60%,.55), transparent 28%),
      linear-gradient(150deg, #050509, #0c1223 48%, #270831)`,
  } as CSSProperties;
}

/** City skyline silhouette layer, shared across covers. */
export const CITY_SKYLINE: CSSProperties = {
  position: "absolute",
  inset: "28% -12% 0",
  opacity: 0.72,
  background:
    "repeating-linear-gradient(90deg, transparent 0 18px, rgba(214,208,189,.16) 19px 20px, transparent 21px 50px)",
  clipPath:
    "polygon(0 100%,0 72%,7% 72%,7% 45%,15% 45%,15% 64%,22% 64%,22% 35%,32% 35%,32% 56%,41% 56%,41% 26%,54% 26%,54% 61%,63% 61%,63% 40%,74% 40%,74% 66%,85% 66%,85% 31%,95% 31%,95% 100%)",
} as CSSProperties;
