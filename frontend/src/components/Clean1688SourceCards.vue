<template>
  <div v-if="candidates.length" class="source-cards">
    <div class="section-head">已入库 1688 货源（{{ candidates.length }}）</div>
    <div
      v-for="c in candidates"
      :key="c.matchId"
      class="source-card"
      :class="{ selected: isSelected(c) }"
    >
      <div class="card-head">
        <span class="card-title">1688 货源 #{{ c.matchRank ?? '—' }}</span>
        <el-tag v-if="isSelected(c)" size="small" type="success" effect="dark">已选</el-tag>
        <span class="offer-id">Offer {{ c.offerId || '—' }}</span>
        <router-link
          v-if="c.linkedProductId"
          class="link archive"
          :to="`/products-1688?highlight=${c.linkedProductId}`"
        >档案 {{ c.linkedProductCode || c.linkedProductId }}</router-link>
      </div>

      <div class="link-row">
        <span class="link-label">链接</span>
        <span class="link-url" :title="c.productUrl || ''">{{ c.productUrl || '—' }}</span>
        <a
          v-if="c.productUrl"
          :href="c.productUrl"
          target="_blank"
          rel="noopener"
          class="open-link"
        >打开</a>
      </div>

      <div v-if="cardImages(c).length" class="imgs">
        <div class="imgs-label">1688 详情图</div>
        <div class="imgs-row">
          <el-image
            v-for="(url, idx) in cardImages(c).slice(0, 8)"
            :key="idx"
            :src="url"
            fit="cover"
            class="img-thumb"
            referrerpolicy="no-referrer"
            :preview-src-list="cardImages(c)"
            :initial-index="idx"
            preview-teleported
          />
        </div>
        <div class="img-count">共 {{ cardImages(c).length }} 张</div>
      </div>

      <div v-if="c.skus && c.skus.length" class="sku-block">
        <div class="sku-title">变体价格（{{ c.skus.length }}）</div>
        <el-table :data="c.skus" size="small" border max-height="160" class="sku-table">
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
          <el-table-column prop="skuId" label="SKU" width="130" show-overflow-tooltip />
          <el-table-column label="原价" width="100">
            <template #default="{ row }">
              {{ row.price != null ? formatPrice(row.price, c.currency) : '—' }}
            </template>
          </el-table-column>
          <el-table-column label="成交价" width="100">
            <template #default="{ row }">
              {{ row.salePrice != null ? formatPrice(row.salePrice, c.currency) : '—' }}
            </template>
          </el-table-column>
          <el-table-column label="库存" width="90">
            <template #default="{ row }">
              {{ row.canBookCount != null ? row.canBookCount : '—' }}
            </template>
          </el-table-column>
        </el-table>
      </div>
      <p v-else class="muted">暂无变体 SKU</p>
    </div>
  </div>
  <p v-else-if="!loading" class="empty-hint">暂无已入库 1688，请先「以图搜货」并完成抓取入库</p>
</template>

<script setup>
const props = defineProps({
  candidates: { type: Array, default: () => [] },
  selectedMatchId: { type: [Number, String], default: null },
  loading: { type: Boolean, default: false }
})

function isSelected(c) {
  if (props.selectedMatchId == null || c?.matchId == null) return false
  return String(c.matchId) === String(props.selectedMatchId)
}

function formatPrice(price, currency) {
  if (price == null) return '—'
  const cur = (currency || 'CNY').trim()
  return cur ? `${price} ${cur}` : String(price)
}

function cardImages(c) {
  const list = Array.isArray(c?.imageUrls) ? c.imageUrls.filter(Boolean) : []
  if (list.length) return list
  return c?.imageUrl ? [c.imageUrl] : []
}
</script>

<style scoped>
.source-cards {
  margin: 4px 0 6px;
}
.section-head {
  font-size: 13px;
  font-weight: 600;
  color: #334155;
  margin-bottom: 6px;
}
.source-card {
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  padding: 8px 10px;
  margin-bottom: 8px;
  background: #fff;
}
.source-card.selected {
  border-color: #86efac;
  background: #f0fdf4;
}
.card-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
}
.card-title {
  font-size: 13px;
  font-weight: 600;
  color: #1e293b;
}
.offer-id {
  font-size: 12px;
  color: #64748b;
}
.link {
  color: var(--el-color-primary);
  text-decoration: none;
  font-size: 12px;
}
.link:hover {
  text-decoration: underline;
}
.link-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 10px;
  font-size: 13px;
}
.link-label {
  color: #64748b;
  flex-shrink: 0;
}
.link-url {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: #334155;
}
.open-link {
  flex-shrink: 0;
  color: var(--el-color-primary);
  text-decoration: none;
  font-weight: 500;
  font-size: 12px;
}
.open-link:hover {
  text-decoration: underline;
}
.imgs {
  margin-bottom: 10px;
}
.imgs-label {
  font-size: 12px;
  color: #64748b;
  margin-bottom: 6px;
}
.imgs-row {
  display: flex;
  flex-wrap: nowrap;
  gap: 6px;
  overflow-x: auto;
  padding-bottom: 2px;
}
.img-thumb {
  width: 48px;
  height: 48px;
  border-radius: 4px;
  border: 1px solid #e2e8f0;
  flex-shrink: 0;
}
.img-count {
  margin-top: 4px;
  font-size: 12px;
  color: #94a3b8;
}
.sku-block {
  margin-top: 4px;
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
.muted {
  color: #94a3b8;
  font-size: 12px;
  margin: 0;
}
.empty-hint {
  margin: 10px 0;
  font-size: 12px;
  color: #64748b;
}
</style>
