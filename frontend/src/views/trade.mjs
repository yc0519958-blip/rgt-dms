export const columns = {
  quote: ['报价日','ASIN','同款组','净收入','采购','包装及其他成本','克重','长cm','宽cm','高cm','体积除数','首费','首重g','续重g','续费'],
  sales: ['日期','ASIN','同款组','曝光','访问','成交访问','订单','退款单','实际贡献']
}
export function parseRows(text,kind) {
  const lines=text.trim().split(/\r?\n/).filter(s=>s.trim())
  const keys=new Set()
  if (lines[0]?.startsWith(columns[kind][0])) lines.shift()
  if (!lines.length || lines.length>1000) throw Error('每次请填写 1–1000 行')
  return lines.map((line,i)=>{
    const cells=line.split(line.includes('\t')?'\t':',').map(x=>x.trim())
    const [day,raw,family,...nums]=cells
    const asin=raw?.toUpperCase()
    if(cells.length!==columns[kind].length || !/^\d{4}-\d\d-\d\d$/.test(day) ||
        !Number.isFinite(Date.parse(day)) || new Date(day).toISOString().slice(0,10)!==day ||
        !/^[A-Z0-9]{10}$/.test(asin||'') || nums.some(x=>! /^-?\d+(\.\d+)?$/.test(x)))
      throw Error('第 '+(i+1)+' 行格式错误，日期用 YYYY-MM-DD，金额和尺寸填数字，缺报价请先补齐')
    if(keys.has(day+asin)) throw Error('重复行 '+day+' '+asin)
    keys.add(day+asin)
    return {day,asin,family,numbers:nums.map(Number)}
  })
}
export function estimate(numbers) {
  const [income,buy,other,g,l,w,h,div,first,base,step,extra]=numbers
  const weight=Math.max(g,Math.ceil(l*w*h*1000/div-1e-8))
  const freight=first+Math.ceil(Math.max(0,weight-base)/step)*extra
  const profit=income-buy-other-freight
  return {weight,freight,profit,share:freight/income,margin:profit/income,longest:Math.max(l,w,h)}
}
export function period(end,offset) {
  return new Date(Date.parse(end)-offset*86400000).toISOString().slice(0,10)
}
function totals(rows) {
  const [impressions,visits,converted,orders,refunds,net]=rows.reduce((a,r)=>a.map((n,i)=>n+r.numbers[i]),[0,0,0,0,0,0])
  return {impressions,visits,orders,refunds,net:rows.length?net:null,days:new Set(rows.map(r=>r.day)).size,
    cvr:visits?converted/visits:null,refundRate:orders?refunds/orders:null}
}
export function review(data,end,days,cfg) {
  const current=[], previous=[], byAsin=new Map(), quotes=new Map()
  const start=period(end,days-1)
  for(const r of data.sales) {
    if(r.day<start) {previous.push(r);continue}
    current.push(r)
    if(!byAsin.has(r.asin)) byAsin.set(r.asin,[])
    byAsin.get(r.asin).push(r)
  }
  for(const r of data.quotes) if(!quotes.has(r.asin)||quotes.get(r.asin).day<r.day) quotes.set(r.asin,r)
  const rows=Array.from(new Set([...quotes.keys(),...byAsin.keys()]),asin=>{
    const history=byAsin.get(asin)||[], stat=totals(history), q=quotes.get(asin)
    const calc=q?estimate(q.numbers):{}
    if(q) {
      const [income,buy,other]=q.numbers
      const cap=Math.min(income*cfg.freightPct/100,income*(100-cfg.marginPct)/100-buy-other)
      calc.cap=Math.max(0,Math.floor(cap*100+1e-7)/100)
      calc.gap=Math.max(0,calc.freight-calc.cap)
    }
    let reason=''
    if(!q) reason='补齐报价'
    else if(q.day<period(end,13)) reason='更新报价'
    else if(calc.longest>60) reason='包装超长'
    else if(calc.freight<=0) reason='复核运费'
    else if(calc.cap<=0) reason='重算售价与成本'
    else if(calc.share*100>cfg.freightPct+1e-8) reason='换线路或减重'
    else if(calc.profit<=0 || calc.margin*100+1e-8<cfg.marginPct) reason='贡献不足'
    else if(stat.net!=null && stat.net<0) reason='实际亏损'
    else if(stat.orders>0 && stat.refundRate>=0.2) reason='复盘退款'
    else if(stat.visits>=100 && stat.cvr===0) reason='检查价格与详情'
    else if(stat.impressions>=500 && !stat.visits) reason='优化主图与标题'
    const proven=stat.orders>=3 && stat.visits>=100 && stat.net>0 && stat.days>=3
    return {asin,family:q?.family||history[0]?.family||'',day:q?.day,...stat,...calc,reason,proven}
  })
  rows.sort((a,b)=>Number(b.proven)-Number(a.proven) || (a.proven ? b.cvr-a.cvr : 0) ||
    (b.profit||0)-(a.profit||0) || a.asin.localeCompare(b.asin))
  const done=new Set((data.picked||[]).map(r=>r.asin))
  const families=new Set((data.picked||[]).map(r=>r.family).filter(Boolean))
  const groups=new Set(), picks=[]
  for(const row of rows) {
    row.picked=done.has(row.asin)
    if(row.picked || families.has(row.family.trim().toLowerCase())) {
      row.reason=(row.picked?'已选':'同款已选')+(row.reason?' · '+row.reason:'')
      continue
    }
    if(row.reason) continue
    const group=(row.family||row.asin).trim().toLowerCase()
    if(groups.has(group)) { row.reason='同款保留一件'; continue }
    groups.add(group)
    if(picks.length>=cfg.limit) { row.reason='备选'; continue }
    row.reason=row.proven?'跟进放量':'小批验证'
    picks.push(row)
  }
  return {current:totals(current),previous:totals(previous),rows,picks}
}
