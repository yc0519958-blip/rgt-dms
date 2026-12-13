<template>
  <section class="timeline" aria-label="选品执行明细">
    <div v-if="flow.otherResearch.length || flow.otherJobs.length" class="alert">
      <b>{{blocked ? '请先处理排在前面的任务' : '队列中还有其他任务'}}</b>
      <p v-if="blocked">运行中的任务可等它结束。已暂停的请继续，确认不用的旧研究可单独取消。</p>
      <div v-for="r in flow.otherResearch" :key="r.id" class="line pending">
        <span>研究 · {{r.name || '自动找款'}} · {{researchStatus(r)}} · {{date(r.created)}}</span>
        <router-link :to="link(r)">查看原研究 ↗</router-link>
        <button :disabled="busy" @click="$emit('cancelResearch',r)">取消这条旧研究</button>
      </div>
      <div v-for="j in flow.otherJobs" :key="j.id" class="line pending">
        <span>采集单 #{{j.id}} · {{j.terms.slice(0,2).join('、')}} · {{jobStatus[j.status]}} · {{date(j.updated)}}</span>
        <router-link to="/crawl">{{j.status==='PAUSED'?'去处理暂停':'查看平台采集'}} ↗</router-link>
        <button v-if="j.stale" :disabled="busy" @click="$emit('release',j)">结束失联采集单</button>
      </div>
    </div>
    <div v-if="active" class="steps">
      <div><span>01　瑞典调查</span><b>{{task.rounds?'第 '+task.rounds+' 轮':'尚未开始'}}</b></div>
      <div><span>02　英文搜索词</span><b>生成 {{generated}} · 派出 {{sent}}</b></div>
      <div><span>03　亚马逊采集</span><b>{{collected}}</b></div>
      <div><span>04　ChatGPT 网页初审</span><b>排入 {{task.sent}} · 回写 {{active.reviewed}}</b></div>
      <div><span>05　初审通过</span><b>{{active.passed}} / {{task.poolGoal || task.target}} 款</b></div>
    </div>
    <div v-if="active" class="line now" role="status">
      <strong>{{status}}</strong>
      <router-link v-if="task.phase==='REVIEW' || task.message?.includes('审核')" to="/candidate-data">查看网页审核 ↗</router-link>
      <router-link v-if="!current?.job && task.message?.includes('采集')" to="/crawl">查看平台采集 ↗</router-link>
      <span v-if="task.poolGoal>task.target">先多找一些候选，比较后最多推荐 {{task.target}} 款。</span>
    </div>
    <p class="matrix" v-if="active && task.wave && task.matrixId">
      {{task.matrixId}} · 本组 {{task.matrixSize}} 款 · {{task.submission==='submitted'?'网页已确认发送，等待评级回写':task.submission==='attempted'?'正在确认是否已发送':'准备商品图和资料'}}
    </p>
    <details v-if="flow.remainingGroups.length" class="groups">
      <summary>还没轮到的品类 · {{flow.remainingGroups.length}} 组</summary>
      <p v-for="(group,i) in flow.remainingGroups" :key="i">{{i+1}}　{{group}}</p>
      <small>达到目标或任务结束后不再追加。可复制未轮到的品类单独选品。</small>
    </details>
    <p v-if="!current && active">本次尚未派出搜索词，也没有关联的采集单。</p>
    <details v-for="(r,i) in flow.rounds" :key="r.id" :open="i===0" class="round">
      <summary>第 {{r.number || task.rounds}} 轮 · {{r.job?'采集单 #'+r.job.id+' · '+batchLabel(r.job):researchStatus(r)}}
        <span> · {{r.directions.length}} 个方向 · 派出 {{r.terms.length}} 词{{r.candidates!=null?' · 可送审 '+r.candidates+' 款':''}}</span>
      </summary>
      <div class="line">
        <span v-if="r.requested">本轮指定 · {{r.requested}}</span>
        <router-link :to="link(r)">{{r.stage==='RECOVERY' && r.status==='RESEARCHING'?'恢复原研究':'小组调查'}} ↗</router-link>
        <router-link v-if="r.job" to="/crawl">{{r.job.status==='PAUSED'?'去处理暂停':'平台采集'}} ↗</router-link>
      </div>
      <p v-if="r.requested && r.directions.length && r.directions.length<r.requested.split('、').length" class="bad">返回方向少于指定品类，请核对未覆盖的品类。</p>
      <p v-if="r.warning" class="bad">{{r.warning}}</p>
      <div v-if="r.job" class="report">
        <div class="line">
          <strong>Amazon {{r.job.site}} · 第 {{r.job.firstPage}} 至 {{r.job.lastPage || '末'}} 页</strong>
          <span>更新于 {{date(r.job.updated)}}</span>
          <button v-if="active && r.job.stale" :disabled="busy" @click="$emit('release',r.job)">结束失联采集单</button>
        </div>
        <ReceiptList v-if="r.job.receipts>0" :run-id="r.id" :count="r.job.receipts" :reviewed="active?.reviewed" :queued="task.sent"/>
        <p v-if="r.job.receipts===0 && r.job.status==='COMPLETED'">本单未新增商品。已有商品不会重复送审。</p>
        <p v-if="r.job.receipts==null && r.job.status!=='PENDING'">此批没有逐款入库记录。请确认扩展已更新到 1.9.2。</p>
        <p v-if="r.job.status==='FAILED' && r.job.receipts>0 && !r.job.stopped">本单有页面失败，已成功入库且符合条件的商品仍参与初审。</p>
        <p v-if="r.job.error" class="bad">{{r.job.error}}</p>
        <p v-if="r.job.status==='PAUSED'" class="bad">采集已暂停。若亚马逊要求人工验证，请在原搜索页完成后再继续。</p>
        <template v-if="r.job.tasks.length">
          <p>完成 {{count(r.job,'COMPLETED')}} / {{r.job.tasks.length}} 词 · 失败 {{count(r.job,'FAILED')}} · 取消 {{count(r.job,'CANCELLED')}} · {{r.job.receipts!=null?'确认入库 '+r.job.receipts:'扩展回报新增 '+total(r.job,'ingestedCount')}} 款</p>
          <div class="scroll">
            <table>
              <thead><tr><th>已派搜索词 · 点词查候选</th><th>执行状态</th><th>已采页</th><th>抓取</th><th>新增</th><th>跳过</th></tr></thead>
              <tbody>
                <tr v-for="t in r.job.tasks" :key="t.keyword">
                  <td><router-link :to="candidates(t.keyword)">{{t.keyword}} ↗</router-link></td>
                  <td :class="{bad:['FAILED','CANCELLED','PAUSED'].includes(t.status)}">{{jobStatus[t.status]}}<small v-if="t.error"> · {{t.error}}</small></td>
                  <td>{{t.pagesDone}}</td><td>{{t.itemCount}}</td><td>{{t.ingestedCount}}</td><td>{{t.skippedCount}}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <small>逐词新增来自扩展回报，入库数量以后台保存的商品为准。可送审还要求有主图、待评级且命中本轮搜索词。点词查看含历史记录的候选库。</small>
        </template>
        <template v-else>
          <p>派给采集的词 · {{r.job.terms.join('、')}}</p>
          <small>{{r.job.status==='PENDING'?'等待扩展领取，尚未开始采集。':'暂无逐词回报，抓取数量未知。逐词进度需要 RGT 1.9.1 或更高版本。'}}</small>
        </template>
        <p v-if="r.candidates===0" class="bad">这轮没有找到可送审的新款。请核对上面的新增、跳过和失败记录。</p>
      </div>
      <div v-if="r.directions.length">
        <p v-if="!r.terms.length" class="bad">研究已保存，本轮没有派词，所以未启动采集。</p>
        <div v-for="(d,k) in r.directions" :key="k" class="direction">
          <b>{{d.name}}</b> · {{outcomes[d.status] || d.status}}<span v-if="d.reason"> · {{d.reason}}</span>
          <p v-if="d.sent.length">实际派出 · {{d.sent.join('、')}}</p>
          <p v-if="unsent(d).length">生成但未派出 · {{unsent(d).join('、')}}</p>
          <p v-else-if="!d.keywords.length">未生成英文搜索词</p>
        </div>
        <p v-if="r.skipped.length">跳过的重复词或方向 · {{r.skipped.join('、')}}</p>
      </div>
    </details>
  </section>
</template>

<script setup>
import {computed} from 'vue'
import ReceiptList from './ReceiptList.vue'
const props=defineProps({flow:Object,task:Object,active:Object,date:Function,busy:Boolean})
defineEmits(['cancelResearch','release'])
const jobStatus={PENDING:'待领取',CLAIMED:'已领取',QUEUED:'排队中',LOADING:'打开搜索页',READY:'已就绪',RUNNING:'采集中',PAUSED:'已暂停',COMPLETED:'已完成',FAILED:'失败',CANCELLED:'已取消'}
const stages={WAIT_SEND:'等待发送研究要求',WAIT_REPLY:'等待 ChatGPT 回复',RECOVERY:'研究中断，请恢复原对话'}
const outcomes={DISPATCHED:'已派单',SAMPLE:'取样，限派 1 词',OBSERVE:'仅观察',EXCLUDE:'已排除',NO_NEW_TERMS:'未派单',DIRECTION_USED:'未派单',LIMIT:'未派单'}
const researchStatus=r=>r.status==='RESEARCHING'?(stages[r.stage] || '正在调查瑞典市场'):
  ({QUEUED:'等待打开 ChatGPT',OBSERVE:'研究已保存，未派词',DISPATCHED:'已派单',CANCELLED:'研究已取消',FAILED:'研究失败'}[r.status] || r.status)
const link=r=>({path:'/market-research',query:{run:r.id}})
const candidates=keyword=>({path:'/candidate-data',query:{platform:'AMAZON',keyword}})
const count=(job,key)=>job.tasks.filter(t=>t.status===key).length
const batchLabel=job=>job.status==='COMPLETED' && job.tasks.some(t=>['FAILED','CANCELLED'].includes(t.status))?'部分完成':jobStatus[job.status]
const total=(job,key)=>job.tasks.reduce((n,t)=>n+t[key],0)
const unsent=d=>d.keywords.filter(w=>w && !d.sent.includes(w.normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' ')))
const current=computed(()=>props.flow.rounds[0])
const sent=computed(()=>props.flow.rounds.reduce((n,r)=>n+r.terms.length,0))
const generated=computed(()=>props.flow.rounds.reduce((n,r)=>n+r.directions.reduce((s,d)=>s+d.keywords.length,0),0))
const blocked=computed(()=>props.task.phase==='WAIT' && (props.flow.otherResearch.length || props.flow.otherJobs.length))
const collected=computed(()=>{
  const batches=props.flow.rounds.map(r=>r.job).filter(Boolean)
  if(!batches.length) return '尚未派单'
  if(batches.every(j=>j.receipts!=null)) return '已入库 '+batches.reduce((sum,j)=>sum+j.receipts,0)+' 款'
  const checked=props.flow.rounds.some(r=>r.job && r.candidates!=null)
  const tally=checked?'可送审 '+props.task.collected:'待核对新款'
  if(batches.some(j=>!j.tasks.length)) return checked?tally:batchLabel(batches[0])
  return '新增 '+batches.reduce((n,j)=>n+total(j,'ingestedCount'),0)+' · '+tally
})
const status=computed(()=>{
  const r=current.value
  if(blocked.value) return '等待前面的任务结束，处理后自动继续'
  if(r?.job && ['PENDING','CLAIMED','RUNNING','PAUSED'].includes(r.job.status))
    return '采集单 #'+r.job.id+' · '+jobStatus[r.job.status]
  if(r && ['QUEUED','RESEARCHING'].includes(r.status) && props.task.phase==='RESEARCH')
    return props.task.attempts>=3 && r.status==='QUEUED'?props.task.message:researchStatus(r)
  if(r?.job?.status==='COMPLETED' && r.candidates==null && !props.task.finished) return '采集'+batchLabel(r.job)+'，等待核对新款'
  if(r?.job?.status==='FAILED' && !r.job.receipts) return '采集失败，请查看本轮明细'
  if(r?.status==='OBSERVE' && props.task.phase==='RESEARCH') return '本轮未派词，等待系统检查下一轮'
  if(props.task.phase==='WAIT' && props.task.message?.includes('占用队列')) return '已清除阻塞，等待扩展继续'
  return props.task.message
})
</script>

<style scoped>
.timeline{line-height:1.55;overflow-wrap:anywhere;min-width:0}
.timeline *{box-sizing:border-box}
.line{display:flex;align-items:center;flex-wrap:wrap;gap:6px 16px}
.line span,.round summary span,small{color:#546f6a}
p{margin:5px 0}
a,button{color:var(--green);font-weight:600;text-decoration:none}
button{cursor:pointer;padding:4px 9px;border:1px solid #d8dcd6;border-radius:7px;background:#fff;font-size:13px}
button:disabled{opacity:.5}
a:hover,button:hover{text-decoration:underline}
.alert{background:#fff6e4;border-left:4px solid #d79339;color:#78511c;padding:12px 16px;border-radius:8px;margin-bottom:12px}
.pending{padding-top:7px;margin-top:6px;border-top:1px solid #efdcb9}
.pending span{flex:1 1 265px}
.steps{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:8px}
.steps div{background:#f0f7f5;border-radius:10px;padding:12px}
.steps span{color:#51746d;font-size:13px}
.steps b{display:block;margin-top:5px;font-size:16px}
.now{margin:12px 0}
.matrix{margin-bottom:10px;padding:8px 12px;background:#eff7f6;color:#14664e}
summary{cursor:pointer;padding:10px 0;font-weight:600;color:#175d50}
.round,.groups{border-top:1px solid var(--line)}
.groups{padding-bottom:6px}
.round[open]{padding-bottom:9px}
.report{background:#f6f9f8;padding:12px 15px;margin:10px 0;border-radius:8px}
.scroll{overflow:auto;margin:8px 0}
table{border-collapse:collapse;width:100%;min-width:530px}
td,th{text-align:right;min-width:52px;padding:7px 9px;border-bottom:1px solid var(--line);font-variant-numeric:tabular-nums}
th{color:#55706c;font-size:13px}
td:nth-child(-n+2),th:nth-child(-n+2){text-align:left;max-width:270px;min-width:120px}
.direction{padding:9px 0;border-top:1px dashed var(--line);margin-top:8px}
.direction p{color:#506967;font-size:13px}
.bad,.bad small{color:#a33e23}
@media(max-width:880px){.steps{grid-template-columns:repeat(2,minmax(0,1fr))}.steps div:nth-child(3){grid-column:1/-1}}
@media(max-width:550px){.steps b{font-size:14px}.report,.steps div{padding:8px}}
</style>
