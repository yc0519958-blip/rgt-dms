<template>
  <main class="research">
    <header><div><small>选品中心</small><h1>调查记录</h1></div><button class="quiet" @click="refresh(true)">刷新任务</button></header>
    <section class="brief">
      <p>查看每轮调查、派词依据和观察原因。要从调查一直跑到商品清单，请到 <router-link to="/planner">自动选品</router-link> 启动。</p>
      <details id="research-only"><summary>高级功能 · 单独做市场研究</summary>
      <form @submit.prevent="start">
        <label for="entry">研究模式</label>
        <select id="entry" v-model="entry"><option value="FYNDIQ">Fyndiq 瑞典优先</option><option value="US">美国热卖发现</option><option value="FOCUS">指定方向深挖</option></select>
        <template v-if="entry !== 'FYNDIQ'">
          <label for="destination">销售市场</label>
          <select id="destination" v-model="destination"><option value="US">美国站</option><option value="FYNDIQ">Fyndiq 瑞典站</option></select>
        </template>
        <label for="market-direction">研究方向 <span>{{ entry === 'FOCUS' ? '必填' : '可选' }}</span></label>
        <input id="market-direction" v-model="direction" :required="entry === 'FOCUS'" maxlength="400" placeholder="例如：适合随身行李的旅行收纳。留空由 AI 自主发现。" />
        <label><input v-model="revisit" type="checkbox" style="width:auto;margin-right:8px"/>复访历史方向（仍排除已用搜索词）</label><footer><span>Amazon US 找款 · 每词第 1–5 页</span><button :disabled="busy">{{ busy ? '正在建立…' : '仅启动专题研究' }}</button></footer>
      </form>
      <p>专题研究可派词采集，不会自动启动商品初审与排名。</p>
      </details>
      <p v-if="feedback" role="status">{{ feedback }}</p>
      <p v-if="refreshError" role="alert" class="notice">{{ refreshError }}</p>
      <p v-if="error" role="alert" class="notice">{{ error }}</p>
    </section>
    <div class="workspace">
      <aside><h2>研究任务</h2><p v-if="!runs.length">暂无任务</p>
        <button v-for="run in runs" :key="run.id" class="history" :class="{active:run.id === current?.id}" @click="selected = run.id">
          <strong>{{ market(run) }} · {{ title(run) }}</strong><small>{{ date(run.createdAt) }} · {{ stage(run) }}</small>
        </button>
      </aside>
      <section class="results" aria-live="polite">
        <template v-if="current">
          <div class="heading"><div><small>{{ stage(current) }} · {{ modeLabels[current.mode || 'US'] }}</small><h2>{{ market(current) }} · {{ title(current) }}</h2></div>
            <button v-if="['QUEUED', 'RESEARCHING'].includes(current.status)" class="quiet" :disabled="cancelling" @click="cancelRun(current.id)">取消研究任务</button>
            <router-link v-if="current.jobId" to="/crawl">查看采集台 →</router-link></div>
          <small>任务编号 {{ current.id }} <span v-if="current.pageBudget"> · 调度上限 {{ current.termBudget }} 词 / 每词 {{ current.pageBudget }} 页</span></small>
          <p v-if="cards.length">共 {{ cards.length }} 个方向 · 试采 {{ countOutcome('DISPATCHED') }} · 取样 {{ countOutcome('SAMPLE') }} · 观察 {{ countOutcome('OBSERVE') }} · 排除 {{ countOutcome('EXCLUDE') }} · 实际派单 {{ actions.terms?.length || 0 }} 个词</p>
          <p v-if="current.status === 'OBSERVE' && countOutcome('OBSERVE')" class="notice">本次没有自动派单。观察方向仍需核实，可先手动找样，或补充报价和交期后再研究。</p>
          <p v-if="current.error" class="notice">{{ current.error }}</p>
          <p v-if="current.status === 'QUEUED' || current.status === 'RESEARCHING'">请保留研究对话页，扩展会读取回答并回传。如果对话页没有 RGT 市场选品提示，请先加载新版扩展。若标签页未打开或已关闭，<a :href="chatUrl(current.id)" target="_blank" rel="noopener noreferrer">重新打开 ChatGPT 研究</a>。</p>
          <ResearchRecovery v-if="['QUEUED','RESEARCHING'].includes(current.status)" :key="current.id" :id="current.id" @saved="updateRun" />
          <p v-if="current.jobId">采集任务 #{{ current.jobId }} · {{ jobStatus || '查询状态中' }}。点击搜索词查看该词在候选库中的商品。</p>
          <p v-if="actions.skipped?.length">已跳过的方向或重复词：{{ actions.skipped.join("、") }}</p>

          <article v-for="(item, index) in cards" :key="index">
            <div class="heading"><h3>{{ item.name }}</h3><b>{{ outcomeLabels[outcomeAt(index)] || (item.trial ? '建议试采' : '观察方向') }}</b></div>
            <p>{{ item.need }}</p>
            <p v-if="item.findings?.nextAction"><strong>组长决定</strong> · {{ item.findings.nextAction }}</p>
            <div v-if="current.chinaFirst && item.findings?.signals?.direct" class="sample">
              <p><strong>Fyndiq 品类 · {{directLabel(item.findings.signals.direct,'product')}}</strong> {{item.findings.signals.direct.productBasis}}</p>
              <p><strong>中国直发包裹 · {{directLabel(item.findings.signals.direct,'parcel')}}</strong> {{item.findings.signals.direct.parcelBasis}}</p>
              <small>仅评估商品，店铺中国直发权限待核实。</small>
            </div>
            <p v-else-if="current.chinaFirst">缺少平台品类或中国直发包裹依据，本轮未自动派单。</p>
            <p v-if="item.findings?.objection"><strong>主要异议</strong> · {{ item.findings.objection }}</p>
            <p v-if="item.findings?.localKeywords?.length">瑞典语核查词 · {{ item.findings.localKeywords.join('、') }}</p>
            <section v-if="outcomeAt(index) === 'OBSERVE' && item.keywords?.length" class="sample">
              <strong>手动找样 · Amazon US</strong>
              <p>点英文词打开搜索页。选中商品后，在详情页点「抓取数据」即可进入 <router-link to="/clean">标准化清洗</router-link>。</p>
              <div class="terms">
                <a v-for="word in item.keywords" :key="word" :href="'https://www.amazon.com/s?k=' + encodeURIComponent(word)" target="_blank" rel="noopener noreferrer">{{ word }} ↗</a>
              </div>
              <footer>
                <router-link class="prepare" :to="{path:'/crawl',state:{researchTerms:[...item.keywords],researchName:item.name}}">带词去平台采集</router-link>
                <button class="quiet" @click="revisitDirection(current, item)">补充条件再研究</button>
              </footer>
              <p>批量找款先进入候选数据，审核通过后同步清洗。手动采集不会更改原任务结论或派单数。</p>
            </section>
            <p v-else-if="item.keywords?.length">英文参考词 · {{ item.keywords.join('、') }}</p>
            <div v-if="actions.outcomes?.[index]?.terms?.length" class="terms">已派词
              <router-link v-for="term in actions.outcomes[index].terms" :key="term" :to="{path:'/candidate-data',query:{platform:'AMAZON',keyword:term}}">{{ term }}</router-link>
            </div>
            <button v-if="job?.id === current.jobId && job?.status === 'COMPLETED' && actions.outcomes?.[index]?.terms?.length" class="quiet" :disabled="checking" @click="reviewTrial(current, item, actions.outcomes[index].terms)">查看试采成效并准备扩词</button>
            <details><summary>查看小组调查与依据</summary>
            <p v-if="item.findings?.assignment">调查分工 · {{ item.findings.assignment }}</p>
            <p v-if="item.findings?.economics">运营核算 · {{ verdictLabels[item.findings.economicsVerdict] }} · {{ item.findings.economics }}</p>
            <p v-if="item.findings?.shippingVerdict">物流意见 · {{ verdictLabels[item.findings.shippingVerdict] }}</p>
            <dl>
              <template v-for="[field,title] in fields" :key="field"><dt>{{ title }}</dt><dd>{{ item[field] }}</dd></template>
            </dl>
            <a v-if="source(item.sourceUrl)" :href="source(item.sourceUrl)" target="_blank" rel="noopener noreferrer">{{ item.observedOn }} · 查看市场依据 ↗</a>
            <p v-if="item.platformStatus">{{ market(current) }}核查 · {{ policyLabels[item.platformStatus] || '待核实' }}。{{ item.platformReason }}</p>
            <a v-if="source(item.policyUrl)" :href="source(item.policyUrl)" target="_blank" rel="noopener noreferrer">查看平台规则 ↗</a>
            <a v-if="source(item.communityUrl)" :href="source(item.communityUrl)" target="_blank" rel="noopener noreferrer">社区依据：{{ item.communityInsight }} ↗</a>
            <a v-if="source(item.findings?.usSourceUrl)" :href="source(item.findings.usSourceUrl)" target="_blank" rel="noopener noreferrer">美国市场依据 ↗</a>
            </details>
          </article>
        </template>
        <template v-else><h2>机会评估</h2><ol><li><strong>确认需求</strong><p>保存带日期的市场信号，明确买家使用场景。</p></li><li><strong>找到购买理由</strong><p>比较替代品、用户反馈和可改善的具体细节。</p></li><li><strong>小批量验证</strong><p>核查无品牌与中国直发适配性，再采集候选。</p></li></ol></template>
      </section>
    </div>
  </main>
</template>
<script setup>
import { computed, onMounted, onUnmounted, ref } from 'vue'
import {useRoute} from 'vue-router'
import http from '../api/http'
import ResearchRecovery from './ResearchRecovery.vue'
const entry = ref('FYNDIQ'), destination = ref('US'), checking = ref(false)
const modeLabels = { FYNDIQ: '当地优先', US: '美国热卖发现', US_TO_FYNDIQ: '美国发现 · 瑞典验证', FOCUS_FYNDIQ: '指定方向深挖', FOCUS_US: '指定方向深挖' }
function selectedMode() {
  if (entry.value === 'FOCUS') return 'FOCUS_' + destination.value
  if (entry.value === 'US' && destination.value === 'FYNDIQ') return 'US_TO_FYNDIQ'
  return entry.value
}
function outcomeAt(index) {
  const stored = actions.value.outcomes?.[index]?.status
  if (cards.value[index]?.platformStatus === 'EXCLUDE') return 'EXCLUDE'
  return stored
}
function market(run) { return run.mode?.includes('FYNDIQ') ? 'Fyndiq 瑞典' : '美国站' }
function title(run) {
  if (run.direction) return run.direction
  try { return JSON.parse(run.planJson).directions[0].name } catch { return '自主发现方向' }
}
function stage(run) {
  const web = { WAIT_SEND: '等待发送', WAIT_REPLY: '小组研究中', RECOVERY: '需恢复结果' }
  return run.status === 'RESEARCHING' && web[run.webStage] || labels[run.status]
}
function countOutcome(status) { return cards.value.filter((_, i) => outcomeAt(i) === status).length }
function updateRun(run) {
  ++refreshVersion
  refreshing = false
  runs.value = runs.value.map(item => item.id === run.id ? run : item)
}
function openResearchForm() {
  const form=document.getElementById('research-only')
  if(form) form.open=true
  document.getElementById('market-direction')?.focus()
}
function revisitDirection(run, item) {
  entry.value = 'FOCUS'
  destination.value = run.mode?.includes('FYNDIQ') ? 'FYNDIQ' : 'US'
  revisit.value = true
  direction.value = (item.name + '。复核原任务 ' + run.id + '。待核查：' + (item.findings?.nextAction || '')).slice(0, 320)
  feedback.value = '请在研究方向中补充实际报价、包装和交期，再启动专题研究。'
  openResearchForm()
}
async function reviewTrial(run, item, terms) {
  if (checking.value) return
  checking.value = true
  error.value = ''
  try {
    const all = new Set()
    let matches = 0
    for (const keyword of terms) {
      const ids = await http.get('/candidate-data/selection/ids', { params: { keyword, grade: 'QUALIFIED', platform: 'AMAZON' }, silent: true })
      ids.forEach(id => all.add(id))
      matches += ids.length
    }
    if (closed || run.id !== current.value?.id) return
    const evidence = '候选库同词已达标 ' + all.size + ' 件（跨词重复命中 ' + (matches - all.size) + ' 次）'
    if (all.size < 2) { feedback.value = evidence + '。请先完成候选评级，再评估扩词。'; return }
    entry.value = 'FOCUS'
    destination.value = run.mode?.includes('FYNDIQ') ? 'FYNDIQ' : 'US'
    revisit.value = true
    direction.value = ('扩词：' + item.name + '。' + evidence + '。按已验证的购买意图扩展新词，排除历史搜索词。来源任务 ' + run.id).slice(0, 400)
    feedback.value = evidence + '。已填入扩词研究，可核对后启动。'
    openResearchForm()
  } catch (e) { error.value = e.response?.data?.message || e.message || '读取候选结果失败' }
  finally { checking.value = false }
}
const runQuery=useRoute().query.run
const include=typeof runQuery==='string' && /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(runQuery)?runQuery:undefined
function directLabel(direct, key) {
  if (direct[key] === 'EXCLUDE') return '排除'
  return direct[key] === 'FIT' && direct[key + 'Basis']?.trim() ? '初筛适配' : '待核实'
}
const revisit=ref(false), direction=ref(''), runs=ref([]), selected=ref(include || ''), busy=ref(false), error=ref(''), job=ref(null)
const cancelling = ref(false)
const labels={CANCELLED:'已取消',QUEUED:'等待打开 ChatGPT',RESEARCHING:'等待网页研究结果',OBSERVE:'结果已保存',DISPATCHED:'已派采集',FAILED:'任务失败'}
const verdictLabels = { PASS: '通过', REVIEW: '待核查', EXCLUDE: '排除' }
const policyLabels = { TRIAL_OK: '建议试采', REVIEW: '需人工核查', EXCLUDE: '排除' }
const outcomeLabels = { SAMPLE: '观察取样 · 待核价', LIMIT: '达到本轮上限', EXCLUDE: '已排除', DISPATCHED: '已派试采', OBSERVE: '观察方向', DIRECTION_USED: '方向已用，本次跳过', NO_NEW_TERMS: '搜索词均已使用' }
const stages={PENDING:'等待扩展领取',CLAIMED:'已领取',RUNNING:'正在采集',PAUSED:'已暂停',SUCCESS:'已完成',COMPLETED:'已完成',FAILED:'采集失败'}
const fields=[['demand','需求证据'],['competition','市场竞争'],['painPoint','买家痛点'],['differentiation','购买理由'],['shipping','直发核查']]
const current=computed(()=>runs.value.find(r=>r.id===selected.value) || runs.value[0])
const cards=computed(()=>{ try {return JSON.parse(current.value?.planJson || '{}').directions || []} catch {return []} })
const actions=computed(()=>{try{return JSON.parse(current.value?.actionsJson || '{}')}catch{return {}}})
const jobStatus=computed(()=>job.value?.id === current.value?.jobId ? stages[job.value.status] || job.value.status : '')
const date=value=>new Date(value).toLocaleString('zh-CN',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'})
function source(value) {try {const u=new URL(value);return u.protocol==='https:' && !u.username && !u.password ? u.href : ''} catch {return ''}}
const feedback = ref('')
const refreshError = ref('')
let timer, closed = false, refreshVersion = 0, refreshing = false
let pendingId = '', pendingDirection = ''

function requestId() {
  if (globalThis.crypto.randomUUID) return globalThis.crypto.randomUUID()
  // randomUUID requires HTTPS, while getRandomValues also works on LAN HTTP.
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 15) | 64
  bytes[8] = (bytes[8] & 63) | 128
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')
}

async function refresh(manual = false) {
  if (closed || (refreshing && !manual)) return
  const version = ++refreshVersion
  refreshing = true
  if (manual) feedback.value = '正在刷新任务…'
  try {
    const data = await http.get('/market-research', { params:{include}, silent: true })
    if (closed || version !== refreshVersion) return
    runs.value = data.runs
    refreshError.value = ''
    if (manual) feedback.value = '任务列表已刷新'
    if (current.value?.jobId) {
      const result = await http.get('/extension/amazon-keyword-batches/' + current.value.jobId, { silent: true })
      if (!closed && version === refreshVersion) job.value = result
    }
  } catch (e) {
    if (!closed && version === refreshVersion) {
      refreshError.value = e.response?.data?.message || e.message || '读取任务失败，请刷新重试'
      if (manual) feedback.value = ''
    }
  } finally {
    if (version === refreshVersion) refreshing = false
  }
}

function chatUrl(id) {
  return 'https://chatgpt.com/#rgt-research=' + encodeURIComponent(id)
}

async function cancelRun(id) {
  if (cancelling.value) return
  cancelling.value = true
  error.value = ''
  try {
    const run = await http.post('/market-research/' + id + '/cancel', {}, { silent: true })
    ++refreshVersion
    refreshing = false
    runs.value = runs.value.map(item => item.id === id ? run : item)
    feedback.value = run.status === 'CANCELLED' ? '研究任务已取消' : '任务已处理，当前状态为' + labels[run.status]
  } catch (e) {
    error.value = e.response?.data?.message || e.message || '取消失败，请重试'
  } finally {
    cancelling.value = false
  }
}

async function start() {
  if (busy.value) return
  busy.value = true
  feedback.value = ''
  error.value = ''
  let tab
  try {
    tab = window.open('about:blank', '_blank')
    if (tab) tab.opener = null
    const text = direction.value.trim()
    const signature = JSON.stringify([text, revisit.value, selectedMode()])
    if (!pendingId || signature !== pendingDirection) {
      pendingId = requestId()
      pendingDirection = signature
    }
    const run = await http.post('/market-research', {
      requestId: pendingId, direction: text, revisit: revisit.value, mode: selectedMode()
    }, { silent: true })
    pendingId = ''
    if (['QUEUED', 'RESEARCHING'].includes(run.status) && tab && !tab.closed) {
      tab.location.replace(chatUrl(run.id))
    } else if (tab && !tab.closed) tab.close()
    if (closed) return
    ++refreshVersion
    refreshing = false
    refreshError.value = ''
    runs.value = [run, ...runs.value.filter(item => item.id !== run.id)]
    selected.value = run.id
    feedback.value = tab ? '已建立研究任务，可在下方查看进度' : '浏览器拦截了弹窗，请点击下方链接打开 ChatGPT'
  } catch (e) {
    if (tab && !tab.closed) tab.close()
    error.value = e.response?.data?.message || e.message || '启动失败，请重试'
  } finally {
    busy.value = false
  }
}
onMounted(()=>{refresh();timer=setInterval(refresh,6000)})
onUnmounted(()=>{closed=true;clearInterval(timer)})
</script>
<style scoped>
.research{max-width:1200px;margin:auto;padding:clamp(12px,2vw,30px);color:#1d3038}
header,.heading,footer{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
h1,h2,h3,p{margin:0}h1{font-size:30px;letter-spacing:-1px}h2{font-size:19px}h3{font-size:17px}
small,footer span,label span{color:#5c6f75;font-size:12px}p{line-height:1.65;color:#50636a;margin:8px 0}
button{cursor:pointer;border:0;border-radius:6px;background:#146455;color:white;font-weight:600;padding:9px 16px}
button:disabled{opacity:.55;cursor:default}.quiet{color:#38534c;background:#eaf2ef}
.brief,aside,.results{border:1px solid #d6e1de;background:white;border-radius:12px;padding:20px}
.brief summary{cursor:pointer;font-weight:600;margin-top:10px;color:#176454}
.brief{margin:16px 0;background:linear-gradient(110deg,#edf5f1,#fff);border-top:3px solid #217762}
form{margin-top:14px}label{display:block;font-size:14px;font-weight:600}
details{margin-top:12px}summary{cursor:pointer;color:#146455}.terms{align-items:center;margin-bottom:12px}select,input{box-sizing:border-box;width:100%;margin:7px 0 12px;padding:11px 12px;border:1px solid #adc2b9;border-radius:6px;font:inherit}
.workspace{display:grid;grid-template-columns:minmax(180px,26%) 1fr;gap:14px}.history{display:grid;gap:4px;text-align:left;width:100%;background:transparent;color:inherit;margin-top:8px;overflow-wrap:anywhere}.active{background:#edf5f1}
article{padding:16px 0;border-top:1px solid #dce5e2;margin-top:12px}dl{display:grid;grid-template-columns:78px 1fr;gap:8px;font-size:14px;line-height:1.55}dt{color:#5c6f75}dd{margin:0}
a{color:#146455}.terms{display:flex;gap:6px;flex-wrap:wrap;margin-top:12px}.terms a,b{padding:4px 8px;background:#edf5f1;border-radius:5px;font-size:12px}.notice{color:#854f13}
li{margin:15px 0}.results{min-width:0;overflow-wrap:anywhere}@media(max-width:700px){.workspace{grid-template-columns:1fr}.brief,aside,.results{padding:14px}}
.sample{padding:14px;background:#f5f9f8;border-radius:8px}
.sample footer{justify-content:flex-start;margin-top:14px}
.sample .terms a{background:white;border:1px solid #c8ded7;font-size:14px;line-height:1.5}
.prepare{background:#146455;color:white;text-decoration:none;padding:9px 16px;border-radius:6px;font-size:14px}
</style>
