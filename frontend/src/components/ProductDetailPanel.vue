<template>
  <div class="detail-panel" v-loading="loading">
    <div v-if="!embedded" class="page-title-row">
      <h2 class="page-title">商品详情 {{ form.productCode || ('#' + form.id) }}</h2>
    </div>

    <div class="detail-layout">
      <div class="preview">
        <div class="preview-label">主图（图片链接1）</div>
        <el-image
          class="main-preview"
          :src="mainPreview"
          fit="contain"
          referrerpolicy="no-referrer"
          :preview-src-list="filledUrls"
          preview-teleported
        >
          <template #error>
            <div class="main-empty">暂无主图</div>
          </template>
        </el-image>
        <div class="thumbs">
          <el-image
            v-for="(url, idx) in filledUrls"
            :key="idx"
            :src="url"
            class="mini"
            fit="cover"
            referrerpolicy="no-referrer"
            :class="{ active: idx === 0 }"
            :preview-src-list="filledUrls"
            :initial-index="idx"
            preview-teleported
          />
        </div>
        <div v-if="filledUrls.length" class="img-count">共 {{ filledUrls.length }} 张</div>
      </div>

      <el-form :model="form" label-width="88px" class="form" label-position="right">
        <div v-if="offerMetaLines.length" class="offer-meta">
          <el-tag
            v-for="(line, i) in offerMetaLines"
            :key="i"
            size="small"
            effect="plain"
            class="meta-tag"
          >{{ line }}</el-tag>
        </div>

        <el-row :gutter="12">
          <el-col :xs="12" :sm="12" :md="6">
            <el-form-item label="编号">
              <el-input v-model="form.productCode" disabled />
            </el-form-item>
          </el-col>
          <el-col :xs="12" :sm="12" :md="6">
            <el-form-item label="平台">
              <el-input v-model="form.platform" disabled />
            </el-form-item>
          </el-col>
          <el-col :xs="12" :sm="12" :md="6">
            <el-form-item label="平台商品ID">
              <el-input v-model="form.platformProductId" />
            </el-form-item>
          </el-col>
          <el-col :xs="12" :sm="12" :md="6">
            <el-form-item label="SKU">
              <el-input v-model="form.sku" />
            </el-form-item>
          </el-col>

          <el-col :xs="12" :sm="12" :md="6">
            <el-form-item label="类目ID">
              <el-input-number v-model="form.categoryId" controls-position="right" class="w-full" />
            </el-form-item>
          </el-col>
          <el-col :xs="12" :sm="12" :md="6">
            <el-form-item label="价格">
              <el-input-number v-model="form.price" :step="0.01" controls-position="right" class="w-full" />
            </el-form-item>
          </el-col>
          <el-col :xs="12" :sm="12" :md="6">
            <el-form-item label="币种">
              <el-input v-model="form.currency" />
            </el-form-item>
          </el-col>
          <el-col :xs="12" :sm="12" :md="6">
            <el-form-item label="状态">
              <el-select v-model="form.status" class="w-full">
                <el-option v-for="s in statuses" :key="s" :label="s" :value="s" />
              </el-select>
            </el-form-item>
          </el-col>

          <el-col :xs="12" :sm="12" :md="6">
            <el-form-item label="尺寸">
              <el-input v-model="form.size" />
            </el-form-item>
          </el-col>
          <el-col :xs="12" :sm="12" :md="6">
            <el-form-item label="颜色">
              <el-input v-model="form.color" />
            </el-form-item>
          </el-col>
          <el-col :xs="12" :sm="12" :md="6">
            <el-form-item label="重量">
              <el-input-number v-model="form.weight" :step="0.01" controls-position="right" class="w-full" />
            </el-form-item>
          </el-col>
          <el-col :xs="12" :sm="12" :md="6">
            <el-form-item label="重量单位">
              <el-input v-model="form.weightUnit" />
            </el-form-item>
          </el-col>

          <el-col :span="24">
            <el-form-item label="标题">
              <el-input v-model="form.title" />
            </el-form-item>
          </el-col>
          <el-col :span="24">
            <el-form-item label="文案">
              <el-input v-model="form.copywriting" type="textarea" :rows="3" />
            </el-form-item>
          </el-col>
          <el-col :span="24">
            <el-form-item label="产品链接">
              <div class="link-row">
                <el-input v-model="form.productUrl" />
                <a
                  v-if="form.productUrl"
                  :href="form.productUrl"
                  target="_blank"
                  rel="noopener"
                  class="open-link"
                >打开</a>
              </div>
            </el-form-item>
          </el-col>
          <el-col :span="24">
            <el-form-item label="采购链接">
              <div class="link-row">
                <el-input v-model="form.purchaseUrl" />
                <a
                  v-if="form.purchaseUrl"
                  :href="form.purchaseUrl"
                  target="_blank"
                  rel="noopener"
                  class="open-link"
                >打开</a>
              </div>
            </el-form-item>
          </el-col>
          <el-col v-if="shopWinportUrl" :span="24">
            <el-form-item label="店铺链接">
              <div class="link-row">
                <el-input :model-value="shopWinportUrl" readonly />
                <a
                  :href="shopWinportUrl"
                  target="_blank"
                  rel="noopener"
                  class="open-link"
                >打开</a>
              </div>
            </el-form-item>
          </el-col>
          <el-col :span="24">
            <el-form-item label="标签">
              <el-input v-model="form.tagsText" />
            </el-form-item>
          </el-col>
        </el-row>

        <ImageSearchMatchesPanel
          v-if="form.platform === 'AMAZON'"
          :asin="form.platformProductId || ''"
        />

        <div v-if="detailSkus.length" class="sku-block">
          <div class="sku-title">变体价格（{{ detailSkus.length }}）</div>
          <el-table :data="detailSkus" size="small" border max-height="240" class="sku-table">
            <el-table-column label="" width="56" align="center">
              <template #default="{ row }">
                <el-image
                  v-if="row.imageUrl"
                  :src="row.imageUrl"
                  class="sku-thumb"
                  fit="cover"
                  referrerpolicy="no-referrer"
                  :preview-src-list="[row.imageUrl]"
                  preview-teleported
                />
                <span v-else class="sku-thumb-empty" />
              </template>
            </el-table-column>
            <el-table-column prop="name" label="规格" min-width="160" show-overflow-tooltip />
            <el-table-column prop="skuId" label="SKU" width="120" show-overflow-tooltip />
            <el-table-column label="原价" width="90">
              <template #default="{ row }">
                {{ row.price != null ? formatPlatformPrice(row.price, row.currency || form.currency) : '—' }}
              </template>
            </el-table-column>
            <el-table-column label="成交价" width="90">
              <template #default="{ row }">
                {{ row.salePrice != null ? formatPlatformPrice(row.salePrice, row.currency || form.currency) : '—' }}
              </template>
            </el-table-column>
            <el-table-column label="库存" width="80">
              <template #default="{ row }">
                {{ row.canBookCount != null ? row.canBookCount : '—' }}
              </template>
            </el-table-column>
          </el-table>
        </div>

        <div v-if="consignRows.length" class="sku-block">
          <div class="sku-title">代发分析（{{ consignRows.length }}）</div>
          <el-table :data="consignRows" size="small" border max-height="220" class="sku-table">
            <el-table-column prop="name" label="指标" min-width="140" show-overflow-tooltip />
            <el-table-column prop="value" label="数值" min-width="120" show-overflow-tooltip />
          </el-table>
        </div>

        <div v-if="pieceWeights.length" class="sku-block">
          <div class="sku-title">件重尺（{{ pieceWeights.length }}）</div>
          <el-table :data="pieceWeights" size="small" border max-height="200" class="sku-table">
            <el-table-column prop="name" label="规格" min-width="160" show-overflow-tooltip />
            <el-table-column label="重量(g)" width="100">
              <template #default="{ row }">
                {{ row.weightG != null ? row.weightG : '—' }}
              </template>
            </el-table-column>
          </el-table>
        </div>

        <div v-if="productAttributes.length" class="sku-block">
          <div class="sku-title">商品属性（{{ productAttributes.length }}）</div>
          <el-table :data="productAttributes" size="small" border max-height="280" class="sku-table">
            <el-table-column prop="name" label="属性" width="160" show-overflow-tooltip />
            <el-table-column prop="value" label="值" min-width="200" show-overflow-tooltip />
          </el-table>
        </div>

        <el-form-item label="扩展 attrs" class="attrs-item">
          <el-input v-model="form.attrsJson" type="textarea" :rows="3" />
        </el-form-item>

        <el-collapse v-model="imageCollapse" class="image-collapse">
          <el-collapse-item title="图片链接 1–20（第1张=主图）" name="images">
            <el-form-item
              v-for="(_, idx) in imageUrls"
              :key="idx"
              :label="idx === 0 ? '图片链接1·主图' : `图片链接${idx + 1}`"
              label-width="110px"
            >
              <el-input v-model="imageUrls[idx]" placeholder="https://..." clearable />
            </el-form-item>
            <el-form-item label-width="110px">
              <el-button v-if="imageUrls.length < MAX_IMAGES" @click="addImageSlot">添加图片链接</el-button>
            </el-form-item>
          </el-collapse-item>
        </el-collapse>

        <el-form-item class="actions">
          <el-button type="primary" @click="save">保存</el-button>
          <el-button v-if="embedded" @click="emit('close')">关闭</el-button>
          <el-button v-else @click="$router.back()">返回</el-button>
        </el-form-item>
      </el-form>
    </div>
  </div>
</template>

<script setup>
import { computed, reactive, ref, watch } from 'vue'
import http from '../api/http'
import { ElMessage } from 'element-plus'
import { emptyImageSlots, enrichSkusWithImages, MAX_IMAGES, parseImages, toImagesJson } from '../utils/images'
import ImageSearchMatchesPanel from './ImageSearchMatchesPanel.vue'

const props = defineProps({
  productId: { type: [Number, String], required: true },
  /** 弹窗内嵌时不显示页标题，关闭走 emit */
  embedded: { type: Boolean, default: false }
})

const emit = defineEmits(['saved', 'close'])

const loading = ref(false)
const statuses = ['PENDING', 'RAW', 'CLEANING', 'CLEANED', 'TAGGED', 'PUBLISHED']
const form = reactive({})
const imageUrls = ref(emptyImageSlots(20))
const imageCollapse = ref([])

const filledUrls = computed(() => imageUrls.value.map((u) => (u || '').trim()).filter(Boolean))
const mainPreview = computed(() => filledUrls.value[0] || '')

const detailAttrs = computed(() => {
  const raw = form.attrsJson
  if (!raw) return null
  try {
    return typeof raw === 'string' ? JSON.parse(raw) : raw
  } catch {
    return null
  }
})

const detailSkus = computed(() => {
  const attrs = detailAttrs.value
  const list = attrs?.skus
  if (!Array.isArray(list) || !list.length) return []
  return enrichSkusWithImages(list, attrs?.skuProps)
})

const consignRows = computed(() => {
  const rows = detailAttrs.value?.consign?.rows
  return Array.isArray(rows) ? rows : []
})

const pieceWeights = computed(() => {
  const list = detailAttrs.value?.pack?.pieceWeights
  return Array.isArray(list) ? list : []
})

const productAttributes = computed(() => {
  const list = detailAttrs.value?.attributes
  return Array.isArray(list) ? list : []
})

const shopWinportUrl = computed(() => {
  const url = detailAttrs.value?.shop?.winportUrl
  return url && String(url).trim() ? String(url).trim() : ''
})

/** 已售 / 起批 / 老客价 / 店铺指标 / 发货地·送达·运费（无则不占位） */
const offerMetaLines = computed(() => {
  const offer = detailAttrs.value?.offer || {}
  const shop = detailAttrs.value?.shop || {}
  const logistics = detailAttrs.value?.logistics || {}
  const lines = []
  const saleText = offer.saleNumText || (offer.saleCount != null ? `已售${offer.saleCount}件` : '')
  if (saleText) lines.push(String(saleText).startsWith('已售') ? String(saleText) : `已售:${saleText}`)
  const beginText =
    offer.beginAmountText ||
    (offer.beginAmount != null ? `${offer.beginAmount}件起批` : '')
  if (beginText) lines.push(String(beginText))
  if (offer.oldCustomerTag) lines.push(String(offer.oldCustomerTag))
  if (shop.repeatRate) lines.push(`回头率 ${shop.repeatRate}`)
  if (shop.serviceScore) lines.push(`服务分 ${shop.serviceScore}`)
  if (shop.fulfillRate) lines.push(`履约率 ${shop.fulfillRate}`)
  if (shop.goodRate) lines.push(`好评率 ${shop.goodRate}`)
  const from = logistics.shipFrom || logistics.location || ''
  const to = logistics.shipTo || ''
  if (from && to) lines.push(`${from} → ${to}`)
  else if (from) lines.push(`发货:${from}`)
  else if (to) lines.push(`送至:${to}`)
  const delivery = offer.deliveryPromise || logistics.deliveryPromise || logistics.deliveryText || ''
  if (delivery) lines.push(String(delivery))
  const freight =
    logistics.freightText ||
    (logistics.freight != null ? `运费¥${logistics.freight}起` : '')
  if (freight) lines.push(String(freight))
  return lines
})

function formatPlatformPrice(price, currency) {
  if (price == null || price === '') return '—'
  const cur = (currency || '').trim()
  return cur ? `${price} ${cur}` : String(price)
}

function addImageSlot() {
  if (imageUrls.value.length < MAX_IMAGES) imageUrls.value.push('')
}

async function load() {
  if (props.productId == null || props.productId === '') return
  loading.value = true
  try {
    Object.keys(form).forEach((k) => delete form[k])
    const data = await http.get(`/products/${props.productId}`)
    Object.assign(form, data)
    const parsed = parseImages(data.imagesJson)
    const slots = emptyImageSlots(Math.max(20, parsed.length || 20))
    parsed.forEach((url, i) => { slots[i] = url })
    imageUrls.value = slots.slice(0, MAX_IMAGES)
    imageCollapse.value = []
  } finally {
    loading.value = false
  }
}

async function save() {
  const payload = {
    ...form,
    imageUrls: imageUrls.value,
    imagesJson: toImagesJson(imageUrls.value)
  }
  const data = await http.put(`/products/${form.id}`, payload)
  Object.assign(form, data)
  ElMessage.success('已保存')
  emit('saved', data)
}

watch(
  () => props.productId,
  () => { load() },
  { immediate: true }
)

defineExpose({ load, save, form })
</script>

<style scoped>
.page-title-row {
  margin-bottom: 8px;
}
.page-title {
  margin: 0 0 12px;
  font-size: 18px;
  color: var(--rgt-brand, #a12b2b);
}
.detail-layout {
  display: grid;
  grid-template-columns: 280px minmax(0, 1fr);
  gap: 24px;
  align-items: start;
}
.preview {
  position: sticky;
  top: 0;
}
.preview-label {
  font-size: 13px;
  color: var(--rgt-muted, #94a3b8);
  margin-bottom: 8px;
}
.main-preview {
  width: 260px;
  height: 260px;
  border: 1px solid var(--rgt-border, #e2e8f0);
  border-radius: 10px;
  background: #fff;
}
.main-empty {
  width: 260px;
  height: 260px;
  display: grid;
  place-items: center;
  background: #f8ecec;
  color: #a07070;
}
.thumbs {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 10px;
  max-width: 260px;
}
.mini {
  width: 44px;
  height: 44px;
  border-radius: 6px;
  border: 1px solid var(--rgt-border, #e2e8f0);
  cursor: pointer;
}
.mini.active {
  border-color: var(--rgt-brand, #a12b2b);
  box-shadow: 0 0 0 1px var(--rgt-brand, #a12b2b);
}
.img-count {
  margin-top: 6px;
  font-size: 12px;
  color: #94a3b8;
}
.form {
  min-width: 0;
}
.form :deep(.el-input-number) {
  width: 100%;
}
.w-full {
  width: 100%;
}
.offer-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin: 0 0 12px;
}
.meta-tag {
  max-width: 100%;
}
.link-row {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
}
.link-row .el-input {
  flex: 1;
  min-width: 0;
}
.open-link {
  flex-shrink: 0;
  color: var(--el-color-primary);
  text-decoration: none;
  font-size: 13px;
  white-space: nowrap;
}
.open-link:hover {
  text-decoration: underline;
}
.sku-block {
  margin: 4px 0 16px;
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
.attrs-item {
  margin-top: 4px;
}
.image-collapse {
  margin: 8px 0 16px;
  border: none;
}
.image-collapse :deep(.el-collapse-item__header) {
  font-size: 13px;
  font-weight: 600;
  color: #334155;
}
.actions {
  margin-top: 8px;
  margin-bottom: 0;
}
@media (max-width: 900px) {
  .detail-layout {
    grid-template-columns: 1fr;
  }
  .preview {
    position: static;
  }
}
</style>
