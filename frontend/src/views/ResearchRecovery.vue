<template>
  <details>
    <summary>从原对话恢复研究结果</summary>
    <label>原 ChatGPT 对话链接<input v-model.trim="conversation" placeholder="https://chatgpt.com/c/…" /></label>
    <a v-if="resumeUrl" :href="resumeUrl" target="_blank" rel="noopener noreferrer">在原对话重新读取结果</a>
    <p v-else-if="conversation">请输入 chatgpt.com/c/ 开头的完整对话链接。</p>
    <label>或粘贴该任务的 JSON 结果<textarea v-model="raw" rows="5" /></label>
    <label>回答正文中的来源链接（每行一个）<textarea v-model="links" rows="2" /></label>
    <p>缺少可核对来源的方向将保存为观察。</p>
    <button :disabled="saving || !raw.trim()" @click="restore">{{ saving ? '正在保存…' : '核对编号并恢复' }}</button>
    <p v-if="error" role="alert">{{ error }}</p>
  </details>
</template>
<script setup>
import { computed, ref } from 'vue'
import http from '../api/http'
const props = defineProps({ id: { type: String, required: true } })
const emit = defineEmits(['saved'])
const raw = ref(''), links = ref(''), conversation = ref(''), error = ref(''), saving = ref(false)
const resumeUrl = computed(() => {
  try {
    const u = new URL(conversation.value)
    if (u.origin === 'https://chatgpt.com' && !u.username && !u.password && /^\/c\/[a-z0-9-]+\/?$/i.test(u.pathname))
      return u.origin + u.pathname + '#rgt-research=' + props.id
  } catch {}
  return ''
})
async function restore() {
  if (saving.value) return
  saving.value = true
  error.value = ''
  try {
    let result
    try { result = JSON.parse(raw.value.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')) }
    catch { throw new Error('请粘贴完整 JSON 代码块。') }
    if (result?.runId !== props.id) throw new Error('任务编号不符，请选择这份结果对应的研究任务。')
    if (!Array.isArray(result.directions)) throw new Error('结果缺少方向列表。')
    const sources = [...new Set(links.value.trim().split(/\s+/).filter(Boolean))]
    const run = await http.post('/market-research/' + props.id + '/reply', {
      runId: props.id, directions: result.directions, sources
    }, { silent: true })
    emit('saved', run)
  } catch (e) { error.value = e.response?.data?.message || e.message }
  finally { saving.value = false }
}
</script>
<style scoped>
details{margin:12px 0}summary{color:#146455;cursor:pointer}label{display:block;margin-top:10px}
input,textarea{display:block;width:100%;box-sizing:border-box;border:1px solid #adc2b9;border-radius:6px;padding:8px;font:inherit}
button{padding:8px 12px;cursor:pointer}p{font-size:13px}
</style>
