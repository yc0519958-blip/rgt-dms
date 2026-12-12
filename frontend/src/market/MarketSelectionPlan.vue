<template>
  <details class="market-plan">
    <summary>ChatGPT 市场选品方案</summary>
    <p>复制调研要求发给 ChatGPT，或载入美国站示例。预览后把搜索词加入本批。</p>
    <el-button size="small" @click="copyPrompt">复制调研要求</el-button>
    <el-button size="small" @click="draft = JSON.stringify(pilot, null, 2)">载入 12 月 10 日示例</el-button>
    <el-input v-if="showPrompt" :model-value="prompt" type="textarea" readonly :rows="5" aria-label="可复制的调研要求" />
    <el-input v-model="draft" type="textarea" :rows="4" maxlength="80000" placeholder="粘贴 ChatGPT 返回的方案 JSON" />
    <p v-if="preview.error" role="alert">{{ preview.error }}</p>
    <div v-for="(item, index) in preview.rows" :key="index" class="direction">
      <strong>{{ item.name }}</strong> · {{ item.status }}
      <div>{{ item.reason }}</div>
      <div v-if="item.source"><a :href="item.source" target="_blank" rel="noopener noreferrer">查看依据</a> {{ item.date }} {{ item.signal }}</div>
      <small>{{ item.keywords.join(' · ') }}</small>
    </div>
    <el-button v-if="preview.rows.length" size="small" type="primary" @click="$emit('use', preview.rows)">加入本批关键词 · 采前 5 页</el-button>
  </details>
</template>
<script setup>
import { computed, ref } from 'vue'
import { ElMessage } from 'element-plus'
import { readMarketPlan } from './selectionPlan.mjs'
import pilot from './us-pilot.json'
defineEmits(['use'])
const draft = ref(''), showPrompt = ref(false)
const prompt = '请联网分析美国站当前和未来60天适合中国无品牌空运铺货的商品。先选2–5个明确产品方向，分别列出英文长尾搜索词。查 Amazon Best Sellers、Movers & Shakers 或带日期的榜单记录。区分当前畅销、排名上升、季节性待验证；列明类目、名次、观察日期、来源链接。不要编造销量、排名或利润。参考品牌款时只提取通用品类。排除含液、纯电池、品牌专用配件，打包单边超过60cm且不可拆分的商品。信息不足标待核查。一批最多100词。仅返回 JSON，结构示例：{"site":"US","directions":[{"name":"方向","reason":"为什么适合及待核查项","observedOn":"YYYY-MM-DD","sourceUrl":"","signal":"","keywords":["generic long tail keyword"]}]}。缺乏来源的方向将作为待验证线索。'
const preview = computed(() => {
  try { return {rows: draft.value.trim() ? readMarketPlan(draft.value) : []} }
  catch (e) { return {rows: [], error:e.message} }
})
async function copyPrompt() {
  try { await navigator.clipboard.writeText(prompt); ElMessage.success('调研要求已复制') }
  catch { showPrompt.value = true }
}
</script>
<style scoped>
.market-plan { margin: 12px 0; }
.market-plan summary { cursor: pointer; font-weight: 600; }
.market-plan p, .direction { margin: 8px 0; line-height: 1.5; }
.market-plan .el-textarea { margin-top: 8px; }
.direction { border-top: 1px solid var(--el-border-color-lighter); padding-top: 8px; }
</style>
