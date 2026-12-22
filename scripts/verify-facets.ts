import { defaultOptions, processImage } from '../app/lib/image'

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
