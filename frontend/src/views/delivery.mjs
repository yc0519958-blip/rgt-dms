const columns=['排名','核价状态','ASIN','商品名称','Amazon US 找款链接','主图','搜索词','瑞典方向','推荐理由','综合分',
  'Fyndiq 需求依据','瑞典竞争','平台品类','中国直发初筛','商品标重','计费重 g','预计运费 CNY','预计贡献 CNY',
  '贡献率','瑞典市场来源','额外核对来源','平台政策','发货权限','研究任务号']

function cell(value) {
  let text=String(value ?? '').replace(/[\r\n\t]+/g,' ')
  if (/^\s*[=+@-]/.test(text)) text="'"+text
  return '"'+text.replace(/"/g,'""')+'"'
}

export function deliveryCSV(rows) {
  const data=[columns]
  for(const {state,item:p,score:s,rank} of rows) {
    if(!['SELECT','SAMPLE'].includes(state)) continue
    const c=state==='SELECT'?s.cost:null
    const demand=s.factors.find(f=>f.label==='瑞典需求')?.basis
    data.push([rank,c?'已核价入选':'待核价',p.asin,p.title,'https://www.amazon.com/dp/'+encodeURIComponent(p.asin),
      p.image,p.keyword,s.fit?.direction,p.reason,s.points,demand,p.competition,s.fit?.productBasis,s.fit?.parcelBasis,
      p.weight || '待称重',c?.grams ?? '待实测',c?c.freight.toFixed(2):'待报价',c?c.profit.toFixed(2):'待核价',
      c?(100*c.margin).toFixed(2)+'%':'待核价',s.source,s.manualSource,s.fit?.policy,'店铺中国直发权限待核实',s.researchId])
  }
  return '\uFEFF'+data.map(row=>row.map(cell).join(',')).join('\r\n')
}
