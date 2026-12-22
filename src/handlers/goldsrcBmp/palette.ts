/**
 * Full RGB for every pixel costs too much, so a pixel only stores its palette number.
 *
 *   pixels   0  0  1  255
 *   palette  0 = grey, 1 = red, ... 255 = hole
 *
 * 255 isn't a hole because it's blue. The game just doesn't draw it, we gave it blue.
 */

export type Color = [r: number, g: number, b: number];

/** GoldSrc treats the last palette entry as transparent in textures whose name starts with "{". */
const TRANSPARENT_INDEX = 255;
const TRANSPARENT_COLOR: Color = [0, 0, 255];
/** Wally turns every pure blue pixel into a hole, so real blue is stored one step darker. */
const OPAQUE_BLUE: Color = [0, 0, 254];
/** There is no partial transparency, so anything less opaque than this becomes a hole. */
const ALPHA_THRESHOLD = 128;

interface ColorCount {
  color: Color;
  count: number;
}

/** The channel in which the colors differ the most, and by how much. */
function widestChannel(colors: ColorCount[]) {
  let channel = 0;
  let range = -1;
  for (let c = 0; c < 3; c++) {
    let min = 255;
    let max = 0;
    for (const { color } of colors) {
      min = Math.min(min, color[c]);
      max = Math.max(max, color[c]);
    }
    if (max - min > range) {
      channel = c;
      range = max - min;
    }
  }
  return { channel, range };
}

/** Splits colors in two along a channel, with about half of the pixels on each side. */
function splitAtMedian(colors: ColorCount[], channel: number): [ColorCount[], ColorCount[]] {
  const sorted = colors.toSorted((a, b) => a.color[channel] - b.color[channel]);
  const half = sorted.reduce((sum, { count }) => sum + count, 0) / 2;
  let seen = 0;
  let at = 0;
  while (at < sorted.length - 1 && seen < half) seen += sorted[at++].count;
  return [sorted.slice(0, at), sorted.slice(at)];
}

function averageColor(colors: ColorCount[]): Color {
  const sum = [0, 0, 0];
  let total = 0;
  for (const { color, count } of colors) {
    for (let c = 0; c < 3; c++) sum[c] += color[c] * count;
    total += count;
  }
  return [Math.round(sum[0] / total), Math.round(sum[1] / total), Math.round(sum[2] / total)];
}

/**
 * Up to 255 colors: each one gets its own spot.
 * More than that: group similar colors (median cut), each group gets averaged later.
 *
 * Tries to keep special colors, like red in a grey image, but a stray pixel can get lost.
 */
export function groupColors(colors: ColorCount[], limit: number): ColorCount[][] {
  if (colors.length <= limit) return colors.map((color) => [color]);

  const measure = (group: ColorCount[]) => {
    const { channel, range } = widestChannel(group);
    const pixels = group.reduce((sum, { count }) => sum + count, 0);
    return { group, channel, score: range * pixels };
  };

  const boxes = [measure(colors)];
  while (boxes.length < limit) {
    // the box where the most pixels stand to lose the most color
    const worst = boxes.reduce((a, b) => (b.score > a.score ? b : a));
    const [low, high] = splitAtMedian(worst.group, worst.channel);
    boxes.splice(boxes.indexOf(worst), 1, measure(low), measure(high));
  }
  return boxes.map(({ group }) => group);
}

/** Turns RGBA pixels into palette indices. Transparent pixels get the last index. */
export function indexPixels(rgba: Uint8ClampedArray) {
  const counts = new Map<number, number>();
  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i + 3] < ALPHA_THRESHOLD) continue;
    const key = (rgba[i] << 16) | (rgba[i + 1] << 8) | rgba[i + 2];
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  const colors = Array.from(counts, ([key, count]): ColorCount => ({
    color: [key >> 16, (key >> 8) & 255, key & 255],
    count,
  }));

  const palette = Array.from({ length: 256 }, (): Color => [0, 0, 0]);
  palette[TRANSPARENT_INDEX] = TRANSPARENT_COLOR;

  const indexOf = new Map<number, number>();
  groupColors(colors, TRANSPARENT_INDEX).forEach((group, index) => {
    const average = averageColor(group);
    const isPureBlue = average.every((value, c) => value === TRANSPARENT_COLOR[c]);
    palette[index] = isPureBlue ? OPAQUE_BLUE : average;
    for (const { color } of group)
      indexOf.set((color[0] << 16) | (color[1] << 8) | color[2], index);
  });

  const indices = new Uint8Array(rgba.length / 4).fill(TRANSPARENT_INDEX);
  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i + 3] < ALPHA_THRESHOLD) continue;
    indices[i / 4] = indexOf.get((rgba[i] << 16) | (rgba[i + 1] << 8) | rgba[i + 2])!;
  }
  return { palette, indices };
}
