<template>
 <main class="desk">
  <header>
    <div><small>FYNDIQ · 瑞典站</small><h1>选品中心</h1>
      <span>{{ state.settings?.enabled ? state.settings.time+' · '+state.settings.zone : '未开启定时选品' }}</span>
      <span>　{{ online ? '● 扩展在线' : '○ 等待扩展连接' }}</span>
    </div>
    <div class="tools"><router-link to="/market-research">市场选品</router-link><router-link to="/crawl">平台采集</router-link>
      <button @click="refresh">刷新</button></div>
  </header>
  <nav><button v-for="name in tabs" :key="name" :class="{active:name===tab}" @click="tab=name">{{name}}</button></nav>
  <p role="status" v-if="message">{{ message }}</p>
  <section v-if="tab===tabs[0] || tab===tabs[1]">
    <div class="tools">
      <h2>{{tab}}</h2>
      <select v-model.number="days" @change="getReport"><option :value="7">近 7 天</option><option :value="30">近 30 天</option></select>
      截至 <input type="date" v-model="end" @change="getReport"/>
      <button @click="tab=tabs[2]">录入报价与经营数据</button>
    </div>
    <template v-if="report">
      <div class="metrics">
        <div v-for="[name,value,prev] in metrics" :key="name">{{name}}<b>{{value}}</b><small>{{prev}}</small></div>
      </div>
      <p>本期覆盖 {{ report.current.days }}/{{days}} 天，前期 {{ report.previous.days }}/{{days}} 天。缺失日期不补零。成交转化率按成交访问 ÷ 商品访问计算。</p>
      <template v-if="tab===tabs[0]">
        <div class="tools"><strong>优先跟进 {{report.picks.length}} 款</strong>
          <label><input type="checkbox" v-model="all"/> 查看全部及未入选原因</label>
          <button class="primary" @click="markPicks" :disabled="!report.picks.length || saving">导出并标记优先款</button>
          <button @click="exportRows" :disabled="!shown.length">导出当前清单</button>
        </div>
        <p>只比较已导入的报价与经营数据。运费上限同时满足贡献率和运费占比。先看有成交且贡献为正的款，再看小批验证款。同款组只留一件。导出并标记后，优先清单会补入下一批。入选后仍需核查平台、当地需求和实物。</p>
      </template>
      <p v-else>按商品查看实际贡献、转化与退款。曝光高但无访问时检查首图，访问多但无成交时复核含运价、交期和详情。样本不足先小批测试。</p>
      <div class="scroll" v-if="shown.length"><table><thead><tr><th v-for="h in headers" :key="h">{{h}}</th></tr></thead>
        <tbody><tr v-for="row in shown.slice((page-1)*50,page*50)" :key="row.asin">
          <td><a :href="'https://www.amazon.com/dp/'+row.asin" target="_blank" rel="noopener">{{row.asin}}</a>
          <br><router-link :to="{path:'/candidate-data',query:{platform:'AMAZON',q:row.asin}}">查候选</router-link> <button v-if="row.picked" @click="undo(row.asin)">撤回</button></td>
          <td v-for="(v,i) in cells(row)" :key="i">{{v}}</td>
        </tr></tbody>
      </table></div>
      <el-pagination v-if="shown.length>50" v-model:current-page="page" :page-size="50" :total="shown.length" layout="prev,pager,next"/>
      <div v-if="!shown.length" class="empty">{{report.rows.length?'当前无达标商品，可查看全部及未入选原因。':'暂未导入数据。先从候选生成报价表，再补充实测运费和店铺经营数据。'}}</div>
    </template>
  </section>
  <section v-if="tab===tabs[2]">
    <h2>批量录入</h2>
    <div class="tools">
      <select v-model="kind"><option value="quote">瑞典直发报价</option><option value="sales">店铺每日表现</option></select>
      <button @click="template(false)">下载空表</button>
      <button v-if="kind==='quote'" @click="template(true)">从审核通过的美国站候选生成表</button>
      <input type="file" accept=".csv,.tsv,.txt" @change="upload"/>
    </div>
    <p>每行一个日期和 ASIN。同款填相同组名，无组可留空。日期 YYYY-MM-DD，金额统一用人民币。可直接从 Excel 复制，或用 UTF-8 逗号分隔文件，单元格内不加逗号。每批最多 1000 行。</p>
    <template v-if="kind==='quote'">
      <p>净收入填预计每单结算额，已扣税费及平台费。其他成本含包装、广告和售后预留，不含采购及瑞典直发。按最终包裹填写厘米与克。报价保留 14 天入选资格。</p>
      <p>计费克重取实重与长×宽×高÷体积除数×1000 的较大值。超首重按续重向上取整。首费包含挂号及固定附加费。若有该包裹实际全包报价，首费填全包价、首重填覆盖该包裹的克重、续费填 0。</p>
    </template>
    <p v-else>按下单日归属退款单，实际贡献填该日商品全部订单扣除退款、税费、采购、包装、运费、广告等变动成本后的合计。退款更新时覆盖原日期。成交访问是产生订单的访问次数。</p>
    <strong>{{columns[kind].join(' ｜ ')}}</strong>
    <textarea rows="7" v-model="drafts[kind]" placeholder="在此粘贴数据，缺少真实报价时请先询价"></textarea>
    <div class="tools"><button class="primary" :disabled="saving" @click="submit">校验并保存</button>同一日期、ASIN 和表类型再次提交会替换原行。</div>
  </section>
  <section v-if="tab===tabs[3] && cfg.days">
    <div class="tools"><h2>每日选品计划</h2><el-switch v-model="cfg.enabled" active-text="启用调度"/></div>
    <p>每天最多一轮。扩展在线时按计划打开 ChatGPT 网页并发送研究方向。程序关闭时不运行，错过时间只在补跑窗口内执行。已有研究或采集任务未结束时等待。</p>
    <div class="tools"><label v-for="(day,i) in '一二三四五六日'" :key="day"><input type="checkbox" v-model="cfg.days" :value="i+1"/> 周{{day}}</label></div>
    <div class="grid">
      <label>执行时间<input type="time" v-model="cfg.time"/></label>
      <label>时区<select v-model="cfg.zone"><option v-for="z in ['Asia/Shanghai','Europe/Stockholm','Asia/Singapore','UTC']" :key="z">{{z}}</option></select></label>
      <label v-for="[k,label,min,max] in fields" :key="k">{{label}}<input type="number" v-model.number="cfg[k]" :min="min" :max="max"/></label>
    </div>
    <label>方向及限制（会发给 ChatGPT，请勿填写机密数据）<textarea rows="2" maxlength="180" v-model="cfg.direction" placeholder="例如：轻薄可折叠，避开近期退款多的款式"></textarea></label>
    <label><input type="checkbox" v-model="cfg.observeSample"/> 没有试采时，允许有近期当地来源和政策引用的观察方向各取一个新词，进入候选库</label>
    <p>自动初审大于 0 时，本次采集结束后，新入库且有主图的待评级候选会送至 ChatGPT 网页做图片初审。初审不代表利润达标。进度和暂停请到 <router-link to="/candidate-data">候选数据</router-link> 查看。</p>
    <p v-if="state.reviewCount!=null">上轮发出初审 {{ state.reviewCount }} 款。如扩展意外中断，请在候选数据中核对待评级商品。</p>
    <p>停用调度不会取消已在执行的任务。目标款数和运费、贡献率门槛也适用于清单筛选。设置保存后生效。</p>
    <button class="primary" @click="save" :disabled="saving">保存计划</button>
    <p>最近扩展连接 {{stamp(state.heartbeat)}} · {{state.busy?'有待处理任务':'队列空闲'}}</p>
    <p v-if="state.last">上次调度 {{state.lastSlot}} · {{state.last.status}} · 打开请求 {{state.attempts}} 次 · <router-link to="/market-research">查看研究与恢复结果</router-link></p>
  </section>
  <section v-if="tab===tabs[4]">
   <h2>扩展设备</h2>
   <p role="status">{{ messages[linkState] }}</p>
   <p>在本机 Chrome 加载 RGT 1.8.1 后，登录本控制台即可自动连接。无需填写后端地址或配对码。连续 90 天未使用或撤销后，可在此重新授权。</p>
   <button v-if="linkState==='blocked'" class="primary" @click="restore">重新授权本机扩展</button>
   <div class="device" v-for="d in devices" :key="d.id">{{d.id.slice(0,8)}} · {{d.paired?'已配对':'等待配对'}} · 到期 {{stamp(d.expires)}} <button @click="revoke(d.id)">撤销</button></div>
  </section>
 </main>
</template>
<script setup>
import { ref,computed,watch,onMounted,onUnmounted } from 'vue'
import { ElMessage,ElMessageBox } from 'element-plus'
import http from '../api/http'
import { linkState, messages, connectExtension } from '../extensionLink'
import { useAuthStore } from '../stores/auth'
const auth=useAuthStore()
import {review,parseRows,columns} from './trade.mjs'
const tabs=['优先清单','转化复盘','报价与数据','调度设置','扩展连接']
const tab=ref(tabs[0]), state=ref({}), cfg=ref({}), devices=ref([])
const message=ref(''), saving=ref(false), days=ref(7), all=ref(false), page=ref(1)
const kind=ref('quote'),drafts=ref({quote:'',sales:''}), data=ref(null)
const today=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Stockholm'}).format(new Date())
const end=ref(today())
const fields=[
 ['windowMinutes','补跑窗口（分钟，1–720）',1,720],['terms','每轮关键词上限（1–30）',1,30],
 ['pages','每词页数（1–5）',1,5],['autoGrade','自动初审款数（0 关闭，最多 180）',0,180],['limit','优先清单上限（1–100）',1,100],
 ['freightPct','最高运费占比 %',0,100],['marginPct','最低贡献率 %',0,100]
]
const online=computed(()=>Date.now()-Date.parse(state.value.heartbeat)<180000)
const report=computed(()=>data.value && state.value.settings ? review(data.value,end.value,days.value,state.value.settings):null)
const stamp=v=>v?new Date(v).toLocaleString('zh-CN'):'暂无'
const money=n=>n==null?'—':'¥'+n.toFixed(2)
const pct=n=>n==null?'—':(n*100).toFixed(2)+'%'
const metrics=computed(()=>{
 const {current:a,previous:b}=report.value
 const count=(s,k)=>s.days?s[k]:'—'
 return [['商品访问',count(a,'visits'),'前期 '+count(b,'visits')],['成交转化率',pct(a.cvr),'前期 '+pct(b.cvr)],
  ['订单',count(a,'orders'),'前期 '+count(b,'orders')],['退款率',pct(a.refundRate),'前期 '+pct(b.refundRate)],
  ['实际贡献',money(a.net),'前期 '+money(b.net)]]
})
const headers=['ASIN','同款组','建议','报价日','计费 g','直发','运费上限','需降运费','运费占比','预计贡献/单','贡献率','曝光','访问','转化率','订单','退款单','实际贡献']
const cells=r=>[r.family||'—',r.reason,r.day||'—',r.weight??'—',money(r.freight),money(r.cap),money(r.gap),pct(r.share),money(r.profit),pct(r.margin),r.days?r.impressions:'—',r.days?r.visits:'—',pct(r.cvr),r.days?r.orders:'—',r.days?r.refunds:'—',money(r.net)]
const shown=computed(()=>!report.value?[]:tab.value===tabs[1]||all.value?report.value.rows:report.value.picks)
watch([shown,tab],()=>page.value=1)
let version=0,timer
async function getReport(){
 const v=++version
 data.value=null
 if(!end.value) return
 const value=await http.get('/trade',{params:{days:days.value,end:end.value}})
 if(v===version) data.value=value
}
async function poll(){
 const [info,list]=await Promise.all([http.get('/planner',{silent:true}),http.get('/devices',{silent:true})])
 state.value=info
 if(!cfg.value.days) cfg.value=structuredClone(info.settings)
 devices.value=list
 message.value=''
}
async function refresh(){
 try{ await Promise.all([poll(),getReport()]) }catch{message.value='读取失败，请核对后端版本和连接后刷新。'}
}
onMounted(()=>{
 refresh()
 timer=setInterval(()=>{if(!document.hidden) poll().catch(()=>{message.value='连接中断，等待重试'})},30000)
})
onUnmounted(()=>clearInterval(timer))
async function save(){
 const c=cfg.value
 if(!c.days.length||!c.time||fields.some(([k,,min,max])=>!Number.isInteger(c[k])||c[k]<min||c[k]>max)) return ElMessage.warning('请核对星期、时间和各项数值范围')
 saving.value=true
 try{
   await http.put('/planner',c)
   await poll()
   ElMessage.success('计划已保存')
 }finally{saving.value=false}
}
async function restore(){
 await connectExtension(auth,true)
 await poll()
}
async function revoke(id){
 if(!await ElMessageBox.confirm('撤销后该设备需重新授权。','确认撤销').catch(()=>false))return
 await http.delete('/devices/'+id)
 await connectExtension(auth)
 await poll()
}
function download(name,rows){
 const csv=rows.map(row=>row.map(v=>String(v).replace(/[\r\n,]/g,' ').replace(/^\s*[=+@-]/,"'$&")).join(',')).join('\r\n')
 const url=URL.createObjectURL(new Blob(['\uFEFF'+csv],{type:'text/csv;charset=utf-8'}))
 const a=document.createElement('a')
 a.href=url;a.download=name+'.csv';a.click()
 setTimeout(()=>URL.revokeObjectURL(url),2000)
}
async function markPicks(){
 const picks=report.value.picks
 if(!await ElMessageBox.confirm('标记 '+picks.length+' 款。以后同 ASIN 或同组将不再优先推荐，仍保留复盘。','确认选用').catch(()=>false))return
 saving.value=true
 try{
   await http.post('/trade/picked',{items:picks.map(({asin,family})=>({asin,family}))})
   download('选用清单-'+end.value,[headers,...picks.map(r=>[r.asin,...cells(r)])])
   await getReport()
 }finally{saving.value=false}
}
async function undo(asin){
 await http.delete('/trade/picked/'+asin)
 await getReport()
}
function exportRows(){download(tab.value+'-'+end.value,[headers,...shown.value.map(r=>[r.asin,...cells(r)])])}
async function template(fill){
 const type=kind.value
 const list=[columns[type]]
 if(fill){
   const seen=new Set()
   for(let i=0;i<10;i++){
     const res=await http.get('/candidate-data',{params:{platform:'AMAZON',grade:'QUALIFIED',page:i,size:100}})
     for(const item of res.items){
       if(item.site!=='US'||!item.referenceAsin||seen.has(item.referenceAsin))continue
       seen.add(item.referenceAsin)
       list.push([today(),item.referenceAsin,'',...Array(12).fill('')])
     }
     if((i+1)*100>=res.total) break
   }
   if(list.length===1)return ElMessage.warning('前 1000 条审核通过的候选中没有美国站商品')
   ElMessage.success('已提取 '+seen.size+' 款，请填写包装与成本数据')
 }
 download(type,list)
}
async function upload(event){
 const input=event.target,file=input.files[0]
 input.value=''
 if(!file)return
 if(file.size>2000000)return ElMessage.warning('请分批上传，每批不超过 2 MB')
 drafts.value[kind.value]=await file.text()
}
async function submit(){
 const type=kind.value
 let items
 try{items=parseRows(drafts.value[type],type)}catch(e){return ElMessage.warning(e.message)}
 if(!await ElMessageBox.confirm('保存 '+items.length+' 条，覆盖同日同 ASIN 的同类记录。','确认数据').catch(()=>false))return
 saving.value=true
 try{
  await http.post('/trade/'+type,{items})
  drafts.value[type]=''
  tab.value=type==='sales'?tabs[1]:tabs[0]
  all.value=true
  end.value=items.map(x=>x.day).sort().at(-1)
  await getReport()
  ElMessage.success('已保存，统计截至 '+end.value)
 }finally{saving.value=false}
}
</script>
<style scoped>
.desk{max-width:1340px;margin:auto;padding:20px;color:#19363b;font-size:14px}
header,nav,.tools,.device{display:flex;align-items:center;flex-wrap:wrap;gap:14px}
header,.device{justify-content:space-between}
header{background:#113d41;border-radius:16px;color:white;padding:26px 30px}
header a,header small{color:#abe4d2}
header span{color:#dfebea;font-size:13px}
h1{font-size:28px;margin:6px 0 13px}h2{font-size:19px;margin:0 auto 0 0}
nav{margin:20px 0 0;gap:6px}
button,select,input,textarea{border-radius:7px;border:1px solid #d4dfdf;padding:9px 13px;color:inherit;background:white;font:inherit}
button{cursor:pointer;font-weight:600}button:hover{border-color:#168068}button:disabled{opacity:.5}
nav button{background:transparent;border:none}nav .active,.primary{background:#156752;color:white}
section{padding:24px;background:white;border-radius:12px;margin-top:14px;border:1px solid #e2ebeb;min-width:0}
.metrics,.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(155px,1fr));gap:12px;margin:20px 0}
.grid{grid-template-columns:repeat(auto-fit,minmax(220px,1fr))}
.grid label{display:grid;gap:7px}.metrics div{padding:17px;border-radius:10px;background:#f2f7f6}
b{display:block;font-size:22px;margin:10px 0;font-variant-numeric:tabular-nums}
small,p{color:#586e72;line-height:1.8}
.tools{margin:14px 0}a{color:#116855}
.scroll{overflow:auto;max-height:60vh}
table{border-collapse:collapse;text-align:right;white-space:nowrap;font-size:13px;font-variant-numeric:tabular-nums}
th,td{padding:12px;border-bottom:1px solid #e7eeee}th{position:sticky;top:0;background:#f3f7f6}
td:nth-child(3){font-weight:600;color:#146754}
td:first-child,th:first-child{position:sticky;left:0;background:#f6f9f9;text-align:left;line-height:1.7}th:first-child{z-index:1}
textarea{display:block;width:100%;margin:12px 0;box-sizing:border-box}
.empty,.device{background:#f4f8f8;padding:24px;margin-top:15px;border-radius:9px}
code{font-size:17px;background:#ecf6f3;padding:10px}
@media(max-width:700px){.desk{padding:4px}section,header{padding:14px}.metrics{grid-template-columns:1fr 1fr}}
</style>
