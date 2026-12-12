<template>
  <div class="desk">
    <section class="hero">
      <div class="heading">
        <div class="eyebrow"><i></i> FYNDIQ · 瑞典站</div>
        <div class="row">
          <router-link to="/operations?tab=devices" :class="{online}"><b class="dot"></b>{{online?'扩展在线':'检查扩展连接'}}</router-link>
          <router-link to="/operations">经营分析 ↗</router-link>
        </div>
      </div>
      <div class="intro">
        <div><h1>选品中心</h1><p>ChatGPT 网页选品 · 优先轻小件，降低瑞典直发成本</p></div>
        <button class="score" @click="show('today')">今日入选 <strong>{{desk.approved ?? '—'}}</strong> 款</button>
      </div>
      <form class="controls" @submit.prevent="start(target)">
        <label>选品方向 <span>选填</span><input v-model.trim="direction" maxlength="180" placeholder="留空自动找款，或填「轻薄洗衣袋」"/></label>
        <label>目标款数<input v-model.number="target" type="number" min="1" max="3000" required/></label>
        <button class="start" :disabled="busy || !!active"><el-icon><MagicStick/></el-icon>{{active?'选品任务进行中':'立即开始智能选品'}}</button>
        <button type="button" class="one" :disabled="busy || !!active" @click="start(1)">先选 1 款</button>
      </form>
      <div class="schedule">
        <div><el-icon><Clock/></el-icon>{{planLabel}}<span v-if="desk.zone"> · {{zone}}</span></div>
        <div class="row">
          <button v-if="!hasPlan" :disabled="busy || !desk.tomorrow" @click="tomorrow">预约明天 06:00 · {{target}} 款</button>
          <button :disabled="busy || !desk.day" @click="openPlan">{{hasPlan?'修改自动选品':'设置每日自动选品'}}</button>
        </div>
      </div>
    </section>
    <div v-if="error" class="notice error">暂时无法更新进度，请检查后端连接。<button @click="load()">重新加载</button></div>
    <div v-else-if="desk.day && !online" class="notice">
      <span>{{linkState==='connected'?'等待新版扩展响应，请确认已重新加载 RGT 1.9.0':messages[linkState]}}。可先保存任务，执行时需打开 Chrome 并登录 ChatGPT。</span>
      <router-link to="/operations?tab=devices">查看连接 ↗</router-link>
    </div>
    <section v-if="active" class="progress">
      <div class="between">
        <h2>{{phases[active.task.phase]}} · {{active.task.direction || '智能选品'}}</h2>
        <button class="text" @click="show('running')">查看运行任务 →</button>
      </div>
      <div class="between"><b>已入选 {{active.passed}} / {{active.task.target}} 款</b><span>还差 {{gap(active)}} 款</span></div>
      <progress :value="active.passed" :max="active.task.target"></progress>
      <div class="between"><span>{{active.task.message}}</span><span>已审核 {{active.reviewed}} 款 · 已送审 {{active.task.sent}} 款</span></div>
    </section>
    <div class="notice" v-else-if="desk.tasks?.[0]?.task.phase==='SHORT'">
      上次任务还差 {{gap(desk.tasks[0])}} 款。{{desk.tasks[0].task.message}}
      <button @click="fill(desk.tasks[0])">继续补选</button>
    </div>
    <nav>
      <button v-for="(name,key) in views" :key="key" :class="{chosen:view===key}" @click="show(key)">
        {{name}}<sup v-if="key==='running' && active">1</sup>
      </button>
      <button class="refresh" @click="load()"><el-icon><Refresh/></el-icon>刷新</button>
    </nav>
    <template v-if="view==='running'">
      <section class="box">
        <div class="between"><h2>{{active?'当前任务':'暂无正在运行的选品任务'}}</h2><span>最近 12 次记录 · {{zone}}</span></div>
        <p v-if="desk.external">另有市场研究或采集任务在队列中，可到下方页面查看进度。</p>
        <div class="row shortcuts">
          <router-link to="/market-research">市场研究 ↗</router-link><router-link to="/crawl">平台采集 ↗</router-link>
          <router-link to="/candidate-data">候选数据与审核恢复 ↗</router-link>
        </div>
        <article v-for="entry in desk.tasks" :key="entry.task.id" class="task">
          <div>
            <div class="row"><b>{{entry.task.direction || '自动找款'}} · {{phases[entry.task.phase]}}</b>
              <small>{{entry.task.scheduled?'定时':'手动'}} · {{date(entry.task.started)}} 至 {{date(entry.task.deadline)}}</small>
            </div>
            <p>入选 {{entry.passed}} / {{entry.task.target}} 款 · 已审核 {{entry.reviewed}} 款 · 研究 {{entry.task.rounds}} 轮 · 新采集 {{entry.task.collected}} 款</p>
            <small>{{entry.task.message}}</small>
          </div>
          <button v-if="entry.task.id===desk.active" :disabled="busy" @click="stop(entry.task)">停止补选</button>
          <button v-else-if="!active && gap(entry)" :disabled="busy" @click="fill(entry)">补选 {{gap(entry)}} 款</button>
        </article>
      </section>
    </template>
    <template v-else>
      <div class="between tools">
        <span>{{desk.total ?? 0}} 款 · {{view==='today'?desk.day+' 首次通过，按 ASIN 去重':views[view]+'，按最近审核排序'}}<template v-if="approved"> · 上架前请核价</template></span>
        <div class="row">
          <button v-if="view==='today' && desk.total" class="primary" :disabled="busy" @click="moveToday">今日入选批量送清洗</button>
          <button v-else-if="canMove.length" class="outlined" :disabled="busy" @click="move(canMove)">本页 {{canMove.length}} 款送清洗</button>
          <router-link to="/clean">标准化清洗 ↗</router-link>
        </div>
      </div>
      <div v-if="!items.length" class="box empty">
        <div class="mark"><el-icon><Box/></el-icon></div>
        <h2>{{!desk.day?'正在加载选品…':active && view==='today'?'正在选品，通过后会自动出现在这里':empty[view]}}</h2>
        <template v-if="desk.day && view==='today' && !active">
          <p>在上方点「立即开始智能选品」，或先试选 1 款。无需先填报价。</p>
          <button class="primary" :disabled="busy" @click="start(1)">先试选 1 款</button>
        </template>
        <p v-else-if="active && view==='today'">请保持本机服务、Chrome 和 ChatGPT 登录可用。</p>
      </div>
      <div v-else class="cards">
        <article v-for="p in items" :key="p.asin" class="card">
          <div class="photo">
            <img v-if="p.image && !broken[p.image]" :src="p.image" loading="lazy" referrerpolicy="no-referrer" :alt="p.title" @error="broken[p.image]=true"/>
            <el-icon v-else><Box/></el-icon>
            <small>{{p.rawId?'已送清洗':approved?'初审通过':views[view]}}</small>
          </div>
          <div class="body">
            <small>{{p.asin}} · {{date(p.reviewedAt)}}</small>
            <h3 :title="p.title">{{p.title}}</h3>
            <p class="reason"><b>{{approved?'推荐理由':view==='excluded'?'排除原因':'复核原因'}}</b> {{p.reason || '原记录未附说明'}}</p>
            <dl>
              <dt>{{p.quote?'包裹重量':'商品重量'}}</dt><dd>{{p.quote?p.quote.numbers[3]+' g':p.weight || '待称重'}}</dd>
              <dt>瑞典预计运费</dt><dd><router-link to="/operations?tab=quote">{{p.quote?'¥'+estimate(p.quote.numbers).freight.toFixed(2):'待报价 ↗'}}</router-link></dd>
              <dt>美站同款卖家</dt><dd>{{p.sellerCount==null?'暂无数据':p.sellerCount+' 家'}}</dd>
              <template v-if="p.reviews!=null"><dt>美站评价</dt><dd>{{p.reviews}} 条</dd></template>
            </dl>
            <details v-if="p.competition"><summary>瑞典同方向竞争情况</summary>{{p.competition}}</details>
            <small v-else>瑞典竞争情况待核实</small>
            <div class="between actions">
              <a :href="'https://www.amazon.com/dp/'+encodeURIComponent(p.asin)" target="_blank" rel="noopener noreferrer">看原品 ↗</a>
              <router-link v-if="p.rawId" to="/clean">去清洗 ↗</router-link>
              <button v-else-if="p.live && approved" class="primary" :disabled="busy" @click="move([p])">送清洗</button>
              <button v-else-if="p.live" :disabled="busy" @click="pass(p)">人工通过</button>
              <small v-else>候选已移除</small>
            </div>
          </div>
        </article>
      </div>
      <el-pagination v-if="desk.total>24" background :total="desk.total" :page-size="24" :current-page="page+1" layout="prev, pager, next" @current-change="n=>show(view,n-1)"/>
    </template>
    <el-dialog v-model="editing" title="自动选品" width="min(440px, 94vw)" append-to-body>
      <form class="plan" @submit.prevent="savePlan(plan)">
        <label>执行方式<select v-model="plan.mode"><option value="DAILY">每日自动选品</option><option value="ONCE">仅执行一次</option><option value="OFF">关闭自动选品</option></select></label>
        <template v-if="plan.mode!=='OFF'">
          <label>开始日期<input type="date" :min="desk.day" v-model="plan.firstDay" required/></label>
          <label>开始时间 · {{zone}}<input type="time" v-model="plan.time" required/></label>
          <label>目标款数<input type="number" min="1" max="3000" v-model.number="plan.target" required/></label>
          <label>方向（选填）<input v-model.trim="plan.direction" maxlength="180" placeholder="留空自动找款"/></label>
          <small>每天最多自动启动一次。错过时间后当天在线会补跑，跨天不补跑。请保持电脑、服务和 Chrome 在线。</small>
        </template>
        <p v-if="hasPlan || desk.legacy">保存将替换原计划，已启动的任务会继续。</p>
        <button class="primary" :disabled="busy">保存计划</button>
      </form>
    </el-dialog>
  </div>
</template>

<script setup>
import {computed,onMounted,onUnmounted,ref} from 'vue'
import {Box,Clock,MagicStick,Refresh} from '@element-plus/icons-vue'
import {ElMessage,ElMessageBox} from 'element-plus'
import http from '../api/http'
import {linkState,messages,wakeDesk} from '../extensionLink'
import {estimate} from './trade.mjs'

const views={today:'今日入选',running:'运行任务',history:'历史入选',excluded:'已排除',check:'待复核'}
const empty={today:'今天还没有入选商品',history:'暂时没有历史入选商品',excluded:'暂无排除记录',check:'暂无待复核商品'}
const phases={WAIT:'等待启动',RESEARCH:'市场研究',COLLECT:'美站找款',REVIEW:'网页审核',DONE:'已达标',STOPPED:'已停止',SHORT:'未达标'}
const target=ref(600),direction=ref(''),plan=ref({}),editing=ref(false)
const desk=ref({}),view=ref('today'),page=ref(0),busy=ref(false),broken=ref({}),error=ref(false)
const zone=computed(()=>desk.value.zone==='Asia/Shanghai'?'北京时间':desk.value.zone)
const approved=computed(()=>['today','history'].includes(view.value))
const active=computed(()=>desk.value.tasks?.find(e=>e.task.id===desk.value.active))
const online=computed(()=>linkState.value==='connected' && Date.now()-Date.parse(desk.value.heartbeat)<180000)
const items=computed(()=>(desk.value.items || []).map(p=>({...p,quote:desk.value.quotes?.[p.asin],live:desk.value.liveIds?.includes(p.candidateId)})))
const canMove=computed(()=>approved.value?items.value.filter(p=>p.live && !p.rawId):[])
const hasPlan=computed(()=>{
  const {plan:p,day,lastDay,legacy}=desk.value
  return legacy || p?.mode==='DAILY' || (p?.mode==='ONCE' && p.firstDay>=day && lastDay!==p.firstDay)
})
const planLabel=computed(()=>{
  const {plan:p,legacy}=desk.value
  if(legacy) return '原定时计划生效中'
  if(!hasPlan.value) return p?.mode==='ONCE'?(desk.value.lastDay===p.firstDay?'单次预约已启动':'已错过预约时间'):'未开启自动选品'
  const when=p.mode==='DAILY'?(p.firstDay>desk.value.day?p.firstDay+' 起每天':'每天'):p.firstDay
  return when+' '+p.time+' · '+p.target+' 款 · '+(p.direction || '自动找款')
})
const gap=e=>Math.max(0,e.task.target-e.passed)
const date=value=>new Date(value).toLocaleString('zh-CN',{timeZone:desk.value.zone,month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false})
let timer,revision=0,closed=false
async function load(){
  const seq=++revision
  clearTimeout(timer)
  if(closed) return
  try {
    const result=await http.get('/planner/desk',{params:{view:view.value,page:page.value},silent:true})
    if(closed || seq!==revision) return
    if(!result.items.length && page.value>0) return show(view.value,0)
    desk.value=result
    error.value=false
  } catch { if(seq===revision) error.value=true }
  finally { if(!closed && seq===revision) timer=setTimeout(load,active.value || !online.value?8000:25000) }
}
function show(next,n=0) {
  view.value=next
  page.value=n
  desk.value={...desk.value,items:[],total:0}
  return load()
}
async function action(fn,wake=false) {
  if(busy.value) return
  busy.value=true
  try {
    await fn()
    if(wake && linkState.value==='connected') wakeDesk().then(load,load)
  } catch (err) {
    if(!err?.isAxiosError && err?.message) ElMessage.error(err.message)
  } finally {busy.value=false; await load()}
}
function valid(n) {
  if(Number.isInteger(n) && n>=1 && n<=3000) return true
  ElMessage.warning('请填写 1 到 3000 之间的整数')
  return false
}
function start(n,focus=direction.value) {
  if(!valid(n) || active.value) return
  return action(async()=>{
    await http.post('/planner/start',{requestId:crypto.randomUUID(),direction:focus,target:n})
    ElMessage.success('任务已保存，目标 '+n+' 款')
    await show('today')
  },true)
}
function fill(entry){ return start(gap(entry),entry.task.direction) }
async function confirm(message){
  return ElMessageBox.confirm(message,'确认操作',{confirmButtonText:'确认',cancelButtonText:'取消'}).then(()=>true,()=>false)
}
async function stop(task) {
  if(await confirm('停止后续补选？已派出的采集和网页审核需在对应页面停止。'))
    await action(()=>http.post('/planner/stop/'+task.id))
}
function defaults() {return {time:'06:00',firstDay:desk.value.tomorrow,direction:direction.value,target:target.value}}
function tomorrow(){ return savePlan({...defaults(),mode:'ONCE'}) }
function openPlan(){
  const current=desk.value.plan
  plan.value=hasPlan.value && current?{...current,firstDay:current.firstDay<desk.value.day?desk.value.day:current.firstDay}:{...defaults(),mode:'DAILY'}
  editing.value=true
}
function savePlan(value) {
  if(value.mode!=='OFF' && !valid(value.target)) return
  return action(async()=>{
    await http.put('/planner/plan',value.mode==='OFF'?{...defaults(),target:600,mode:'OFF'}:value)
    editing.value=false
    ElMessage.success(value.mode==='OFF'?'已关闭自动选品':'计划已保存 · '+value.firstDay+' '+value.time+' 起')
  },true)
}
async function move(rows) {
  const ids=rows.filter(p=>p.live && p.grade==='QUALIFIED' && !p.rawId).map(p=>p.candidateId).filter(Number.isSafeInteger)
  return action(()=>sendToClean(ids))
}
async function moveToday(){
  const day=desk.value.day
  return action(async()=>{
    const ids=await http.get('/planner/ready',{params:{day}})
    await sendToClean(ids,day+' 全部未移交的入选商品，共 ')
  })
}
async function sendToClean(ids,label='这 ') {
  if(!ids.length || !ids.every(id=>Number.isSafeInteger(id) && id>0)) return ElMessage.info('没有可送清洗的商品')
  if(!await confirm('将'+label+ids.length+' 款从候选数据移至标准化清洗？选品记录将保留。')) return
  let synced=0,skipped=0
  for(let i=0;i<ids.length;i+=100){
    const result=await http.post('/candidate-data/sync-to-clean',{ids:ids.slice(i,i+100)})
    synced+=result.synced
    skipped+=result.skipped
  }
  ElMessage.info('送清洗 '+synced+' 款，跳过 '+skipped+' 款')
}
async function pass(p) {
  if(!p.live || !await confirm('已核对排除或复核原因，确认通过 '+p.asin+'？')) return
  await action(()=>http.patch('/candidate-data/'+p.candidateId+'/grade',{grade:'QUALIFIED',note:'人工复核通过'}))
}
onMounted(load)
onUnmounted(()=>{closed=true;clearTimeout(timer)})
</script>

<style scoped>
.desk{--ink:#173637;--green:#076f5a;--line:#dce6e4;margin:0 auto;max-width:1520px;color:var(--ink);font-size:14px;line-height:1.5}
.desk *,.plan *{box-sizing:border-box}
h1,h2,h3,p,dl,dd{margin:0}
h1{font-size:30px;letter-spacing:1px} h2{font-size:18px} h3{font-size:15px;line-height:1.5}
button,input,select{font:inherit;color:inherit}
button{display:inline-flex;gap:6px;align-items:center;justify-content:center;white-space:nowrap;font-weight:600;background:white;cursor:pointer;border:1px solid var(--line,#dce6e4);border-radius:9px;padding:9px 14px}
button:hover:not(:disabled){filter:brightness(.94)} button:disabled{opacity:.56;cursor:default}
a,.text{color:var(--green);text-decoration:none;font-weight:600;white-space:nowrap}
a:hover,.text:hover{text-decoration:underline}
.heading,.between,.row,.intro,.schedule,.task{display:flex;align-items:center;gap:12px;justify-content:space-between;flex-wrap:wrap}
.row{justify-content:flex-start;gap:18px}
.hero{background:radial-gradient(ellipse at right bottom,#18645b,transparent 56%),#103f40;color:#fff;padding:24px 30px 20px;border-radius:18px}
.hero a,.hero button{color:#def1e9;font-weight:500}
.eyebrow{display:flex;align-items:center;gap:10px;color:#bae2d8;letter-spacing:1px;font-size:13px}
.eyebrow i{display:inline-block;width:24px;height:15px;background:linear-gradient(transparent 40%,#ffda50 40% 60%,transparent 60%),linear-gradient(90deg,#1674aa 30%,#ffda50 30% 42%,#1674aa 42%);border-radius:2px}
.dot{display:inline-block;width:7px;height:7px;background:#f9c767;border-radius:100%;margin-right:7px}
.online .dot{background:#83eaae}
.intro{margin:16px 0 19px}.intro p{color:#c6deda}
.hero .score,.hero .schedule button,.text{border:none;background:none;padding:0}
.score strong{font-size:36px;color:#bcf497;line-height:1.25}
.controls{display:grid;grid-template-columns:minmax(170px,1fr) 126px auto auto;gap:12px;align-items:end}
.controls label,.plan label{font-size:14px;font-weight:600;display:block}
.controls label span{font-size:12px;font-weight:400;opacity:.75}
input,select{font-size:15px;background:white;padding:0 14px;width:100%;color:#183938;border-radius:10px;border:1px solid #d5e1df;margin-top:7px;height:46px;font-weight:400}
.controls button{height:46px;font-size:16px;padding:0 22px}
.hero .start{font-weight:700;background:#b9f490;color:#103f34;border:0}
.hero .one{background:transparent;border-color:#86b2ab}
.schedule{border-top:1px solid #ffffff29;margin-top:20px;padding-top:16px;color:#c2e3dc;overflow-wrap:anywhere}
.schedule .el-icon{vertical-align:-2px;margin-right:7px}
.hero .schedule button{color:#c4fcac}.hero .schedule button:hover{text-decoration:underline}
.box,.progress,.card,.notice{background:white;border:1px solid var(--line);border-radius:15px;padding:22px}
.progress,.notice{margin-top:14px}
.notice{display:flex;justify-content:space-between;flex-wrap:wrap;align-items:center;gap:12px;background:#fff9eb;border-color:#f1e6ce;color:#78531a;padding:12px 18px}
.error{color:#943123}
.progress .between:first-child{margin-bottom:15px;overflow-wrap:anywhere}
progress{accent-color:var(--green);width:100%;height:11px;margin:6px 0}
small,.progress span,.tools,.empty p,.task p,.box>span,dt{color:#617575}
nav{display:flex;gap:8px;margin:20px 0 14px;border-bottom:1px solid var(--line);overflow:auto}
nav button{border-radius:0;background:none;border:0;border-bottom:3px solid transparent;padding:12px 14px;font-size:15px}
nav button:hover,nav .chosen{color:var(--green);border-color:currentColor}
.refresh{margin-left:auto}sup{border-radius:20px;background:#ddf5e8;color:var(--green);padding:0 6px}
.tools{margin-bottom:14px}.outlined{color:var(--green)}
.empty{text-align:center;padding:46px 18px}.empty p,.task p,.box>p{margin:8px 0 14px}
.mark{font-size:34px;color:var(--green);display:inline-flex;padding:14px;border-radius:50%;background:#e9f8ee;margin-bottom:13px}
.primary{background:#076f5a;color:white;border:none}
.shortcuts{margin:16px 0}.task{border-top:1px solid var(--line);padding:18px 0;overflow-wrap:anywhere}
.cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(295px,100%),1fr));gap:16px}
.card{padding:0;display:flex;flex-direction:column;overflow:hidden}
.photo{height:205px;display:grid;place-items:center;position:relative;background:#fbfcfc}
.photo img{width:100%;height:200px;object-fit:contain}.photo .el-icon{color:#aac1bb;font-size:44px}
.photo small{position:absolute;top:10px;left:10px;background:#e3f5ec;color:#166b5d;border-radius:6px;padding:4px 8px;font-weight:600}
.body{display:flex;flex:1;flex-direction:column;padding:17px;overflow-wrap:anywhere}
.body h3{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;margin:6px 0 12px}
.reason{font-size:14px}.reason b{color:var(--green)}
dl{display:grid;grid-template-columns:auto 1fr;gap:6px;background:#f4f8f6;padding:12px;border-radius:9px;margin:14px 0}
dd{text-align:right;font-weight:600}
details,.body small{font-size:13px;margin-bottom:6px}summary{cursor:pointer}
.actions{margin-top:auto;padding-top:12px}
.plan{display:grid;gap:13px;color:#173637}
.el-pagination{margin-top:24px;justify-content:center;overflow:auto}
@media(max-width:990px){
  .controls{grid-template-columns:minmax(0,1fr) 130px}.hero{padding:18px}
  .controls button{font-size:14px;padding:0 8px}
}
@media(max-width:560px){
  .row{gap:10px}.heading,.schedule,.intro p,.tools{font-size:13px}
  .intro{align-items:start}.intro>div{width:100%}
  .score strong{font-size:24px}.controls{grid-template-columns:minmax(0,1fr) 102px;gap:10px}
  .controls label:first-child{grid-column:1/-1}.controls label:nth-child(2){grid-column:1/-1}
  nav{gap:3px;flex-wrap:wrap}
  nav button{padding:10px 5px;font-size:14px}.hero{border-radius:12px;padding:15px}
}
</style>
