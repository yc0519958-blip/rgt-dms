<template>
  <div class="page-card">
    <h2 class="page-title">标准化清洗</h2>
    <div class="toolbar">
      <el-tag type="warning">已抓取待清洗：{{ stats.rawPending || 0 }}</el-tag>
      <el-tag type="success">已清洗：{{ stats.cleaned || 0 }}</el-tag>
      <el-button type="primary" @click="cleanPending">清洗待处理</el-button>
      <el-button @click="recleanSelected" :disabled="!selected.length">重新清洗选中</el-button>
      <el-button type="danger" plain :disabled="!selected.length" @click="removeSelected">删除所选</el-button>
      <el-button type="danger" :disabled="!rawItems.length" @click="removeAllOnPage">全选删除</el-button>
      <el-button @click="openAiMatchSettings">选源设置</el-button>
      <el-button
        type="warning"
        plain
        :loading="batchImageSearching"
        @click="batchImageSearch"
      >批量以图搜货</el-button>
      <el-button @click="load">刷新</el-button>
    </div>

    <el-table :data="rawItems" v-loading="loading" @selection-change="onSelect" stripe row-key="id"
              empty-text="暂无待清洗数据，请先在平台采集或插件采集">
      <el-table-column type="selection" width="48" />
      <el-table-column label="主图" width="72">
        <template #default="{ row }">
          <el-image
            v-if="row.imageUrl"
            :src="row.imageUrl"
            fit="cover"
            referrerpolicy="no-referrer"
            style="width:48px;height:48px;border-radius:4px"
            :preview-src-list="[row.imageUrl]"
            preview-teleported
          />
          <span v-else class="muted">—</span>
        </template>
      </el-table-column>
      <el-table-column label="平台" width="112">
        <template #default="{ row }">
          {{ row.platform }}
          <el-tag v-if="row.directCapturedAt" size="small" type="success">详情页直采</el-tag>
        </template>
      </el-table-column>
      <el-table-column prop="asin" label="ASIN" min-width="130" show-overflow-tooltip />
      <el-table-column prop="title" label="标题" min-width="200" show-overflow-tooltip />
      <el-table-column prop="color" label="颜色" width="100" show-overflow-tooltip />
      <el-table-column prop="size" label="尺寸" width="120" show-overflow-tooltip />
      <el-table-column label="重量" width="100">
        <template #default="{ row }">
          <span v-if="row.weight != null">{{ formatWeight(row.weight, row.weightUnit) }}</span>
          <span v-else class="muted">—</span>
        </template>
      </el-table-column>
      <el-table-column label="平台价格" width="120">
        <template #default="{ row }">
          <span v-if="row.price != null">{{ formatPlatformPrice(row.price, row.currency) }}</span>
          <span v-else class="muted">—</span>
        </template>
      </el-table-column>
      <el-table-column label="图数" width="70">
        <template #default="{ row }">
          {{ row.imageCount != null ? row.imageCount : 0 }}
        </template>
      </el-table-column>
      <el-table-column label="链接" width="70">
        <template #default="{ row }">
          <a v-if="row.productUrl" :href="row.productUrl" target="_blank" rel="noopener" class="link">打开</a>
          <span v-else class="muted">—</span>
        </template>
      </el-table-column>
      <el-table-column label="状态" width="130">
        <template #default="{ row }">
          <el-tag :type="productStatusType(row.status)" effect="plain" size="small">
            {{ productStatusLabel(row.status) }}
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column label="AI采集" width="110">
        <template #default="{ row }">
          <el-tag :type="aiCollectType(row.aiCollectStatus)" effect="plain" size="small">
            {{ row.aiCollectStatusLabel || aiCollectLabel(row.aiCollectStatus) }}
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column label="来源任务" width="100">
        <template #default="{ row }">
          <span v-if="row.jobId">#{{ row.jobId }}</span>
          <span v-else class="muted">—</span>
        </template>
      </el-table-column>
      <el-table-column prop="errorMessage" label="错误" min-width="120" show-overflow-tooltip />
      <el-table-column label="操作" width="360" fixed="right">
        <template #default="{ row }">
          <el-button link type="primary" @click="openDetail(row.id)">详情</el-button>
          <el-button
            v-if="row.platform === 'AMAZON' && row.imageUrl"
            link
            type="warning"
            :loading="imageSearchingId === row.id"
            @click="startImageSearch(row)"
          >以图搜货</el-button>
          <el-button
            v-if="row.platform === 'AMAZON'"
            link
            type="success"
            :loading="aiMatchSendingId === row.id"
            @click="sendAiMatchTask(row.id)"
          >发给 Cursor 选源</el-button>
          <el-button link type="primary" @click="cleanOne(row.id)">清洗</el-button>
          <el-button link type="danger" @click="removeOne(row.id)">删除</el-button>
        </template>
      </el-table-column>
    </el-table>

    <el-dialog
      v-model="detailVisible"
      title="已抓取商品详情"
      width="92vw"
      destroy-on-close
      class="raw-detail-dialog"
      align-center
    >
      <div v-loading="detailLoading" class="detail-body">
        <template v-if="detail">
          <div v-if="detail.platform === 'AMAZON'" class="selected-source-block">
            <div class="ai-match-title">
              选择货源
              <el-tag
                size="small"
                effect="plain"
                :type="aiCollectType(detail.aiCollectStatus)"
              >{{ detail.aiCollectStatusLabel || aiCollectLabel(detail.aiCollectStatus) }}</el-tag>
              <el-tag
                v-if="aiMatchTask"
                size="small"
                effect="plain"
                :type="aiMatchStatusType(aiMatchTask.status)"
              >任务 {{ aiMatchTask.statusLabel || aiMatchTask.status }}</el-tag>
              <el-button link type="primary" style="margin-left:auto" @click="refreshAiMatchDetail">刷新结果</el-button>
            </div>
            <div v-if="sourceSelection" class="source-selection kv-grid kv-grid--3">
              <div class="kv-row kv-row--full">
                <span class="kv-label">采购链接</span>
                <span class="kv-value link-row-inline">
                  <a
                    v-if="sourceSelection.purchaseUrl"
                    :href="sourceSelection.purchaseUrl"
                    target="_blank"
                    rel="noopener"
                    class="link link-ellipsis"
                    :title="sourceSelection.purchaseUrl"
                  >{{ sourceSelection.purchaseUrl }}</a>
                  <span v-else>—</span>
                  <a
                    v-if="sourceSelection.purchaseUrl"
                    :href="sourceSelection.purchaseUrl"
                    target="_blank"
                    rel="noopener"
                    class="open-link"
                  >打开</a>
                </span>
              </div>
              <div class="kv-row">
                <span class="kv-label">采购规格</span>
                <span class="kv-value" :title="sourceSelection.purchaseSpec || ''">{{ sourceSelection.purchaseSpec || '—' }}</span>
              </div>
              <div class="kv-row">
                <span class="kv-label">Offer</span>
                <span class="kv-value">{{ sourceSelection.selectedOfferId || '—' }}</span>
              </div>
              <div class="kv-row">
                <span class="kv-label">采购 SKU</span>
                <span class="kv-value">{{ sourceSelection.purchaseSkuId || '—' }}</span>
              </div>
              <div class="kv-row">
                <span class="kv-label">采购价格</span>
                <span class="kv-value">
                  <template v-if="sourceSelection.purchasePrice != null">
                    {{ formatPlatformPrice(sourceSelection.purchasePrice, sourceSelection.purchaseCurrency || 'CNY') }}
                  </template>
                  <template v-else>—</template>
                </span>
              </div>
              <div class="kv-row">
                <span class="kv-label">包装重量</span>
                <span class="kv-value">
                  <template v-if="sourceSelection.packageWeight != null">
                    {{ formatWeight(sourceSelection.packageWeight, sourceSelection.packageWeightUnit) }}
                  </template>
                  <template v-else>—</template>
                </span>
              </div>
              <div v-if="sourceSelection.reason" class="kv-row kv-row--full">
                <span class="kv-label">选择理由</span>
                <span class="kv-value" :title="sourceSelection.reason">{{ sourceSelection.reason }}</span>
              </div>
            </div>
            <p v-else class="hint-inline">尚未选择货源</p>
          </div>

          <div
            class="detail-split"
            :class="{ 'detail-split--amazon': detail.platform === 'AMAZON' }"
          >
            <div class="detail-split-left">
              <div class="detail-layout">
                <div class="detail-media" v-if="detailImages.length">
                  <el-image
                    class="detail-main"
                    :src="detailImages[0]"
                    fit="contain"
                    referrerpolicy="no-referrer"
                    :preview-src-list="detailImages"
                    preview-teleported
                  />
                  <div class="detail-thumbs" v-if="detailImages.length > 1">
                    <el-image
                      v-for="(url, idx) in detailImages.slice(0, 8)"
                      :key="idx"
                      :src="url"
                      fit="cover"
                      class="thumb"
                      referrerpolicy="no-referrer"
                      :class="{ active: idx === 0 }"
                      :preview-src-list="detailImages"
                      :initial-index="idx"
                      preview-teleported
                    />
                  </div>
                  <div class="img-count">共 {{ detailImages.length }} 张</div>
                </div>

                <div class="detail-meta">
                  <h3 class="detail-title" :title="detail.title || ''">{{ detail.title || '—' }}</h3>

                  <div class="kv-grid kv-grid--2">
                    <div class="kv-row">
                      <span class="kv-label">平台</span>
                      <span class="kv-value">{{ detail.platform }}</span>
                    </div>
                    <div class="kv-row">
                      <span class="kv-label">状态</span>
                      <span class="kv-value">
                        <el-tag :type="productStatusType(detail.status)" effect="plain" size="small">
                          {{ productStatusLabel(detail.status) }}
                        </el-tag>
                      </span>
                    </div>
                    <div class="kv-row">
                      <span class="kv-label">来源任务</span>
                      <span class="kv-value">
                        <template v-if="detail.jobId">#{{ detail.jobId }}</template>
                        <template v-else>—</template>
                      </span>
                    </div>
                    <div class="kv-row">
                      <span class="kv-label">ASIN</span>
                      <span class="kv-value">{{ detail.platformProductId || '—' }}</span>
                    </div>
                    <div v-if="showSku" class="kv-row">
                      <span class="kv-label">SKU</span>
                      <span class="kv-value">{{ detail.sku }}</span>
                    </div>
                    <div class="kv-row">
                      <span class="kv-label">颜色</span>
                      <span class="kv-value">{{ detail.color || '—' }}</span>
                    </div>
                    <div class="kv-row">
                      <span class="kv-label">尺寸</span>
                      <span class="kv-value">{{ detail.size || '—' }}</span>
                    </div>
                    <div class="kv-row">
                      <span class="kv-label">重量</span>
                      <span class="kv-value">
                        <template v-if="detail.weight != null">{{ formatWeight(detail.weight, detail.weightUnit) }}</template>
                        <template v-else>—</template>
                      </span>
                    </div>
                    <div class="kv-row">
                      <span class="kv-label">平台价格</span>
                      <span class="kv-value">{{ detailPriceLabel || '—' }}</span>
                    </div>
                    <div class="kv-row kv-row--full">
                      <span class="kv-label">商品链接</span>
                      <span class="kv-value">
                        <a v-if="primaryLink" :href="primaryLink" target="_blank" rel="noopener" class="link">打开</a>
                        <span v-else>—</span>
                        <span v-if="showPurchaseExtra" class="link-extra">
                          · <a :href="detail.purchaseUrl" target="_blank" rel="noopener" class="link">采购链接</a>
                        </span>
                      </span>
                    </div>
                    <div class="kv-row kv-row--full">
                      <span class="kv-label">类目路径</span>
                      <span
                        class="kv-value"
                        :title="detail.categoryPath?.length ? detail.categoryPath.join(' > ') : ''"
                      >
                        <template v-if="detail.categoryPath && detail.categoryPath.length">
                          {{ detail.categoryPath.join(' > ') }}
                        </template>
                        <template v-else>—</template>
                      </span>
                    </div>
                  </div>

                  <div v-if="detailTierText" class="tier-line">阶梯价：{{ detailTierText }}</div>

                  <div class="copy-section">
                    <div class="copy-section-title">文案</div>
                    <pre class="copy-block">{{ detail.copywriting || '—' }}</pre>
                  </div>

                  <el-collapse v-model="detailCollapse" class="detail-collapse">
                    <el-collapse-item title="扩展 attrs" name="attrs">
                      <pre class="copy-block">{{ formatAttrs(detail.attrsJson) }}</pre>
                    </el-collapse-item>
                  </el-collapse>
                </div>
              </div>
            </div>

            <div v-if="detail.platform === 'AMAZON'" class="detail-split-right">
              <p class="hint-inline ai-match-hint">先「以图搜货」并入库 1688，再点「发给 Cursor 选源」；只发送本条 RAW ID。</p>
              <Clean1688SourceCards
                :candidates="sourceCandidates"
                :selected-match-id="selectedMatchId"
                :loading="candidatesLoading"
              />
              <ImageSearchMatchesPanel
                ref="matchesPanelRef"
                :asin="detail.platformProductId || detail.asin || ''"
                :selected-match-id="selectedMatchId"
              />
            </div>
          </div>
        </template>
      </div>
      <template #footer>
        <el-button
          v-if="detail && detail.platform === 'AMAZON' && detailImages[0]"
          type="warning"
          :loading="imageSearchingId === detail.id"
          @click="startImageSearch(detail)"
        >以图搜货</el-button>
        <el-button
          v-if="detail && detail.platform === 'AMAZON'"
          type="success"
          :loading="aiMatchSendingId === detail.id"
          @click="sendAiMatchTask(detail.id)"
        >发给 Cursor 选源</el-button>
        <el-button
          v-if="detail"
          type="primary"
          @click="cleanOne(detail.id); detailVisible = false"
        >清洗入库</el-button>
        <el-button @click="detailVisible = false">关闭</el-button>
      </template>
    </el-dialog>

    <el-dialog
      v-model="aiMatchSettingsVisible"
      title="选源设置"
      width="520px"
      destroy-on-close
      align-center
    >
      <p class="settings-hint">「发给 Cursor 选源」按下方模式执行。旧设置「仅复制 / SDK」已自动切到「模拟粘贴并发送」。配置保存在本机浏览器。</p>
      <el-radio-group v-model="aiMatchSettingsForm.mode" class="settings-modes">
        <el-radio
          v-for="m in AI_MATCH_MODES"
          :key="m.value"
          :label="m.value"
          class="settings-mode-row"
        >
          <span class="settings-mode-label">{{ m.label }}</span>
          <span class="settings-mode-desc">{{ m.desc }}</span>
        </el-radio>
      </el-radio-group>
      <el-alert
        v-if="aiMatchSettingsForm.mode === 'paste_send'"
        type="warning"
        :closable="false"
        show-icon
        class="settings-alert"
        title="请先打开 Cursor 并点开 Agent 输入框；将尝试聚焦窗口后 Ctrl+V / Enter。失败时剪贴板仍有内容，可手动粘贴。"
      />
      <el-alert
        v-if="aiMatchSettingsForm.mode === 'sdk_auto'"
        type="info"
        :closable="false"
        show-icon
        class="settings-alert"
        title="SDK 模式不会在 Cursor 聊天框出现消息。需本机 CURSOR_API_KEY；缺密钥会立刻失败并提示改用模拟粘贴。"
      />
      <template #footer>
        <el-button @click="aiMatchSettingsVisible = false">取消</el-button>
        <el-button type="primary" @click="saveAiMatchSettings">保存</el-button>
      </template>
    </el-dialog>

    <el-divider />
    <h3>商品标注</h3>
    <div class="toolbar">
      <el-input-number v-model="tagForm.productId" placeholder="商品ID" />
      <el-select v-model="tagForm.tagIds" multiple placeholder="选择标签" style="width:280px">
        <el-option v-for="t in tags" :key="t.id" :label="t.name" :value="t.id" />
      </el-select>
      <el-button type="primary" @click="assignTags">保存标注</el-button>
    </div>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import http from '../api/http'
import { ElMessage, ElMessageBox } from 'element-plus'
import { enrichSkusWithImages } from '../utils/images'
import ImageSearchMatchesPanel from '../components/ImageSearchMatchesPanel.vue'
import Clean1688SourceCards from '../components/Clean1688SourceCards.vue'
import { AI_MATCH_MODES, loadSettings, saveSettings } from '../utils/aiMatchSettings'

const loading = ref(false)
const rawItems = ref([])
const selected = ref([])
const stats = reactive({ rawPending: 0, cleaned: 0 })
const tags = ref([])
const tagForm = reactive({ productId: null, tagIds: [] })

const detailVisible = ref(false)
const detailLoading = ref(false)
const detail = ref(null)
/** 扩展 attrs 默认折叠；文案始终展开 */
const detailCollapse = ref([])
const imageSearchingId = ref(null)
const batchImageSearching = ref(false)
const matchesPanelRef = ref(null)
const aiMatchSendingId = ref(null)
const aiMatchTask = ref(null)
const sourceCandidates = ref([])
const candidatesLoading = ref(false)
let aiMatchPollTimer = null

const aiMatchSettingsVisible = ref(false)
const aiMatchSettingsForm = reactive({ mode: loadSettings().mode })

function openAiMatchSettings() {
  const s = loadSettings()
  aiMatchSettingsForm.mode = s.mode
  aiMatchSettingsVisible.value = true
}

function saveAiMatchSettings() {
  const saved = saveSettings({ mode: aiMatchSettingsForm.mode })
  aiMatchSettingsVisible.value = false
  ElMessage.success(
    saved.mode === 'paste_send'
      ? '已保存：将粘贴到 Cursor 并发送'
      : '已保存'
  )
}

const detailImages = computed(() => {
  const list = detail.value?.imageUrls
  return Array.isArray(list) ? list.filter(Boolean) : []
})

const detailAttrs = computed(() => {
  const raw = detail.value?.attrsJson
  if (!raw) return null
  try {
    return typeof raw === 'string' ? JSON.parse(raw) : raw
  } catch {
    return null
  }
})

const detailOffer = computed(() => detailAttrs.value?.offer || null)

const detailSkus = computed(() => {
  const attrs = detailAttrs.value
  const list = attrs?.skus
  if (!Array.isArray(list) || !list.length) return []
  return enrichSkusWithImages(list, attrs?.skuProps)
})

const detailPriceLabel = computed(() => {
  const d = detail.value
  if (!d) return ''
  const offer = detailOffer.value
  const cur = (d.currency || '').trim()
  const display = offer?.priceDisplay
  if (display) return cur ? `${display} ${cur}` : String(display)
  const min = offer?.priceMin
  const max = offer?.priceMax
  if (min != null && max != null && min !== max) {
    return cur ? `${min}-${max} ${cur}` : `${min}-${max}`
  }
  if (d.price != null) return formatPlatformPrice(d.price, d.currency)
  if (min != null) return formatPlatformPrice(min, d.currency)
  return ''
})

const detailTierText = computed(() => {
  const tiers = detailOffer.value?.tierPrices
  if (!Array.isArray(tiers) || !tiers.length) return ''
  const cur = (detail.value?.currency || 'CNY').trim()
  return tiers
    .map((t) => {
      const p = t?.price
      if (p == null) return ''
      const ba = t.beginAmount
      return ba != null ? `≥${ba}件 ${p}${cur ? ' ' + cur : ''}` : `${p}${cur ? ' ' + cur : ''}`
    })
    .filter(Boolean)
    .join(' · ')
})

const showSku = computed(() => {
  const d = detail.value
  if (!d?.sku) return false
  return String(d.sku).trim().toUpperCase() !== String(d.platformProductId || '').trim().toUpperCase()
})

const primaryLink = computed(() => detail.value?.productUrl || detail.value?.purchaseUrl || '')

const showPurchaseExtra = computed(() => {
  const d = detail.value
  if (!d?.purchaseUrl || !d?.productUrl) return false
  return String(d.purchaseUrl).trim() !== String(d.productUrl).trim()
})

const sourceSelection = computed(() => {
  return detail.value?.sourceSelection || aiMatchTask.value?.result || null
})

const selectedMatchId = computed(() => sourceSelection.value?.selectedMatchId ?? null)

function aiMatchStatusType(status) {
  if (status === 'DONE') return 'success'
  if (status === 'FAILED') return 'danger'
  if (status === 'RUNNING') return 'warning'
  return 'info'
}

function aiCollectLabel(status) {
  if (status === 'MATCHED') return '匹配完成'
  if (status === 'RUNNING') return '匹配中'
  if (status === 'FAILED') return '匹配失败'
  return '未匹配'
}

function aiCollectType(status) {
  if (status === 'MATCHED') return 'success'
  if (status === 'RUNNING') return 'warning'
  if (status === 'FAILED') return 'danger'
  return 'info'
}

function buildLocalPrompt(rawId, asin, taskId) {
  const a = asin || ''
  if (taskId) {
    return [
      'Run Skill ai-source-match (.cursor/skills/ai-source-match/SKILL.md).',
      `taskId=${taskId}`,
      `rawId=${rawId}`,
      `asin=${a}`,
      'Preferred:',
      `1) POST /api/ai-match/tasks/${taskId}/claim`,
      `2) GET /api/ai-match/tasks/${taskId}/bundle`,
      '3) Pick one ingested offer+sku from candidates only',
      `4) POST /api/ai-match/tasks/${taskId}/result`,
      `Fallback: GET /api/clean/raw/${rawId} + GET /api/ai-match/candidates?rawId=${rawId} → POST /api/ai-match/apply?rawId=${rawId}`,
      `On failure: POST /api/ai-match/tasks/${taskId}/fail or /api/ai-match/fail-by-raw?rawId=${rawId} {"errorMessage":"..."}`,
      'Auth: Bearer <localStorage.rgt_token>  Base: http://localhost:8080',
      'Do not invent offer/sku not in candidates.'
    ].join('\n')
  }
  return [
    'Run Skill ai-source-match (.cursor/skills/ai-source-match/SKILL.md).',
    `rawId=${rawId}`,
    `asin=${a}`,
    `1) GET /api/clean/raw/${rawId}`,
    `2) GET /api/ai-match/candidates?rawId=${rawId}`,
    '3) Pick one ingested offer+sku from candidates only',
    `4) POST /api/ai-match/apply?rawId=${rawId}`,
    `On failure: POST /api/ai-match/fail-by-raw?rawId=${rawId} {"errorMessage":"..."}`,
    'Auth: Bearer <localStorage.rgt_token>  Base: http://localhost:8080',
    'Do not invent offer/sku not in candidates.'
  ].join('\n')
}

function clearAiMatchPoll() {
  if (aiMatchPollTimer) {
    clearInterval(aiMatchPollTimer)
    aiMatchPollTimer = null
  }
}

function startAiMatchPoll(rawId) {
  clearAiMatchPoll()
  let attempts = 0
  const maxAttempts = 60
  aiMatchPollTimer = setInterval(async () => {
    attempts += 1
    try {
      const fresh = await http.get(`/clean/raw/${rawId}`, { silent: true })
      const st = fresh?.aiCollectStatus
      const row = rawItems.value.find((r) => r.id === rawId)
      if (row && fresh) {
        row.aiCollectStatus = fresh.aiCollectStatus
        row.aiCollectStatusLabel = fresh.aiCollectStatusLabel
        row.aiCollectMessage = fresh.aiCollectMessage
      }
      if (detailVisible.value && detail.value?.id === rawId && fresh) {
        detail.value = fresh
        await loadAiMatchTask(rawId)
      }
      if (st === 'MATCHED' || st === 'FAILED') {
        clearAiMatchPoll()
        await load()
        if (detailVisible.value && detail.value?.id === rawId) {
          await loadSourceCandidates(detail.value.platformProductId, rawId)
          matchesPanelRef.value?.reload?.()
          ElMessage.success(st === 'MATCHED' ? 'AI采集：匹配完成' : 'AI采集：匹配失败')
        }
      }
    } catch (_) {
      /* keep polling */
    }
    if (attempts >= maxAttempts) clearAiMatchPoll()
  }, 2000)
}

async function copyPromptText(prompt, successMsg) {
  try {
    await navigator.clipboard.writeText(prompt)
    ElMessage.success(successMsg || '提示词已复制，请粘贴到 Cursor 对话并运行')
  } catch {
    ElMessageBox.alert(prompt, 'Cursor 提示词（请手动复制）', { confirmButtonText: '关闭' })
  }
}

async function dispatchAiMatch(mode, prompt, rawId) {
  try {
    const res = await http.post('/ai-match/dispatch', { mode, prompt, rawId }, { silent: true })
    return res
  } catch (e) {
    return { accepted: false, message: e?.message || 'dispatch 失败' }
  }
}

function productStatusLabel(status) {
  if (status === 'RAW') return '已抓取·待清洗'
  if (status === 'CLEANING') return '清洗中'
  if (status === 'CLEANED') return '已清洗'
  if (status === 'TAGGED') return '已标注'
  if (status === 'PUBLISHED') return '已发布'
  if (status === 'PENDING') return '待处理'
  if (status === 'FAILED') return '失败'
  return status || '—'
}

function productStatusType(status) {
  if (status === 'RAW') return 'warning'
  if (status === 'CLEANING') return 'info'
  if (status === 'CLEANED' || status === 'TAGGED' || status === 'PUBLISHED') return 'success'
  if (status === 'FAILED') return 'danger'
  return 'info'
}

function formatPlatformPrice(price, currency) {
  if (price == null) return '—'
  const cur = (currency || '').trim()
  return cur ? `${price} ${cur}` : String(price)
}

function formatWeight(weight, unit) {
  if (weight == null) return '—'
  const u = (unit || '').trim()
  return u ? `${weight} ${u}` : String(weight)
}

async function load() {
  loading.value = true
  try {
    // Move leftover 1688 RAW into 1688管理 before listing clean queue.
    try {
      await http.post('/clean/transfer-1688')
    } catch {
      /* ignore */
    }
    const [raw, st, tg] = await Promise.all([
      http.get('/clean/raw', { params: { status: 'RAW', page: 0, size: 50 } }),
      http.get('/clean/stats'),
      http.get('/meta/tags')
    ])
    const items = Array.isArray(raw.items) ? raw.items : []
    rawItems.value = items.filter((r) => r.platform !== 'ALIBABA_1688')
    Object.assign(stats, st)
    tags.value = tg
    selected.value = []
  } finally {
    loading.value = false
  }
}

function onSelect(rows) {
  selected.value = rows.map(r => r.id)
}

async function openDetail(id) {
  detailVisible.value = true
  detailLoading.value = true
  detail.value = null
  aiMatchTask.value = null
  sourceCandidates.value = []
  detailCollapse.value = []
  try {
    detail.value = await http.get(`/clean/raw/${id}`)
    detailCollapse.value = []
    await Promise.all([
      loadAiMatchTask(id),
      loadSourceCandidates(detail.value?.platformProductId, id)
    ])
  } catch (e) {
    ElMessage.error(e.message || '加载详情失败')
    detailVisible.value = false
  } finally {
    detailLoading.value = false
  }
}

async function loadAiMatchTask(rawId) {
  if (rawId == null) {
    aiMatchTask.value = null
    return
  }
  try {
    aiMatchTask.value = await http.get('/ai-match/tasks', { params: { rawId } })
  } catch {
    aiMatchTask.value = null
  }
}

async function loadSourceCandidates(asin, rawId) {
  candidatesLoading.value = true
  try {
    const data = await http.get('/ai-match/candidates', {
      params: {
        ...(asin ? { asin } : {}),
        ...(rawId != null ? { rawId } : {})
      }
    })
    sourceCandidates.value = Array.isArray(data) ? data : []
  } catch {
    sourceCandidates.value = []
  } finally {
    candidatesLoading.value = false
  }
}

async function refreshAiMatchDetail() {
  if (!detail.value?.id) return
  try {
    detail.value = await http.get(`/clean/raw/${detail.value.id}`)
    await Promise.all([
      loadAiMatchTask(detail.value.id),
      loadSourceCandidates(detail.value.platformProductId, detail.value.id)
    ])
    matchesPanelRef.value?.reload?.()
    ElMessage.success('已刷新选源结果')
  } catch (_) {
    /* interceptor */
  }
}

async function sendAiMatchTask(rawId) {
  const id = rawId ?? detail.value?.id
  if (id == null) return
  aiMatchSendingId.value = id
  const row = rawItems.value.find((r) => r.id === id)
  const asin = detail.value?.id === id
    ? (detail.value.platformProductId || '')
    : (row?.asin || row?.platformProductId || '')
  const mode = loadSettings().mode || 'paste_send'

  // Clipboard-first: always have a local prompt even if APIs are down.
  let prompt = buildLocalPrompt(id, asin, null)
  let task = null

  try {
    task = await http.post('/ai-match/tasks', { rawId: id }, { silent: true })
    if (task?.cursorPrompt) prompt = task.cursorPrompt
    else if (task?.id) prompt = buildLocalPrompt(id, asin, task.id)
    if (detail.value?.id === id) aiMatchTask.value = task
  } catch (_) {
    try {
      const marked = await http.post('/ai-match/mark-running', null, {
        params: { rawId: id },
        silent: true
      })
      if (detail.value?.id === id && marked) {
        detail.value = { ...detail.value, ...marked }
      }
    } catch (__) {
      /* still copy / dispatch */
    }
  }

  // Optimistic UI: 匹配中
  if (detail.value?.id === id) {
    detail.value = {
      ...detail.value,
      aiCollectStatus: 'RUNNING',
      aiCollectStatusLabel: '匹配中'
    }
  }
  if (row) {
    row.aiCollectStatus = 'RUNNING'
    row.aiCollectStatusLabel = '匹配中'
  }

  if (mode === 'clipboard') {
    await copyPromptText(prompt)
  } else if (mode === 'sdk_auto' || mode === 'paste_send') {
    const copyHint = mode === 'paste_send'
      ? '提示词已复制；正在模拟粘贴到 Cursor…'
      : '提示词已复制；正在本机派发 SDK…'
    await copyPromptText(prompt, copyHint)
    const res = await dispatchAiMatch(mode, prompt, id)
    const ok = !!res?.accepted
    if (ok) {
      ElMessage.success(
        mode === 'paste_send'
          ? (res.message || '已尝试粘贴并发送到 Cursor')
          : (res.message || '已后台启动 SDK 选源')
      )
    } else {
      ElMessage.warning(
        (res?.message || '本机派发失败') + '；请到 Cursor 手动 Ctrl+V'
      )
    }
  } else {
    await copyPromptText(prompt)
  }

  startAiMatchPoll(id)
  aiMatchSendingId.value = null
}

function resolveExtId() {
  try {
    const fromDom = document.documentElement?.dataset?.rgtExtId
    if (fromDom) return fromDom
  } catch (_) { /* ignore */ }
  try {
    return localStorage.getItem('rgt_ext_id') || ''
  } catch (_) {
    return ''
  }
}

function hasLocalBridge() {
  try {
    return document.documentElement?.dataset?.rgtBridge === '1' || !!resolveExtId()
  } catch (_) {
    return false
  }
}

function tryDirectExtensionNotify({ imageUrl, jobId, sourceAsin, sourceRawId }) {
  if (!hasLocalBridge()) return
  const requestId = `rgt-img-${Date.now()}`
  const payload = {
    source: 'RGT_DMS',
    type: 'RGT_1688_IMAGE_SEARCH',
    imageUrl,
    jobId,
    sourceAsin,
    sourceRawId,
    requestId
  }
  try {
    const extId = resolveExtId()
    const chromeRuntime = typeof chrome !== 'undefined' ? chrome.runtime : null
    if (extId && chromeRuntime && typeof chromeRuntime.sendMessage === 'function') {
      chromeRuntime.sendMessage(extId, payload, () => {
        void chromeRuntime.lastError
      })
    }
  } catch (_) { /* ignore */ }
  try {
    window.postMessage(payload, '*')
  } catch (_) { /* ignore */ }
}

/** @returns {{ imageUrl: string, asin: string, platform: string } | { error: string }} */
function resolveImageSearchTarget(row) {
  if (!row) return { error: '无效行' }
  if (row.platform && row.platform !== 'AMAZON') {
    return { error: '仅支持 Amazon' }
  }
  const imageUrl = (
    row.imageUrl ||
    (Array.isArray(row.imageUrls) && row.imageUrls[0]) ||
    (detail.value && detail.value.id === row.id && detailImages.value[0]) ||
    ''
  ).trim()
  const asin = (row.asin || row.platformProductId || '').trim()
  if (!imageUrl) return { error: '没有主图' }
  if (!asin) return { error: '缺少 ASIN' }
  return {
    imageUrl,
    asin,
    platform: row.platform || 'AMAZON'
  }
}

async function startImageSearch(row) {
  if (!row) return
  const target = resolveImageSearchTarget(row)
  if (target.error) {
    ElMessage.warning(
      target.error === '没有主图'
        ? '该商品没有主图，无法以图搜货'
        : target.error === '缺少 ASIN'
          ? '缺少 ASIN，无法建立关联'
          : target.error
    )
    return
  }
  imageSearchingId.value = row.id
  try {
    const job = await http.post('/extension/image-search-jobs', {
      imageUrl: target.imageUrl,
      sourceAsin: target.asin,
      sourceRawId: row.id,
      sourcePlatform: target.platform
    })
    ElMessage.success('已发送图搜任务；Chrome 中 RGT 将打开 1688 并抓取前 3 条')
    tryDirectExtensionNotify({
      imageUrl: target.imageUrl,
      jobId: job?.id,
      sourceAsin: target.asin,
      sourceRawId: row.id
    })
    // Refresh matches panel shortly (offers appear after 图搜页上报)
    setTimeout(() => {
      matchesPanelRef.value?.reload?.()
    }, 8000)
  } catch (_) {
    // interceptor toasts
  } finally {
    imageSearchingId.value = null
  }
}

async function batchImageSearch() {
  const selectedIds = new Set(selected.value)
  let candidates
  if (selectedIds.size) {
    candidates = rawItems.value.filter((r) => selectedIds.has(r.id))
  } else {
    // Pull a larger RAW page so batch is not limited to the visible table page.
    try {
      const raw = await http.get('/clean/raw', {
        params: { status: 'RAW', page: 0, size: 200 },
        silent: true
      })
      const items = Array.isArray(raw?.items) ? raw.items : []
      candidates = items.filter((r) => r.platform !== 'ALIBABA_1688')
      if (candidates.length) {
        rawItems.value = candidates
      }
    } catch (_) {
      candidates = rawItems.value.slice()
    }
  }

  if (!candidates.length) {
    ElMessage.warning(selectedIds.size ? '勾选中没有可处理行' : '当前列表没有待清洗数据')
    return
  }

  const eligible = []
  let skipped = 0
  for (const row of candidates) {
    const target = resolveImageSearchTarget(row)
    if (target.error) {
      skipped++
      continue
    }
    eligible.push({ row, target })
  }

  if (!eligible.length) {
    ElMessage.warning(`没有可入队项（跳过 ${skipped} 条：需 Amazon 主图+ASIN）`)
    return
  }

  try {
    await ElMessageBox.confirm(
      selectedIds.size
        ? `将为勾选中 ${eligible.length} 条创建图搜任务（跳过 ${skipped} 条），Chrome 中 RGT 会逐条打开 1688 图搜，确认继续？`
        : `未勾选：将为列表中 ${eligible.length} 条创建图搜任务（跳过 ${skipped} 条），Chrome 中 RGT 会逐条打开 1688 图搜，确认继续？`,
      '批量以图搜货',
      { type: 'warning', confirmButtonText: '入队并逐条图搜' }
    )
  } catch {
    return
  }

  batchImageSearching.value = true
  let created = 0
  let failed = 0
  let firstNotify = null
  try {
    for (const { row, target } of eligible) {
      try {
        const job = await http.post('/extension/image-search-jobs', {
          imageUrl: target.imageUrl,
          sourceAsin: target.asin,
          sourceRawId: row.id,
          sourcePlatform: target.platform
        }, { silent: true })
        created++
        if (!firstNotify) {
          firstNotify = {
            imageUrl: target.imageUrl,
            jobId: job?.id,
            sourceAsin: target.asin,
            sourceRawId: row.id
          }
        }
      } catch (_) {
        failed++
      }
    }
    if (firstNotify) {
      tryDirectExtensionNotify(firstNotify)
    }
    const parts = [`已入队 ${created} 条图搜任务，插件将逐条执行`]
    if (skipped > 0) parts.push(`跳过 ${skipped} 条`)
    if (failed > 0) parts.push(`失败 ${failed} 条`)
    ElMessage({
      type: created > 0 ? 'success' : 'warning',
      duration: 8000,
      showClose: true,
      message: parts.join('，')
    })
  } finally {
    batchImageSearching.value = false
  }
}

function formatAttrs(attrsJson) {
  if (!attrsJson) return '—'
  try {
    return JSON.stringify(JSON.parse(attrsJson), null, 2)
  } catch {
    return attrsJson
  }
}

async function cleanOne(id) {
  await http.post(`/clean/raw/${id}`)
  ElMessage.success('清洗完成，已进入商品档案')
  load()
}

async function cleanPending() {
  await http.post('/clean/pending', null, { params: { batchSize: 200 } })
  ElMessage.success('已提交清洗队列')
  setTimeout(load, 1000)
}

async function recleanSelected() {
  const data = await http.post('/clean/raw/batch', selected.value)
  ElMessage.success(`成功 ${data.success}，失败 ${data.failed}`)
  load()
}

async function removeOne(id) {
  await ElMessageBox.confirm('确认删除该已抓取记录？', '提示')
  await http.delete(`/clean/raw/${id}`)
  ElMessage.success('已删除')
  load()
}

async function removeSelected() {
  if (!selected.value.length) return
  await ElMessageBox.confirm(`确认删除所选 ${selected.value.length} 条 RAW 记录？`, '删除所选')
  const data = await http.post('/clean/raw/batch-delete', selected.value)
  ElMessage.success(`已删除 ${data.deleted} 条`)
  load()
}

async function removeAllOnPage() {
  if (!rawItems.value.length) return
  await ElMessageBox.confirm(`确认全选并删除本页全部 ${rawItems.value.length} 条 RAW 记录？`, '全选删除')
  const ids = rawItems.value.map((r) => r.id)
  const data = await http.post('/clean/raw/batch-delete', ids)
  ElMessage.success(`已删除 ${data.deleted} 条`)
  load()
}

async function assignTags() {
  await http.post(`/clean/products/${tagForm.productId}/tags`, tagForm.tagIds)
  ElMessage.success('标注已保存')
}

onMounted(load)

onBeforeUnmount(() => {
  clearAiMatchPoll()
})
</script>

<style scoped>
.muted {
  color: #94a3b8;
}
.link {
  color: var(--el-color-primary);
  text-decoration: none;
  font-size: 12px;
}
.link:hover {
  text-decoration: underline;
}
.link-extra {
  margin-left: 2px;
  color: #94a3b8;
  font-size: 12px;
}
.detail-body {
  min-height: 80px;
}
.detail-split {
  display: block;
}
.detail-split--amazon {
  display: grid;
  grid-template-columns: minmax(0, 1.05fr) minmax(0, 0.95fr);
  gap: 14px;
  align-items: start;
}
.detail-split-left,
.detail-split-right {
  min-width: 0;
  align-self: start;
}
.detail-split-right {
  max-height: calc(100vh - 220px);
  overflow-y: auto;
  padding-right: 2px;
}
.detail-layout {
  display: grid;
  grid-template-columns: 180px minmax(0, 1fr);
  gap: 12px;
  align-items: start;
}
.detail-media {
  align-self: start;
}
.detail-main {
  width: 100%;
  height: 160px;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  background: #fafafa;
}
.detail-thumbs {
  display: flex;
  flex-wrap: nowrap;
  gap: 4px;
  margin-top: 6px;
  overflow-x: auto;
  padding-bottom: 2px;
}
.thumb {
  width: 36px;
  height: 36px;
  border-radius: 4px;
  border: 1px solid #e2e8f0;
  cursor: pointer;
  flex-shrink: 0;
}
.thumb.active {
  border-color: var(--el-color-primary);
}
.img-count {
  margin-top: 4px;
  font-size: 12px;
  color: #94a3b8;
}
.detail-title {
  margin: 0 0 8px;
  font-size: 14px;
  font-weight: 600;
  line-height: 1.35;
  color: #0f172a;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.kv-grid {
  display: grid;
  gap: 0;
  border: 1px solid #e2e8f0;
  border-radius: 6px;
  overflow: hidden;
  background: #fff;
}
.kv-grid--2 {
  grid-template-columns: 1fr 1fr;
}
.kv-grid--3 {
  grid-template-columns: 1fr 1fr 1fr;
}
.kv-row {
  display: grid;
  grid-template-columns: 72px minmax(0, 1fr);
  min-height: 30px;
  border-bottom: 1px solid #f1f5f9;
  border-right: 1px solid #f1f5f9;
}
.kv-grid--2 .kv-row:nth-last-child(-n + 2),
.kv-grid--3 .kv-row:nth-last-child(-n + 3) {
  border-bottom: none;
}
.kv-row--full {
  grid-column: 1 / -1;
  border-right: none;
}
.kv-label {
  display: flex;
  align-items: center;
  padding: 4px 8px;
  font-size: 12px;
  color: #64748b;
  background: #f8fafc;
  border-right: 1px solid #f1f5f9;
}
.kv-value {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  padding: 4px 8px;
  font-size: 12px;
  color: #334155;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.copy-section {
  margin-top: 8px;
}
.copy-section-title {
  font-size: 12px;
  font-weight: 600;
  color: #475569;
  margin-bottom: 4px;
}
.detail-collapse {
  margin-top: 6px;
  border: none;
}
.detail-collapse :deep(.el-collapse-item__header) {
  height: 32px;
  line-height: 32px;
  font-size: 12px;
  color: #475569;
}
.detail-collapse :deep(.el-collapse-item__wrap) {
  border-bottom: none;
}
.detail-collapse :deep(.el-collapse-item__content) {
  padding-bottom: 6px;
}
.tier-line {
  margin-top: 6px;
  font-size: 12px;
  color: #64748b;
  line-height: 1.35;
}
.selected-source-block {
  margin: 0 0 10px;
  padding: 8px 10px;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  background: #f8fafc;
}
.ai-match-title {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  font-weight: 600;
  margin-bottom: 4px;
  color: #334155;
}
.ai-match-hint {
  margin: 0 0 8px;
  color: #94a3b8;
}
.hint-inline {
  margin: 0;
  font-size: 12px;
  color: #94a3b8;
  line-height: 1.4;
}
.link-ellipsis {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.source-selection {
  margin-top: 4px;
}
.link-row-inline {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  width: 100%;
}
.open-link {
  color: var(--el-color-primary);
  text-decoration: none;
  font-weight: 500;
  flex-shrink: 0;
  font-size: 12px;
}
.open-link:hover {
  text-decoration: underline;
}
.sku-block {
  margin-top: 12px;
}
.sku-title {
  font-size: 13px;
  font-weight: 600;
  margin-bottom: 6px;
  color: #334155;
}
.sku-table {
  width: 100%;
}
.sku-thumb {
  width: 40px;
  height: 40px;
  border-radius: 4px;
  display: block;
}
.sku-thumb-empty {
  display: inline-block;
  width: 40px;
  height: 40px;
  border-radius: 4px;
  background: #f1f5f9;
}
.copy-block {
  margin: 0;
  white-space: pre-wrap;
  word-break: break-word;
  font-family: inherit;
  font-size: 12px;
  line-height: 1.4;
  max-height: 120px;
  overflow: auto;
}
</style>

<style>
/* dialog is teleported — unscoped */
.raw-detail-dialog {
  max-width: 1180px;
  margin-top: 4vh !important;
}
.raw-detail-dialog .el-dialog__body {
  max-height: calc(100vh - 140px);
  overflow-y: auto;
  padding-top: 10px;
  padding-bottom: 8px;
}
.raw-detail-dialog .el-dialog__header {
  padding-bottom: 8px;
}
@media (max-width: 900px) {
  .raw-detail-dialog .detail-split--amazon {
    grid-template-columns: 1fr;
  }
  .raw-detail-dialog .detail-split-right {
    max-height: none;
  }
  .raw-detail-dialog .detail-layout {
    grid-template-columns: 1fr;
  }
}
.settings-hint {
  margin: 0 0 12px;
  font-size: 13px;
  color: #64748b;
  line-height: 1.45;
}
.settings-modes {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 12px;
  width: 100%;
}
.settings-mode-row {
  height: auto;
  margin: 0;
  align-items: flex-start;
  white-space: normal;
}
.settings-mode-label {
  display: block;
  font-weight: 600;
  color: #334155;
}
.settings-mode-desc {
  display: block;
  margin-top: 2px;
  font-size: 12px;
  color: #64748b;
  line-height: 1.4;
  font-weight: 400;
}
.settings-alert {
  margin-top: 14px;
}
</style>
