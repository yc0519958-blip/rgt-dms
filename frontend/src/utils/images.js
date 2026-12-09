/** Max 20 image links; index 0 is main image. */
export const MAX_IMAGES = 20

export function parseImages(imagesJson) {
  if (!imagesJson) return []
  try {
    const data = typeof imagesJson === 'string' ? JSON.parse(imagesJson) : imagesJson
    if (!Array.isArray(data)) return []
    return data
      .map((item) => {
        if (typeof item === 'string') return item.trim()
        if (item && typeof item.url === 'string') return item.url.trim()
        return ''
      })
      .filter(Boolean)
      .slice(0, MAX_IMAGES)
  } catch {
    return []
  }
}

export function mainImage(imagesJson) {
  const list = parseImages(imagesJson)
  return list[0] || ''
}

export function toImagesJson(urls) {
  const list = (urls || [])
    .map((u) => (u || '').trim())
    .filter(Boolean)
    .slice(0, MAX_IMAGES)
  return JSON.stringify(list)
}

export function emptyImageSlots(count = 5) {
  return Array.from({ length: Math.min(Math.max(count, 1), MAX_IMAGES) }, () => '')
}

/**
 * Build name → imageUrl map from attrs.skuProps (1688 style).
 * Values may be under `values` or `value`.
 */
export function skuPropImageMap(skuProps) {
  const map = {}
  if (!Array.isArray(skuProps)) return map
  for (const prop of skuProps) {
    const values = prop?.values || prop?.value || []
    if (!Array.isArray(values)) continue
    for (const v of values) {
      const name = String(v?.name || v?.value || '').trim()
      const imageUrl = String(v?.imageUrl || v?.imgUrl || '').trim()
      if (name && imageUrl) map[name] = imageUrl
    }
  }
  return map
}

/**
 * Enrich skus with imageUrl: prefer row.imageUrl, else match skuProps by name/specAttrs.
 */
export function enrichSkusWithImages(skus, skuProps) {
  if (!Array.isArray(skus) || !skus.length) return []
  const propImages = skuPropImageMap(skuProps)
  return skus.map((row) => {
    const existing = String(row?.imageUrl || '').trim()
    if (existing) return { ...row, imageUrl: existing }
    const name = String(row?.name || row?.specAttrs || '').trim()
    const fromProp =
      (name && propImages[name]) ||
      (row?.specAttrs && propImages[String(row.specAttrs).trim()]) ||
      ''
    return fromProp ? { ...row, imageUrl: fromProp } : { ...row }
  })
}
