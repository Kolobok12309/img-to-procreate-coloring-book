interface Raster {
  readonly width: number
  readonly height: number
  readonly rgb: Uint8Array
}

// Only small, low-contrast patches qualify. Precompute the colour pairs
// once per image rather than measuring Lab distance on every boundary.
export function patchFilter(centers: Float32Array, level: number) {
  // Even with smoothing off, the area filter needs to distinguish an
  // extension of a similar fill from an isolated speck on the background.
  const tolerance = Math.max(8, 4 * level)
  const count = centers.length / 3
  const pairs = new Uint8Array(count * count)
  for (let a = 0; a < count; a++) for (let b = 0; b < count; b++) {
    let distance = 0
    for (let c = 0; c < 3; c++) {
      distance += (Number(centers[a * 3 + c]) - Number(centers[b * 3 + c])) ** 2
    }
    if (distance <= tolerance ** 2) pairs[a * count + b] = 1
  }
  return {
    area: level < 2 ? 0 : (6 * level) ** 2,
    similar: (a: number, b: number) => pairs[a * count + b] === 1,
  }
}

interface RegionMap {
  readonly width: number
  readonly labels: Int32Array
  readonly component: Int32Array
  readonly pixels: readonly number[][]
  readonly minArea: number
}

// Grow stable fills through chains of small, similar-coloured regions before
// ordinary border voting. Compare with the seed colour throughout: a series
// of slight changes must not bridge two contrasting fills.
export function attachSimilarRegions(map: RegionMap, filter: ReturnType<typeof patchFilter>, queue: Int32Array) {
  const { width, labels, component, pixels, minArea } = map
  const attached = new Uint8Array(pixels.length)
  let end = 0
  function extend(i: number, j: number) {
    const id = component[j] ?? -1
    const region = pixels[id]
    if (!region || region.length >= minArea || attached[id]) return
    const seed = Number(labels[i])
    if (!filter.similar(seed, Number(labels[j]))) return
    attached[id] = 1
    queue[end++] = id
    for (const p of region) labels[p] = seed
  }
  // Only inspect small components to find seeds. Large flat backgrounds
  // can account for most of a high-resolution canvas.
  for (const [id, region] of pixels.entries()) {
    if (region.length >= minArea) continue
    for (const i of region) {
      const x = i % width
      for (const j of [x ? i - 1 : -1, x + 1 < width ? i + 1 : -1, i - width, i + width]) {
        if ((pixels[component[j] ?? -1]?.length ?? 0) >= minArea) extend(j, i)
        if (attached[id]) break
      }
      if (attached[id]) break
    }
  }
  for (let head = 0; head < end; head++) {
    for (const i of pixels[Number(queue[head])] ?? []) {
      const x = i % width
      if (x) extend(i, i - 1)
      if (x + 1 < width) extend(i, i + 1)
      extend(i, i - width)
      extend(i, i + width)
    }
  }
  return attached
}

// JPEG chroma bleed can extend several pixels beyond the actual boundary.
export function isFlatSample({ width, height, rgb }: Raster, i: number) {
  const x = i % width
  if (x < 3 || x + 3 >= width || i < 3 * width || i >= (height - 3) * width) return false
  for (const step of [1, width]) for (let d = -3; d <= 3; d++) {
    for (let c = 0; c < 3; c++) {
      if (Math.abs(Number(rgb[i * 3 + c]) - Number(rgb[(i + d * step) * 3 + c])) > 5) return false
    }
  }
  return true
}

// Quantization can split even a smoothed flat area into multiple shades.
// Collapse near-identical Lab centres before assigning pixels to regions.
export function distinctFills(centers: Float32Array) {
  const kept: number[] = []
  for (let i = 0; i < centers.length; i += 3) {
    const l = centers[i] ?? 0, a = centers[i + 1] ?? 0, b = centers[i + 2] ?? 0
    let distinct = true
    for (let j = 0; j < kept.length; j += 3) {
      if (Math.hypot(l - Number(kept[j]), a - Number(kept[j + 1]), b - Number(kept[j + 2])) < 3) {
        distinct = false
        break
      }
    }
    if (distinct) kept.push(l, a, b)
  }
  return Float32Array.from(kept)
}

interface Strokes {
  readonly isLine: Uint8Array
  readonly nearCore: Int32Array
  readonly radius: number
}

// A transition pixel can be closest to a palette colour used far away.
// Find interiors by label, not RGB: JPEG noise varies within one fill.
export function cleanTransitions(image: Raster, labels: Int32Array) {
  const { width, height, rgb } = image
  const stable = new Uint8Array(labels.length)
  for (let y = 3; y < height - 3; y++) for (let x = 3; x < width - 3; x++) {
    const i = y * width + x
    let solid = true
    for (let d = 1; d <= 3 && solid; d++) {
      solid = labels[i] === labels[i - d] && labels[i] === labels[i + d]
        && labels[i] === labels[i - width * d] && labels[i] === labels[i + width * d]
    }
    if (solid) stable[i] = 1
  }
  for (let i = 0; i < labels.length; i++) {
    if (stable[i]) continue
    const x = i % width, y = Math.floor(i / width)
    const own = labels[i]
    let first = -1, best = -1, score = Infinity, multiple = false
    let closestColor = Infinity
    for (let yy = Math.max(3, y - 8); yy <= Math.min(height - 4, y + 8); yy++) {
      for (let xx = Math.max(3, x - 8); xx <= Math.min(width - 4, x + 8); xx++) {
        const j = yy * width + xx
        if (!stable[j]) continue
        const candidate = Number(labels[j])
        if (first < 0) first = candidate
        if (candidate !== first) multiple = true
        const dr = Number(rgb[i * 3]) - Number(rgb[j * 3])
        const dg = Number(rgb[i * 3 + 1]) - Number(rgb[j * 3 + 1])
        const db = Number(rgb[i * 3 + 2]) - Number(rgb[j * 3 + 2])
        const color = dr * dr + dg * dg + db * db
        closestColor = Math.min(closestColor, color)
        const distance = color + 4 * ((xx - x) ** 2 + (yy - y) ** 2)
        if (distance < score) { best = candidate; score = distance }
      }
    }
    // At a single fill remove only minor noise. Allow stronger mixing at a
    // boundary, but keep contrasting thin marks with no nearby colour match.
    const tolerance = multiple ? 90 : 24
    if (best !== own && closestColor < tolerance ** 2) labels[i] = best
  }
}

// For black ink over a flat fill, the RGB channels all fade by the same
// fraction. Only infer coverage between a darker stroke and a lighter fill.
export function recoverInk(image: Raster, strokes: Strokes, alpha: Uint8Array) {
  const { width, height, rgb } = image
  const { isLine, nearCore, radius } = strokes
  const peak = (i: number) => Math.max(rgb[i * 3] ?? 0, rgb[i * 3 + 1] ?? 0, rgb[i * 3 + 2] ?? 0)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x
    if ((nearCore[i] ?? 0) <= radius) continue
    const value = peak(i)
    if (isLine[i]) alpha[i] = 255
    if (value <= 16 || value === 255) continue
    let best = 0
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (x + dx < 0 || x + dx >= width || y + dy < 0 || y + dy >= height) continue
      const step = dy * width + dx
      if (!isLine[i - step] || peak(i - step) >= value) continue
      if (x - dx < 0 || x - dx >= width || y - dy < 0 || y - dy >= height) continue
      const fill = i + step
      if (isLine[fill]) continue
      const light = peak(fill)
      if (light <= value + 3 || light <= best) continue
      const ratio = value / light
      let error = 0
      for (let c = 0; c < 3; c++) {
        error = Math.max(error, Math.abs((rgb[3 * i + c] ?? 0) - ratio * (rgb[3 * fill + c] ?? 0)))
      }
      if (error <= 12) best = light
    }
    if (best) alpha[i] = Math.round(255 * (1 - value / best))
  }
}

// A 1:2:1 kernel restricted to similar colours; never sample through ink.
export function smoothFills(image: Raster, ink: Uint8Array) {
  const { width, height, rgb } = image
  const source = rgb.slice()
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x
    if (ink[i]) continue
    const p = i * 3
    const r = source[p] ?? 0, g = source[p + 1] ?? 0, b = source[p + 2] ?? 0
    let red = 0, green = 0, blue = 0, weight = 0
    for (let yy = Math.max(0, y - 1); yy <= Math.min(height - 1, y + 1); yy++) {
      for (let xx = Math.max(0, x - 1); xx <= Math.min(width - 1, x + 1); xx++) {
        const j = yy * width + xx
        if (ink[j]) continue
        const dr = (source[j * 3] ?? 0) - r
        const dg = (source[j * 3 + 1] ?? 0) - g
        const db = (source[j * 3 + 2] ?? 0) - b
        if (dr * dr + dg * dg + db * db > 24 ** 2) continue
        const w = (xx === x ? 2 : 1) * (yy === y ? 2 : 1)
        red += dr * w
        green += dg * w
        blue += db * w
        weight += w
      }
    }
    rgb[p] = Math.round(r + red / weight)
    rgb[p + 1] = Math.round(g + green / weight)
    rgb[p + 2] = Math.round(b + blue / weight)
  }
}
