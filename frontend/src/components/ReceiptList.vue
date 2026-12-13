<template>
  <div class="receipts">
    <div class="heading">
      <b>本轮已入库 {{count}} 款</b>
      <button v-if="total>3" @click="toggle">{{expanded?'收起商品':'查看本轮商品'}}</button>
    </div>
    <p v-if="failed">读取商品失败。<button @click="load()">重新读取</button></p>
    <p v-else-if="total===0">候选库中已无这批商品。已审核的记录可在选品结果中查看。</p>
    <div class="received">
      <a v-for="p in shown" :key="p.id" :href="'https://www.amazon.com/dp/'+encodeURIComponent(p.referenceAsin)" target="_blank" rel="noopener noreferrer">
        <img v-if="p.mainImageUrl" :src="p.mainImageUrl" loading="lazy" referrerpolicy="no-referrer" :alt="p.referenceAsin"/>
        <div>
          <span>{{p.referenceAsin}} · {{reason(p)}}</span>
          <b :title="p.title">{{p.title}}</b>
          <small>{{p.collectionKeyword}}</small>
        </div>
      </a>
    </div>
    <div v-if="expanded && total>12" class="paging">
      <button :disabled="!page" @click="page--">上一页</button>
      第 {{page+1}} / {{Math.ceil(total/12)}} 页
      <button :disabled="(page+1)*12>=total" @click="page++">下一页</button>
    </div>
  </div>
</template>

<script setup>
import {computed,ref,watch} from 'vue'
import http from '../api/http'
const props=defineProps({runId:String,count:Number,reviewed:Number,queued:Number})
const page=ref(0),total=ref(null),items=ref([]),expanded=ref(false),failed=ref(false)
const shown=computed(()=>expanded.value?items.value:items.value.slice(0,3))
const reason=p=>({QUALIFIED:'初审通过',CONDITIONAL:'待复核',DISQUALIFIED:'未通过'}[p.selectionGrade] ||
  (!p.mainImageUrl?'缺主图':p.campaignId?'已排入初审':'待筛选'))
let version=0
function toggle(){expanded.value=!expanded.value;page.value=0}
async function load(){
  const current=++version
  try {
    const data=await http.get('/planner/receipts/'+props.runId,{params:{page:page.value},silent:true})
    if(current!==version) return
    total.value=data.total
    items.value=data.items
    failed.value=false
    if(page.value && !items.value.length) page.value=0
  } catch {if(current===version) failed.value=true}
}
watch([()=>props.runId,()=>props.count,()=>props.reviewed,()=>props.queued,page],load,{immediate:true})
</script>

<style scoped>
.receipts{margin:12px 0}
.heading,.paging{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
button{border:0;background:none;color:#086247;font-weight:600;cursor:pointer}
button:disabled{opacity:.4}
.received{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(275px,100%),1fr));gap:9px;margin:9px 0}
.received a{display:flex;align-items:center;background:white;border:1px solid #dce6e4;border-radius:9px;padding:9px;gap:10px;text-decoration:none;color:#173637;font-size:13px;min-width:0}
.received a:hover{border-color:#14664e}
.received img{width:64px;height:64px;object-fit:contain}
.received b{display:-webkit-box;overflow:hidden;-webkit-box-orient:vertical;-webkit-line-clamp:2}
.received span{color:#14664e}
small{color:#56746b}
</style>
