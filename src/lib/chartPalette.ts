import { oklchToRgb } from './plotlyChrome';

// Fixed categorical order, the same six hues as AgStatsTrendChart. Validated (dataviz
// validate_palette.js) against the site's chart surfaces: light #fefffe, dark #111511. Adjacent CVD
// ΔE ≥ 8.4, normal-vision ΔE ≥ 19.3 in both modes; the first three slots also pass all-pairs.
// Slots 2–5 sit under 3:1 contrast on the light surface, so every chart using them carries visible
// value labels or a named legend row next to each mark.
export const CATEGORICAL = {
  light: ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#6250d6'],
  dark: ['#3987e5', '#d95926', '#199e70', '#c98500', '#d55181', '#9085e9'],
} as const;

export const MAX_HIGHLIGHTED_SERIES = CATEGORICAL.light.length;

export function categoricalPalette(colorMode: string): readonly string[] {
  return colorMode === 'dark' ? CATEGORICAL.dark : CATEGORICAL.light;
}

// Sequential single-hue ramp in the site's primary green (hue 150). t in [0, 1]: 0 recedes toward
// the surface, 1 is the strongest step. Returns the fill plus a text color that stays readable on it.
export function sequentialGreen(t: number, colorMode: string): { fill: string; text: string } {
  const clamped = Math.max(0, Math.min(1, t));
  if (colorMode === 'dark') {
    const l = 0.27 + clamped * 0.5;
    const c = 0.03 + clamped * 0.12;
    return { fill: oklchToRgb(l, c, 150), text: l > 0.58 ? 'rgb(16, 22, 17)' : 'rgb(232, 238, 233)' };
  }
  const l = 0.96 - clamped * 0.54;
  const c = 0.025 + clamped * 0.11;
  return { fill: oklchToRgb(l, c, 150), text: l < 0.58 ? 'rgb(255, 255, 255)' : 'rgb(28, 36, 30)' };
}
