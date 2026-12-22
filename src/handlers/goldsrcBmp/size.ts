// the game also keeps three smaller copies, each half the last: 16 -> 8 -> 4 -> 2
const SIZE_STEP = 16;
const MAX_SIZE = 512;

/** The closest size GoldSrc accepts: at most 512px, both sides multiples of 16. */
export function fitSize(width: number, height: number) {
  const scale = Math.min(1, MAX_SIZE / Math.max(width, height));
  const snap = (side: number) =>
    Math.max(SIZE_STEP, Math.round((side * scale) / SIZE_STEP) * SIZE_STEP);
  return { width: snap(width), height: snap(height) };
}
