// Lighting presets per mood. The renderer interpolates between them (2.5 s) so a
// phase change reads as time passing: the sun sinks, the moon rises, lanterns light up.
// All values are luminances (0 = ink, 1 = paper) or screen positions in scene pixels.

const BASE = {
  skyTop: 0.7, skyHor: 0.95, horizon: 0.45,
  seaFar: 0.85, seaNear: 0.5, waveAmp: 0.2, waveSpeed: 1,
  sunX: 338, sunY: 30, sunR: 9, sunVis: 1, sunGlow: 0.25, sunGlowR: 40, sunRays: 0.4, sunRing: 1, sunBars: 0,
  moonX: 52, moonY: 150, moonR: 10, moonVis: 0, moonGlow: 0.3, moonGlowR: 30, moonPhase: 0, moonCrater: 0.3,
  stars: 0, clouds: 0.45, cloudLum: 1, cloudShade: 0.3, cloudEdge: 0.35, cloudSpeed: 1,
  hull: 1, sail: 1, figOutline: 1.1, lantern: 0, fog: 0, fogLum: 1,
  glitter: 0.7, seaLine: 0, seaGap: 0.22, gulls: 0, bats: 0, swirl: 0, coast: 0, rock: 1, reflect: 0.55,
};

const m = (o) => ({ ...BASE, ...o });

export const MOODS = {
  // In harbour: gentle morning, coast with lighthouse, calm water.
  morning: m({
    skyTop: 0.95, skyHor: 1.0, horizon: 0.45, seaFar: 0.95, seaNear: 0.7, seaGap: 0.3, waveAmp: 0.13, waveSpeed: 0.55,
    sunX: 70, sunY: 74, sunR: 8, sunGlow: 0.2, sunGlowR: 44, sunRays: 0.3,
    clouds: 0.36, cloudShade: 0.22, hull: 1.0, sail: 1.04,
    fog: 0.3, fogLum: 1, glitter: 0.55, gulls: 1, coast: 1, rock: 0.45,
  }),
  // Discussion: high sun, fair-weather clouds, gulls.
  day: m({
    skyTop: 0.88, skyHor: 1.0, seaFar: 0.9, seaNear: 0.55, waveAmp: 0.2,
    sunX: 340, sunY: 28, sunR: 9, sunGlow: 0.24, sunGlowR: 36, sunRays: 0.45,
    clouds: 0.75, cloudShade: 0.4, hull: 1.0, sail: 1.06, glitter: 0.75, gulls: 1, rock: 1,
  }),
  // Voting: low swollen sun, dark sky above, long glittering sun-road. Tense.
  dusk: m({
    skyTop: 0.12, skyHor: 0.9, horizon: 0.35, seaFar: 0.62, seaNear: 0.22, seaLine: 0, seaGap: 0.2, waveAmp: 0.24, waveSpeed: 1.2,
    sunX: 336, sunY: 102, sunR: 17, sunGlow: 0.32, sunGlowR: 60, sunRays: 0.2, sunRing: 1, sunBars: 1,
    clouds: 0.55, cloudLum: 0.42, cloudShade: 0.25, cloudEdge: 0.15,
    hull: 0.5, sail: 0.78, figOutline: 1.1, lantern: 0.35, glitter: 1.1, gulls: 0.25, rock: 1.3, reflect: 0.7,
  }),
  // Night: moon, stars, fog, lanterns lit.
  night: m({
    skyTop: 0.0, skyHor: 0.14, horizon: 0.3, seaFar: 0.12, seaNear: 0.0, seaLine: 1.0, seaGap: 0.62, waveAmp: 0.13, waveSpeed: 0.7,
    sunX: 344, sunY: 180, sunVis: 0, sunGlow: 0, sunRays: 0, sunRing: 0,
    moonX: 52, moonY: 34, moonR: 10, moonVis: 1, moonGlow: 0.22, moonGlowR: 20,
    stars: 1, clouds: 0.28, cloudLum: 0.06, cloudShade: 0.0, cloudEdge: 0.6,
    hull: 0.32, sail: 0.74, figOutline: 1.1, lantern: 1, fog: 0.22, fogLum: 0.45,
    glitter: 0.95, rock: 0.7, reflect: 0.8,
  }),
  // Crew won: sunrise, bright and clean.
  dawn: m({
    skyTop: 0.62, skyHor: 1.02, horizon: 0.5, seaFar: 0.96, seaNear: 0.62,
    sunX: 352, sunY: 94, sunR: 12, sunGlow: 0.35, sunGlowR: 56, sunRays: 0.8, sunBars: 0.5,
    clouds: 0.34, cloudShade: 0.25, hull: 1.0, sail: 1.08, lantern: 0.1,
    fog: 0.15, glitter: 1.1, gulls: 1, coast: 0.6, rock: 0.55,
  }),
  // Vampires won: huge blood moon behind the mizzen, bats.
  blood: m({
    skyTop: 0.0, skyHor: 0.2, horizon: 0.3, seaFar: 0.1, seaNear: 0.0, seaLine: 0.95, seaGap: 0.66, waveAmp: 0.14, waveSpeed: 0.8,
    sunX: 344, sunY: 180, sunVis: 0, sunGlow: 0, sunRays: 0, sunRing: 0,
    moonX: 296, moonY: 70, moonR: 34, moonVis: 1, moonGlow: 0.32, moonGlowR: 58, moonCrater: 0.5,
    stars: 0.45, clouds: 0.22, cloudLum: 0.14, cloudShade: 0.05, cloudEdge: 0.0,
    hull: 0.18, sail: 0.5, figOutline: 1.1, lantern: 0.6, fog: 0.3, fogLum: 0.35,
    glitter: 1.2, bats: 1, rock: 1.4, reflect: 0.85,
  }),
  // Jester won: eerie swirling sky, crescent moon, tipsy rolling.
  jester: m({
    skyTop: 0.42, skyHor: 0.82, horizon: 0.3, seaFar: 0.72, seaNear: 0.4, seaLine: 0.0, seaGap: 0.3, waveAmp: 0.24, waveSpeed: 1.4,
    sunX: 344, sunY: 180, sunVis: 0, sunGlow: 0, sunRays: 0, sunRing: 0,
    moonX: 56, moonY: 36, moonR: 11, moonVis: 1, moonGlow: 0.25, moonGlowR: 34, moonPhase: 0.85,
    stars: 0.35, clouds: 0, swirl: 1, hull: 0.5, sail: 0.75, figOutline: 1.1, lantern: 0.7,
    fog: 0.35, fogLum: 0.85, glitter: 0.5, rock: 1.9, reflect: 0.6,
  }),
};

export const MOOD_KEYS = Object.keys(BASE);

/** Copy `src` mood values into a plain params object (allocated once). */
export function copyParams(dst, src) {
  for (let i = 0; i < MOOD_KEYS.length; i++) dst[MOOD_KEYS[i]] = src[MOOD_KEYS[i]];
  return dst;
}

/** dst = a + (b - a) * k for every mood key. */
export function lerpParams(dst, a, b, k) {
  for (let i = 0; i < MOOD_KEYS.length; i++) {
    const key = MOOD_KEYS[i];
    dst[key] = a[key] + (b[key] - a[key]) * k;
  }
  return dst;
}
