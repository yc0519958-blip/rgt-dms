const clean = value => typeof value === 'string' ? value.trim() : ''
const DAY = 86400000

export function readMarketPlan(input, today = new Date()) {
  let plan
  try { plan = JSON.parse(input.trim().replace(/^\x60\x60\x60(?:json)?\s*|\s*\x60\x60\x60$/gi, '')) }
  catch { throw new Error('请输入完整的 JSON 方案') }
  if (plan?.site !== 'US' || !Array.isArray(plan.directions) || !plan.directions.length || plan.directions.length > 100) {
    throw new Error('方案须指定 US 站点，并包含 1 至 100 个方向')
  }
  return plan.directions.map(item => {
    const name = clean(item?.name), reason = clean(item?.reason)
    if (!name || !reason || !Array.isArray(item.keywords) || !item.keywords.length ||
        item.keywords.some(k => !clean(k) || /[\r\n]/.test(k) || clean(k).length > 120)) {
      throw new Error('每个方向均须填写名称、推荐原因和单行关键词')
    }
    const date = clean(item.observedOn), stamp = Date.parse(date + 'T00:00:00Z')
    const age = (Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()) - stamp) / DAY
    let source = ''
    if (clean(item.sourceUrl)) {
      try {
        const url = new URL(item.sourceUrl)
        if (url.protocol !== 'https:' || url.username || url.password) throw new Error()
        source = url.href
      } catch { throw new Error('依据链接须使用有效 HTTPS 地址') }
    }
    const dated = /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(stamp) &&
      new Date(stamp).toISOString().slice(0,10) === date
    const recent = source && dated && age >= 0 && age <= 14 && clean(item.signal)
    return { name, reason, keywords:item.keywords.map(clean), source, date, signal:clean(item.signal),
      status: recent ? '近期线索 · 待核实' : '待验证方向' }
  })
}

export function mergeMarketKeywords(existing, directions) {
  const result = new Map()
  for (const text of [...existing.split(/\r?\n/), ...directions.flatMap(d => d.keywords)]) {
    const word = text.trim().replace(/\s+/g, ' ')
    if (word && !result.has(word.toLowerCase())) result.set(word.toLowerCase(), word)
  }
  if (result.size > 100) throw new Error('合并后超过每批 100 个关键词，请拆分方案')
  const value = [...result.values()].join('\n')
  if (value.length > 12000) throw new Error('关键词超出本批字符限制，请拆分方案')
  return value
}
