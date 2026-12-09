<template>
  <div v-if="matches.length || loading" class="match-block">
    <div class="match-title">
      1688 同款关联（{{ matches.length }}）
      <el-button link type="primary" :loading="loading" @click="reload">刷新</el-button>
    </div>
    <el-table
      :data="matches"
      size="small"
      border
      class="match-table"
      max-height="280"
      v-loading="loading"
      empty-text="暂无关联，请先以图搜货"
      :row-class-name="rowClassName"
    >
      <el-table-column label="序号" width="52" align="center">
        <template #default="{ row }">{{ row.matchRank ?? '—' }}</template>
      </el-table-column>
      <el-table-column label="图片" width="64" align="center">
        <template #default="{ row }">
          <el-image
            v-if="row.imageUrl"
            :src="row.imageUrl"
            class="match-thumb"
            fit="cover"
            referrerpolicy="no-referrer"
            :preview-src-list="[row.imageUrl]"
            preview-teleported
          >
            <template #error>
              <span class="match-thumb-empty" />
            </template>
          </el-image>
          <span v-else class="match-thumb-empty" />
        </template>
      </el-table-column>
      <el-table-column prop="offerId" label="SKU" min-width="140" show-overflow-tooltip />
      <el-table-column label="打开" width="72" align="center">
        <template #default="{ row }">
          <a
            v-if="row.productUrl"
            :href="row.productUrl"
            target="_blank"
            rel="noopener"
            class="link"
          >打开</a>
          <span v-else class="muted">—</span>
        </template>
      </el-table-column>
      <el-table-column label="详情" min-width="100" align="center">
        <template #default="{ row }">
          <el-button
            v-if="row.linkedProductId || row.productUrl"
            link
            type="primary"
            :title="row.title || '查看详情'"
            @click="openDetail(row)"
          >详情</el-button>
          <span v-else class="muted">—</span>
        </template>
      </el-table-column>
    </el-table>
  </div>
</template>

<script setup>
import { ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import http from '../api/http'

const props = defineProps({
  asin: { type: String, default: '' },
  selectedMatchId: { type: [Number, String], default: null }
})

const router = useRouter()
const matches = ref([])
const loading = ref(false)

function isSelected(row) {
  if (props.selectedMatchId == null || row?.id == null) return false
  return String(row.id) === String(props.selectedMatchId)
}

function rowClassName({ row }) {
  return isSelected(row) ? 'match-row-selected' : ''
}

function openDetail(row) {
  if (row?.linkedProductId) {
    router.push(`/products-1688?highlight=${row.linkedProductId}`)
    return
  }
  if (row?.productUrl) {
    window.open(row.productUrl, '_blank', 'noopener')
  }
}

async function reload() {
  const asin = (props.asin || '').trim()
  if (!asin) {
    matches.value = []
    return
  }
  loading.value = true
  try {
    const data = await http.get('/image-search-matches', { params: { asin } })
    matches.value = Array.isArray(data) ? data : []
  } catch {
    matches.value = []
  } finally {
    loading.value = false
  }
}

watch(
  () => props.asin,
  () => {
    reload()
  },
  { immediate: true }
)

defineExpose({ reload })
</script>

<style scoped>
.match-block {
  margin: 8px 0 4px;
  width: 100%;
  min-width: 0;
}
.match-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 13px;
  font-weight: 600;
  margin-bottom: 6px;
  color: #334155;
}
.match-table {
  width: 100%;
}
.match-block :deep(.el-table) {
  font-size: 12px;
  width: 100%;
}
.match-block :deep(.el-table .el-table__cell) {
  padding: 6px 8px;
}
.match-block :deep(.el-table th.el-table__cell) {
  background: #f8fafc;
  color: #64748b;
  font-weight: 500;
}
.match-thumb {
  width: 44px;
  height: 44px;
  border-radius: 4px;
  display: block;
  border: 1px solid #e2e8f0;
}
.match-thumb-empty {
  display: inline-block;
  width: 44px;
  height: 44px;
  border-radius: 4px;
  background: #f1f5f9;
  border: 1px solid #e2e8f0;
}
.link {
  color: var(--el-color-primary);
  text-decoration: none;
  font-size: 12px;
}
.link:hover {
  text-decoration: underline;
}
.muted {
  color: #94a3b8;
}
:deep(.match-row-selected) {
  background: #ecfdf5 !important;
}
:deep(.match-row-selected td) {
  background: #ecfdf5 !important;
}
</style>
