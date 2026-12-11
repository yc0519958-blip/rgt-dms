<template>
  <main class="research">
    <header><div><small>商品研究 / 美国站</small><h1>市场选品</h1></div><button class="quiet" @click="refresh(true)">刷新任务</button></header>
    <section class="brief">
      <div><h2>下一批，找什么产品？</h2><p>按购买需求发现机会，附上依据，再按关键词试采。</p></div>
      <form @submit.prevent="start">
        <label for="market-direction">研究方向 <span>可选</span></label>
        <input id="market-direction" v-model="direction" maxlength="400" placeholder="例如：适合随身行李的旅行收纳。留空由 AI 自主发现。" />
        <label><input v-model="revisit" type="checkbox" style="width:auto;margin-right:8px"/>复访历史方向（仍排除已用搜索词）</label><footer><span>美国站 · 最多 10 个方向 · 每词前 5 页</span><button :disabled="busy">{{ busy ? '正在建立…' : '启动选品小组' }}</button></footer>
      </form>
      <p>通过已登录的 ChatGPT 网页分析。请启用新版 RGT 扩展，在扩展设置中连接当前系统。</p>
      <p v-if="feedback" role="status">{{ feedback }}</p>
      <p v-if="refreshError" role="alert" class="notice">{{ refreshError }}</p>
      <p v-if="error" role="alert" class="notice">{{ error }}</p>
    </section>
    <div class="workspace">
      <aside><h2>研究任务</h2><p v-if="!runs.length">暂无任务</p>
        <button v-for="run in runs" :key="run.id" class="history" :class="{active:run.id === current?.id}" @click="selected = run.id">
          <strong>{{ run.direction || '自主发现方向' }}</strong><small>{{ date(run.createdAt) }} · {{ labels[run.status] }}</small>
        </button>
      </aside>
      <section class="results" aria-live="polite">
        <template v-if="current">
          <div class="heading"><div><small>{{ labels[current.status] }}</small><h2>{{ current.direction || '自主发现方向' }}</h2></div>
            <button v-if="['QUEUED', 'RESEARCHING'].includes(current.status)" class="quiet" :disabled="cancelling" @click="cancelRun(current.id)">取消研究任务</button>
            <router-link v-if="current.jobId" to="/crawl">查看采集台 →</router-link></div>
          <p v-if="current.error" class="notice">{{ current.error }}</p>
          <p v-if="current.status === 'QUEUED' || current.status === 'RESEARCHING'">请保留研究对话页，扩展会读取回答并回传。如果对话页没有 RGT 市场选品提示，请先加载新版扩展。若标签页未打开或已关闭，<a :href="chatUrl(current.id)" target="_blank" rel="noopener noreferrer">重新打开 ChatGPT 研究</a>。</p>
          <p v-if="current.jobId">采集任务 #{{ current.jobId }} · {{ jobStatus || '查询状态中' }}。点击搜索词查看该词在候选库中的商品。</p>
          <p v-if="actions.skipped?.length">已跳过的方向或重复词：{{ actions.skipped.join("、") }}</p>
          <p v-if="actions.terms?.length">实际派单 {{ actions.terms.length }} 个词</p>
          <article v-for="(item, index) in cards" :key="index">
            <div class="heading"><h3>{{ item.name }}</h3><b>{{ outcomeLabels[actions.outcomes?.[index]?.status] || (item.trial ? '建议试采' : '观察方向') }}</b></div>
            <p>{{ item.need }}</p><dl>
              <template v-for="[field,title] in fields" :key="field"><dt>{{ title }}</dt><dd>{{ item[field] }}</dd></template>
            </dl>
            <a v-if="source(item.sourceUrl)" :href="source(item.sourceUrl)" target="_blank" rel="noopener noreferrer">{{ item.observedOn }} · 查看市场依据 ↗</a>
            <p v-if="item.platformStatus">美国站核查 · {{ policyLabels[item.platformStatus] || '待核实' }}。{{ item.platformReason }}</p>
            <a v-if="source(item.policyUrl)" :href="source(item.policyUrl)" target="_blank" rel="noopener noreferrer">查看平台规则 ↗</a>
            <a v-if="source(item.communityUrl)" :href="source(item.communityUrl)" target="_blank" rel="noopener noreferrer">社区依据：{{ item.communityInsight }} ↗</a>
            <p v-if="actions.outcomes?.[index] && item.keywords?.length">建议搜索词：{{ item.keywords.join('、') }}</p>
            <div class="terms"><router-link v-for="term in (actions.outcomes?.[index]?.terms ?? item.keywords)" :key="term" :to="{path:'/candidate-data',query:{platform:'AMAZON',keyword:term}}">{{ term }}</router-link></div>
          </article>
        </template>
        <template v-else><h2>机会评估</h2><ol><li><strong>确认需求</strong><p>保存带日期的市场信号，明确买家使用场景。</p></li><li><strong>找到购买理由</strong><p>比较替代品、用户反馈和可改善的具体细节。</p></li><li><strong>小批量验证</strong><p>核查无品牌与中国直发适配性，再采集候选。</p></li></ol></template>
      </section>
    </div>
  </main>
</template>
<script setup>
import { computed, onMounted, onUnmounted, ref } from 'vue'
import http from '../api/http'
const revisit=ref(false), direction=ref(''), runs=ref([]), selected=ref(''), busy=ref(false), error=ref(''), job=ref(null)
const cancelling = ref(false)
const labels={CANCELLED:'已取消',QUEUED:'等待打开 ChatGPT',RESEARCHING:'等待网页研究结果',OBSERVE:'仅观察',DISPATCHED:'已派采集',FAILED:'任务失败'}
const policyLabels = { TRIAL_OK: '建议试采', REVIEW: '需人工核查', EXCLUDE: '排除' }
const outcomeLabels = { DISPATCHED: '已派试采', OBSERVE: '观察方向', DIRECTION_USED: '方向已用，本次跳过', NO_NEW_TERMS: '搜索词均已使用' }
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
    const data = await http.get('/market-research', { silent: true })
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
    const signature = JSON.stringify([text, revisit.value])
    if (!pendingId || signature !== pendingDirection) {
      pendingId = requestId()
      pendingDirection = signature
    }
    const run = await http.post('/market-research', {
      requestId: pendingId, direction: text, revisit: revisit.value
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
.brief{margin:16px 0;background:linear-gradient(110deg,#edf5f1,#fff);border-top:3px solid #217762}
form{margin-top:14px}label{display:block;font-size:14px;font-weight:600}
input{box-sizing:border-box;width:100%;margin:7px 0 12px;padding:11px 12px;border:1px solid #adc2b9;border-radius:6px;font:inherit}
.workspace{display:grid;grid-template-columns:minmax(180px,26%) 1fr;gap:14px}.history{display:grid;gap:4px;text-align:left;width:100%;background:transparent;color:inherit;margin-top:8px;overflow-wrap:anywhere}.active{background:#edf5f1}
article{padding:16px 0;border-top:1px solid #dce5e2;margin-top:12px}dl{display:grid;grid-template-columns:78px 1fr;gap:8px;font-size:14px;line-height:1.55}dt{color:#5c6f75}dd{margin:0}
a{color:#146455}.terms{display:flex;gap:6px;flex-wrap:wrap;margin-top:12px}.terms a,b{padding:4px 8px;background:#edf5f1;border-radius:5px;font-size:12px}.notice{color:#854f13}
li{margin:15px 0}.results{min-width:0;overflow-wrap:anywhere}@media(max-width:700px){.workspace{grid-template-columns:1fr}.brief,aside,.results{padding:14px}}
</style>
