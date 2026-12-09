<template>
  <div class="page-card">
    <h2 class="page-title">{{ pageTitle }}</h2>
    <div class="toolbar">
      <el-select
        v-model="query.platform"
        :clearable="!platformLocked"
        :disabled="platformLocked"
        placeholder="平台"
        style="width:140px"
      >
        <el-option v-for="p in platformOptions" :key="p" :label="platformLabel(p)" :value="p" />
      </el-select>
      <el-select v-model="query.status" clearable placeholder="状态" style="width:140px">
        <el-option v-for="s in statuses" :key="s" :label="s" :value="s" />
      </el-select>
      <el-input v-model="query.productCode" placeholder="编号 FC..." clearable style="width:150px" />
      <el-input v-model="query.sku" placeholder="SKU" clearable style="width:140px" />
      <el-input v-model="query.title" placeholder="标题" clearable style="width:200px" />
      <el-button type="primary" @click="load">查询</el-button>
      <el-button @click="openCreate">新建</el-button>
      <el-button v-if="!platformLocked" @click="bulkSample">批量样例导入</el-button>
      <el-button
        v-if="!platformLocked"
        type="warning"
        plain
        :loading="returningToClean"
        @click="returnToClean"
      >退回标准化清洗</el-button>
      <el-button type="danger" plain :disabled="!selectedIds.length" @click="removeSelected">删除所选</el-button>
      <el-button type="danger" :disabled="!items.length" @click="removeAllOnPage">全选删除</el-button>
    </div>

    <el-table
      ref="tableRef"
      :data="items"
      v-loading="loading"
      stripe
      height="560"
      row-key="id"
      @selection-change="onSelectionChange"
    >
      <el-table-column type="selection" width="48" fixed />
      <el-table-column label="主图" width="78" fixed>
        <template #default="{ row }">
          <el-image
            class="thumb"
            :src="mainImage(row.imagesJson)"
            fit="cover"
            referrerpolicy="no-referrer"
            :preview-src-list="parseImages(row.imagesJson)"
            preview-teleported
          >
            <template #error>
              <div class="thumb-empty">无图</div>
            </template>
          </el-image>
        </template>
      </el-table-column>
      <el-table-column prop="productCode" label="编号" width="120" />
      <el-table-column prop="platform" label="平台" width="120" />
      <el-table-column prop="sku" label="SKU" width="140" />
      <el-table-column prop="title" label="标题" min-width="220" show-overflow-tooltip />
      <el-table-column prop="price" label="价格" width="100" />
      <el-table-column prop="currency" label="币种" width="80" />
      <el-table-column prop="color" label="颜色" width="90" />
      <el-table-column prop="size" label="尺寸" width="80" />
      <el-table-column prop="status" label="状态" width="110" />
      <el-table-column label="操作" width="140" fixed="right">
        <template #default="{ row }">
          <el-button link type="primary" @click="openDetail(row)">详情</el-button>
          <el-button link type="danger" @click="remove(row.id)">删除</el-button>
        </template>
      </el-table-column>
    </el-table>

    <div style="margin-top:12px; display:flex; justify-content:flex-end">
      <el-pagination
        background
        layout="total, prev, pager, next"
        :total="total"
        :page-size="query.size"
        :current-page="query.page + 1"
        @current-change="onPage"
      />
    </div>

    <el-dialog v-model="createVisible" title="新建商品" width="720px">
      <el-form :model="form" label-width="110px">
        <el-form-item label="平台">
          <el-select v-model="form.platform" :disabled="platformLocked">
            <el-option v-for="p in platformOptions" :key="p" :label="platformLabel(p)" :value="p" />
          </el-select>
        </el-form-item>
        <el-form-item label="平台商品ID"><el-input v-model="form.platformProductId" /></el-form-item>
        <el-form-item label="SKU"><el-input v-model="form.sku" /></el-form-item>
        <el-form-item label="标题"><el-input v-model="form.title" /></el-form-item>
        <el-form-item label="价格"><el-input-number v-model="form.price" :min="0" :step="0.01" /></el-form-item>
        <el-form-item label="币种"><el-input v-model="form.currency" /></el-form-item>
        <el-form-item label="尺寸"><el-input v-model="form.size" /></el-form-item>
        <el-form-item label="颜色"><el-input v-model="form.color" /></el-form-item>
        <el-form-item label="重量"><el-input-number v-model="form.weight" :min="0" :step="0.01" /></el-form-item>
        <el-form-item label="产品链接"><el-input v-model="form.productUrl" /></el-form-item>
        <el-form-item label="采购链接"><el-input v-model="form.purchaseUrl" /></el-form-item>
        <el-form-item label="文案"><el-input v-model="form.copywriting" type="textarea" :rows="3" /></el-form-item>
        <el-divider content-position="left">图片链接（第1张=主图，最多20）</el-divider>
        <el-form-item
          v-for="(_, idx) in imageUrls"
          :key="idx"
          :label="idx === 0 ? '图片链接1·主图' : `图片链接${idx + 1}`"
        >
          <el-input v-model="imageUrls[idx]" placeholder="https://..." clearable />
        </el-form-item>
        <el-form-item>
          <el-button v-if="imageUrls.length < MAX_IMAGES" @click="addImageSlot">添加图片链接</el-button>
          <el-button v-if="imageUrls.length > 1" @click="imageUrls.pop()">减少一格</el-button>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="createVisible=false">取消</el-button>
        <el-button type="primary" @click="create">保存</el-button>
      </template>
    </el-dialog>

    <el-dialog
      v-model="detailVisible"
      :title="detailTitle"
      width="92vw"
      top="4vh"
      destroy-on-close
      class="product-detail-dialog"
      align-center
    >
      <ProductDetailPanel
        v-if="detailVisible && detailProductId != null"
        :product-id="detailProductId"
        embedded
        @saved="onDetailSaved"
        @close="detailVisible = false"
      />
    </el-dialog>
  </div>
</template>

<script setup>
import { computed, h, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import http from '../api/http'
import { ElMessage, ElMessageBox } from 'element-plus'
import { emptyImageSlots, mainImage, MAX_IMAGES, parseImages, toImagesJson } from '../utils/images'
import ProductDetailPanel from '../components/ProductDetailPanel.vue'

const GENERAL_PLATFORMS = ['AMAZON', 'TEMU', 'BOL', 'FRUUGO', 'CD']
const statuses = ['PENDING', 'RAW', 'CLEANING', 'CLEANED', 'TAGGED', 'PUBLISHED']

const route = useRoute()
const router = useRouter()
const platformScope = computed(() => route.meta.platformScope || null)
const platformLocked = computed(() => !!platformScope.value)
const pageTitle = computed(() => route.meta.title || '产品管理')
const platformOptions = computed(() => {
  if (platformScope.value) return [platformScope.value]
  return GENERAL_PLATFORMS
})

const loading = ref(false)
const returningToClean = ref(false)
const items = ref([])
const total = ref(0)
const selectedIds = ref([])
const tableRef = ref(null)
const createVisible = ref(false)
const detailVisible = ref(false)
const detailProductId = ref(null)
const detailTitle = ref('商品详情')
const imageUrls = ref(emptyImageSlots(5))
const query = reactive({ platform: '', status: '', productCode: '', sku: '', title: '', page: 0, size: 20 })
const form = reactive({
  platform: 'AMAZON', platformProductId: '', sku: '', title: '', price: 0, currency: 'CNY',
  size: '', color: '', weight: 0, weightUnit: 'kg', productUrl: '', purchaseUrl: '', copywriting: '', status: 'CLEANED'
})

function platformLabel(p) {
  if (p === 'ALIBABA_1688') return '1688'
  return p
}

function openDetail(row) {
  detailProductId.value = row.id
  detailTitle.value = `商品详情 ${row.productCode || ('#' + row.id)}`
  detailVisible.value = true
}

function onDetailSaved() {
  load()
}

function applyScopeDefaults() {
  if (platformScope.value) {
    query.platform = platformScope.value
    form.platform = platformScope.value
    form.currency = 'CNY'
  } else {
    query.platform = ''
    form.platform = 'AMAZON'
    form.currency = 'USD'
  }
  query.page = 0
}

function onSelectionChange(rows) {
  selectedIds.value = rows.map((r) => r.id)
}

async function load() {
  loading.value = true
  try {
    const platform = platformLocked.value
      ? (platformScope.value || undefined)
      : (query.platform || undefined)
    const data = await http.get('/products', {
      params: {
        ...query,
        platform,
        // 产品管理与 1688 管理隔离：普通列表排除 ALIBABA_1688
        excludePlatform: platformLocked.value ? undefined : 'ALIBABA_1688',
        status: query.status || undefined,
        productCode: query.productCode || undefined,
        sku: query.sku || undefined,
        title: query.title || undefined
      }
    })
    items.value = data.items
    total.value = data.total
    selectedIds.value = []
  } finally {
    loading.value = false
  }
}

function onPage(p) {
  query.page = p - 1
  load()
}

function openCreate() {
  imageUrls.value = emptyImageSlots(5)
  if (platformScope.value) {
    form.platform = platformScope.value
    form.currency = 'CNY'
  }
  createVisible.value = true
}

function addImageSlot() {
  if (imageUrls.value.length < MAX_IMAGES) {
    imageUrls.value.push('')
  }
}

async function create() {
  const payload = {
    ...form,
    platform: platformLocked.value ? platformScope.value : form.platform,
    imageUrls: imageUrls.value,
    imagesJson: toImagesJson(imageUrls.value)
  }
  await http.post('/products', payload)
  ElMessage.success('已创建')
  createVisible.value = false
  load()
}

async function remove(id) {
  await ElMessageBox.confirm('确认删除该商品？', '提示')
  await http.delete(`/products/${id}`)
  ElMessage.success('已删除')
  load()
}

async function removeSelected() {
  if (!selectedIds.value.length) return
  await ElMessageBox.confirm(`确认删除所选 ${selectedIds.value.length} 条商品？`, '删除所选')
  const data = await http.post('/products/batch-delete', selectedIds.value)
  ElMessage.success(`已删除 ${data.deleted} 条`)
  load()
}

async function removeAllOnPage() {
  if (!items.value.length) return
  await ElMessageBox.confirm(`确认全选并删除本页全部 ${items.value.length} 条商品？`, '全选删除')
  const ids = items.value.map((r) => r.id)
  const data = await http.post('/products/batch-delete', ids)
  ElMessage.success(`已删除 ${data.deleted} 条`)
  load()
}

async function bulkSample() {
  const data = await http.post('/products/bulk-sample', null, { params: { count: 50, platform: 'AMAZON' } })
  ElMessage.success(`导入 ${data.created} 条，当前总量 ${data.totalProducts}`)
  load()
}

async function returnToClean() {
  const selected = selectedIds.value.slice()
  let ids = null
  if (selected.length) {
    try {
      await ElMessageBox.confirm(
        `确认将勾选的 ${selected.length} 条退回标准化清洗？将删除产品档案，仅保留标准化清洗待洗 RAW。`,
        '退回标准化清洗',
        { type: 'warning', confirmButtonText: '退回并删除档案' }
      )
    } catch {
      return
    }
    ids = selected
  } else {
    try {
      await ElMessageBox.confirm(
        `未勾选时将退回产品管理全部商品（约 ${total.value || '全部'} 条，不含 1688）。将删除产品档案，仅保留标准化清洗待洗 RAW，确认继续？`,
        '退回标准化清洗',
        { type: 'warning', confirmButtonText: '全部退回并删除档案' }
      )
    } catch {
      return
    }
  }

  returningToClean.value = true
  try {
    const data = await http.post('/products/return-to-clean', ids ? { ids } : {})
    const returned = data?.returned ?? 0
    const deleted = data?.deleted ?? returned
    const skipped = data?.skipped ?? 0
    const parts = [`已退回 ${returned} 条到标准化清洗，并已删除产品档案 ${deleted} 条`]
    if (skipped > 0) parts.push(`跳过 ${skipped} 条`)
    ElMessage({
      type: returned > 0 ? 'success' : 'info',
      duration: 8000,
      showClose: true,
      message: h('span', null, [
        `${parts.join('，')}。`,
        h(
          'a',
          {
            style: 'margin-left:8px;color:var(--el-color-primary);cursor:pointer;text-decoration:underline',
            onClick: () => router.push('/clean')
          },
          '去标准化清洗'
        )
      ])
    })
    if (returned > 0) {
      selectedIds.value = []
      tableRef.value?.clearSelection?.()
      await load()
    }
  } catch {
    // HTTP 层已提示
  } finally {
    returningToClean.value = false
  }
}

async function transfer1688IfNeeded() {
  if (platformScope.value !== 'ALIBABA_1688') return
  try {
    await http.post('/clean/transfer-1688')
  } catch {
    // silent: list still loads even if transfer fails
  }
}

watch(
  () => route.path,
  async () => {
    applyScopeDefaults()
    await transfer1688IfNeeded()
    load()
  }
)

onMounted(async () => {
  applyScopeDefaults()
  await transfer1688IfNeeded()
  load()
})
</script>

<style scoped>
.thumb {
  width: 48px;
  height: 48px;
  border-radius: 6px;
  border: 1px solid var(--rgt-border);
  overflow: hidden;
}
.thumb-empty {
  width: 48px;
  height: 48px;
  display: grid;
  place-items: center;
  background: #f5eaea;
  color: #a07070;
  font-size: 12px;
}
</style>

<style>
.product-detail-dialog {
  max-width: 1280px;
  width: 92vw !important;
}
.product-detail-dialog .el-dialog__body {
  max-height: calc(92vh - 100px);
  overflow: auto;
  padding-top: 8px;
}
.product-detail-dialog .el-dialog__header {
  margin-right: 0;
}
</style>
