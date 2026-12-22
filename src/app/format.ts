/** One decimal at most, so the screen never shows 2.3333333333333335. */
export const fmt = (n: number) => String(Math.round(n * 10) / 10);
