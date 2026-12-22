import { defaultOptions, mergeSmallRegions, processImage } from '../app/lib/image'
import { patchFilter } from '../app/lib/edges'

// Two narrow tips cross several sub-threshold colour bands before reaching
// their bases. The background shares a longer border than the next band.
export function checkConnectedTips() {
  const width = 32, height = 32
  const labels = new Int32Array(width * height)
  for (let y = 2; y < height; y++) {
    const span = y < 22 ? 2 : 5
    const shade = y < 22 ? 1 + (Math.floor(y / 5) % 2) : 1
    for (let dx = 0; dx < span; dx++) {
      labels[y * width + 14 - dx] = shade
      labels[(height - 1 - y) * width + 17 + dx] = shade
    }
  }
  const gold = Float32Array.of(100, 0, 0, 74, 9, 44, 79, 5, 46)
  const expected = labels.map(label => label === 0 ? 0 : 1)
  labels[width + 1] = 2 // A real speck with no path to either base.
  return [0, 1, 3, 5].every(level => {
    const result = labels.slice()
    mergeSmallRegions(result, width, height, 30, undefined, patchFilter(gold, level))
    return result.every((label, i) => label === expected[i])
  })
}

// Two golds are valid swatches on separate facets. The small patch along
// the white edge should join the adjacent gold, never the white background.
export function checkAntlerSmoothing() {
  const width = 256, height = 128
  const data = new Uint8ClampedArray(width * height * 4).fill(255)
  for (let y = 0; y < height; y++) for (let x = 32; x < width; x++) {
    const patch = x < 42 && y >= 48 && y < 60
    const dark = x >= 80 && x < 90 && y >= 48 && y < 60
    const color = dark ? [82, 31, 31] : patch || x >= 160 ? [228, 185, 106] : [213, 161, 95]
    data.set([...color, 255], (y * width + x) * 4)
  }
  const render = (smoothing: number) => {
    const options = { ...defaultOptions, mode: 'generate' as const, colors: 4, minRegion: 1, smoothing }
    return processImage({ width, height, data }, options)
  }
  const before = render(0), after = render(3)
  const red = (x: number) => after.colored[(54 * width + x) * 4]
  return before.contour[(54 * width + 41) * 4 + 3] === 255
    && after.contour[(54 * width + 41) * 4 + 3] === 0
    && red(36) === red(64) && red(36) !== red(20) && red(36) !== red(200)
    && red(85) === 82 && after.palette.length === 4
}

// A transition shade at the feather edge also occurs as a real fill elsewhere.
export function checkFacetBoundary() {
  const width = 300, height = 256
  const data = new Uint8ClampedArray(width * height * 4)
  const brown = [164, 108, 49], dark = [35, 4, 0], middle = [120, 70, 33]
  for (let y = 0; y < height; y++) {
    const edge = 90 + Math.floor(y / 5)
    for (let x = 0; x < width; x++) {
      const shade = x >= 220 ? middle : x >= edge ? dark : x >= edge - 2 ? middle : brown
      data.set([...shade, 255], (y * width + x) * 4)
    }
  }
  const result = processImage({ width, height, data }, { ...defaultOptions, mode: 'generate' })
  let thirdColor = 0, doubled = 0
  for (let y = 0; y < height; y++) {
    const edge = 90 + Math.floor(y / 5)
    let ink = 0
    for (let x = edge - 6; x <= edge + 6; x++) {
      const offset = (y * width + x) * 4
      if (result.colored[offset] === middle[0]) thirdColor++
      if (result.contour[offset + 3]) ink++
    }
    if (ink < 2 || ink > 3) doubled++
  }
  return {
    ok: result.colored[260 * 4] === middle[0] && thirdColor === 0 && doubled === 0,
    detail: `${thirdColor} stray pixels, ${doubled} incorrect rows`,
  }
}
