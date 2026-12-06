/**
 * Seeded random numbers, so the synthetic data is identical on every run
 * for the same day (the seed-data generator uses the same fixed seed).
 */
export const RANDOM_SEED = 20261026;

export type Rng = () => number;

/** mulberry32: small, fast and good enough for synthetic data. */
export function makeRng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function pick<T>(rng: Rng, items: readonly T[]): T {
  return items[Math.floor(rng() * items.length)];
}

export function intBetween(rng: Rng, min: number, max: number): number {
  return min + Math.floor(rng() * (max - min + 1));
}

/** Gamma(shape 2, scale) as the sum of two exponentials. Mean = 2 * scale. */
export function gamma2(rng: Rng, scale: number): number {
  return -scale * (Math.log(1 - rng()) + Math.log(1 - rng()));
}

/** Small Poisson sampler (Knuth), fine for means under ~30. */
export function poisson(rng: Rng, mean: number): number {
  const limit = Math.exp(-mean);
  let k = 0;
  let p = 1;
  do {
    k += 1;
    p *= rng();
  } while (p > limit);
  return k - 1;
}

export function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
