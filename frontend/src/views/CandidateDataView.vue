<template>
  <div class="page-card">
    <h2 class="page-title">候选数据</h2>

    <div class="toolbar">
      <el-select v-model="filters.platform" clearable placeholder="平台" style="width: 150px" @change="reload">
        <el-option v-for="p in platforms" :key="p" :label="p" :value="p" />
      </el-select>
      <el-select v-model="filters.grade" clearable placeholder="选品评级" style="width: 140px" @change="reload">
        <el-option
          v-for="g in gradeOptions"
          :key="g.value"
          :label="g.label"
          :value="g.value"
        />
      </el-select>
      <el-select v-model="filters.onlyGrouped" clearable placeholder="同款组" style="width: 130px" @change="onOnlyGroupedChange">
        <el-option label="仅同款组" :value="true" />
      </el-select>
      <el-input
        v-model="filters.visualGroup"
        clearable
        placeholder="组号 G01"
        style="width: 110px"
        @keyup.enter="onSearchEnter"
        @clear="reload"
      />
      <el-input v-model="filters.keyword" clearable placeholder="完整搜索关键词" style="width: 200px"
        @keyup.enter="onSearchEnter" @clear="reload" />
      <el-input
        v-model="filters.q"
        clearable
        placeholder="搜索 ID / 标题 / ASIN / 类目"
        style="width: 260px"
        @keyup.enter="onSearchEnter"
        @clear="reload"
      />
      <el-button type="primary" :loading="loading" @click="reload">查询</el-button>
      <el-button @click="resetSearch">重置</el-button>
      <el-button type="success" @click="openCreate">新增</el-button>
      <el-button type="success" plain :loading="syncingToClean" @click="syncToClean">同步到标准化清洗</el-button>
      <el-button type="warning" plain :loading="visualAnalyzing" @click="analyzeVisualGroups">分析同款</el-button>
      <el-button plain :loading="visualClearing" @click="clearVisualGroups">清除同款标记</el-button>
      <el-button type="danger" plain :disabled="!selectedRows.length" :loading="deletingSelected" @click="removeSelected">选择删除</el-button>
      <el-button type="danger" plain :loading="deletingPlatform" @click="deleteByPlatform">按平台删除</el-button>
      <el-button type="danger" :loading="deletingAll" @click="deleteAll">全删除</el-button>
      <el-select v-model="matrixLayout" :disabled="autoRunActive || autoRunBusy || !!upgradeQueue" style="width: 150px" placeholder="矩阵布局">
        <el-option
          v-for="opt in matrixLayoutOptions"
          :key="opt.value"
          :label="opt.label"
          :value="opt.value"
        />
      </el-select>
      <el-input v-model="autoKeywords" :disabled="autoRunActive || autoRunBusy" placeholder="选品关键词（逗号或换行分隔）" type="textarea" :rows="2" style="width: 260px" />
      <el-button v-if="autoRunActive" type="primary" @click="autoRunVisible = true">查看自动选品</el-button>
      <el-button v-else-if="upgradeQueue" type="primary" @click="upgradeVisible = true">接续未完成任务</el-button>
      <el-button v-else type="primary" :disabled="loading || searchError" :loading="autoRunBusy" @click="startAutoRun()">开始自动选品</el-button>
      <span class="toolbar-hint">{{ selectedRows.length ? `已勾选 ${selectedRows.length} 条` : '按当前查询范围取有主图的候选，未选评级时取待评级' }}</span>
    </div>

    <div v-if="autoRun" class="autorun-summary" role="status">
      <el-tag :type="autoRun.status === 'paused' ? 'warning' : autoRun.status === 'completed' ? 'success' : 'info'">{{ autoRunLabel }}</el-tag>
      <span>已处理 {{ autoRun.cursor }} / {{ autoRun.total }} 条</span>
      <span v-if="autoRunActive && autoRunPhaseLabel">{{ autoRunPhaseLabel }}</span>
      <span v-if="autoRun.error" class="autorun-error">{{ autoRun.error }}</span>
      <el-button link type="primary" @click="autoRunVisible = true">详情</el-button>
    </div>

    <div class="pager pager-top">
      <el-pagination
        background
        layout="total, prev, pager, next, jumper, sizes"
        :total="total"
        :current-page="page"
        :page-size="size"
        :page-sizes="[10, 20, 50]"
        @update:current-page="changePage"
        @update:page-size="changePageSize"
      />
    </div>

    <el-table
      ref="tableRef"
      :data="items"
      v-loading="loading"
      stripe
      :empty-text="searchError ? '查询失败，请重新查询' : '没有符合条件的候选数据'"
      @selection-change="onSelectionChange"
    >
      <el-table-column type="selection" width="48" />
      <el-table-column prop="platform" label="平台" width="110" />
      <el-table-column label="ID" width="130" show-overflow-tooltip>
        <template #default="{ row }">
          {{ formatCandidateId(row.id) }}
        </template>
      </el-table-column>
      <el-table-column label="主图" width="80">
        <template #default="{ row }">
          <el-image
            v-if="row.mainImageUrl"
            :src="row.mainImageUrl"
            fit="cover"
            class="thumb"
            @mouseenter="onThumbEnter(row)"
            @mouseleave="onThumbLeave"
            @click.stop="onThumbClick(row)"
          />
          <span v-else class="muted">—</span>
        </template>
      </el-table-column>
      <el-table-column label="搜索关键词" min-width="160">
        <template #default="{ row }">
          <el-button v-for="word in row.searchKeywords" :key="word" link type="primary"
            @click="filterByKeyword(word)">{{ word }}</el-button>
          <span v-if="!row.searchKeywords?.length" class="muted">—</span>
        </template>
      </el-table-column>
      <el-table-column prop="category" label="类目" width="120" show-overflow-tooltip />
      <el-table-column label="图片说明" width="190">
        <template #default="{ row }">
          <div>{{ row.imageNote || '商品图片' }}</div>
          <a v-if="row.imageSourceUrl" :href="row.imageSourceUrl" target="_blank" rel="noopener noreferrer" class="link">图片来源</a>
        </template>
      </el-table-column>
      <el-table-column label="链接" min-width="160">
        <template #default="{ row }">
          <a
            v-if="row.linkUrl"
            :href="row.linkUrl"
            target="_blank"
            rel="noopener noreferrer"
            class="link"
          >打开链接</a>
          <span v-else class="muted">—</span>
        </template>
      </el-table-column>
      <el-table-column prop="referenceAsin" label="参考ASIN" width="130" show-overflow-tooltip />
      <el-table-column prop="site" label="站点" width="90" show-overflow-tooltip />
      <el-table-column label="采集摘要" min-width="210" show-overflow-tooltip>
        <template #default="{ row }">
          <span v-if="row.platform === 'AMAZON'">{{ amazonSummary(row) }}</span>
          <span v-else class="muted">—</span>
        </template>
      </el-table-column>
      <el-table-column prop="productDirection" label="产品方向" width="120" show-overflow-tooltip />
      <el-table-column label="同款组" width="100" fixed="right">
        <template #default="{ row }">
          <el-tag
            v-if="row.visualGroup"
            type="warning"
            size="small"
            effect="plain"
            class="visual-group-tag"
            @click.stop="filterByVisualGroup(row.visualGroup)"
          >{{ row.visualGroup }}</el-tag>
          <span v-else class="muted">—</span>
        </template>
      </el-table-column>
      <el-table-column prop="title" label="标题" min-width="180" show-overflow-tooltip />
      <el-table-column label="选品评级" width="120" fixed="right">
        <template #default="{ row }">
          <el-tag :type="gradeTagType(row.selectionGrade)" size="small" effect="dark">
            {{ gradeLabel(row.selectionGrade) }}
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column label="操作" width="236" fixed="right">
        <template #default="{ row }">
          <div class="ops">
            <el-button v-if="row.platform === 'AMAZON'" size="small" plain @click="openScrapeData(row)">采集参数</el-button>
            <el-button size="small" type="primary" plain @click="openEdit(row)">编辑</el-button>
            <el-button size="small" type="danger" plain @click="remove(row)">删除</el-button>
          </div>
        </template>
      </el-table-column>
    </el-table>

    <div class="pager">
      <el-pagination
        background
        layout="total, prev, pager, next, jumper, sizes"
        :total="total"
        :current-page="page"
        :page-size="size"
        :page-sizes="[10, 20, 50]"
        @update:current-page="changePage"
        @update:page-size="changePageSize"
      />
    </div>

    <el-dialog
      v-model="dialogVisible"
      :title="editingId ? '编辑候选数据' : '新增候选数据'"
      width="600px"
      destroy-on-close
    >
      <el-form label-width="90px">
        <el-form-item label="平台" required>
          <el-select v-model="form.platform" style="width: 100%">
            <el-option v-for="p in platforms" :key="p" :label="p" :value="p" />
          </el-select>
        </el-form-item>
        <el-form-item label="主图">
          <el-input v-model="form.mainImageUrl" placeholder="主图 URL" />
        </el-form-item>
        <el-form-item label="类目">
          <el-input v-model="form.category" placeholder="类目" />
        </el-form-item>
        <el-form-item label="链接">
          <el-input v-model="form.linkUrl" placeholder="商品链接" />
        </el-form-item>
        <el-form-item label="参考ASIN">
          <el-input v-model="form.referenceAsin" placeholder="参考 ASIN" />
        </el-form-item>
        <el-form-item label="站点">
          <el-input v-model="form.site" placeholder="如 US / DE / UK" />
        </el-form-item>
        <el-form-item label="产品方向">
          <el-input v-model="form.productDirection" placeholder="产品方向" />
        </el-form-item>
        <el-form-item label="标题" required>
          <el-input v-model="form.title" placeholder="商品标题" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="dialogVisible = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="save">保存</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="scrapeDataVisible" title="Amazon 采集参数" width="min(780px, calc(100vw - 32px))" destroy-on-close>
      <template v-if="scrapeSnapshot">
        <p class="scrape-meta">
          {{ scrapeSnapshot.asin || scrapeRow?.referenceAsin }} · {{ scrapeSnapshot.site || scrapeRow?.site || '站点未知' }}
          <span v-if="scrapeSnapshot.source"> · 来源 {{ scrapeSnapshot.source }}</span>
          <span v-if="scrapeSnapshot.capturedAt"> · {{ formatScrapeTime(scrapeSnapshot.capturedAt) }}</span>
        </p>
        <div class="scrape-section">
          <h3>商品与需求</h3>
          <div class="scrape-grid">
            <div><span>售价</span><strong>{{ formatScrapeMetric(scrapeSnapshot.price, scrapeAttrs.ssRawValues?.ssPrice, value => formatScrapeMoney(value, scrapeSnapshot.currency)) }}</strong></div>
            <div><span>Prime 价格</span><strong>{{ formatScrapeMetric(scrapeAttrs.primePrice, scrapeAttrs.ssRawValues?.primePrice, value => formatScrapeMoney(value, scrapeAttrs.ssCurrency || scrapeSnapshot.currency)) }}</strong></div>
            <div><span>品牌</span><strong>{{ scrapeAttrs.brand || '—' }}</strong></div>
            <div><span>评分 / 评论</span><strong>{{ scrapeAttrs.ssRating != null || scrapeAttrs.rating != null ? formatRatingReviews(scrapeAttrs.ssRating ?? scrapeAttrs.rating, scrapeAttrs.ssReviewCount ?? scrapeAttrs.reviewCount) : scrapeAttrs.ssRawValues?.ssRating || '—' }}</strong></div>
            <div><span>父体近30天销量</span><strong>{{ formatScrapeMetric(scrapeAttrs.sales30dParent, scrapeAttrs.ssRawValues?.sales30dParent) }}</strong></div>
            <div><span>子体近30天销量</span><strong>{{ scrapeAttrs.sales30dChildText || formatScrapeMetric(scrapeAttrs.sales30dChild, scrapeAttrs.ssRawValues?.sales30dChild) }}</strong></div>
            <div><span>预估销售额</span><strong>{{ formatScrapeMetric(scrapeAttrs.salesRevenue, scrapeAttrs.ssRawValues?.salesRevenue, value => formatScrapeMoney(value, scrapeAttrs.ssCurrency || scrapeSnapshot.currency)) }}</strong></div>
            <div><span>BSR</span><strong>{{ formatScrapeBsr(scrapeAttrs.bsrList) }}</strong></div>
            <div><span>变体数</span><strong>{{ formatScrapeMetric(scrapeAttrs.variantCount, scrapeAttrs.ssRawValues?.variantCount) }}</strong></div>
            <div><span>颜色 / 尺寸</span><strong>{{ [scrapeSnapshot.color, scrapeSnapshot.size].filter(Boolean).join(' / ') || '—' }}</strong></div>
            <div><span>重量</span><strong>{{ scrapeSnapshot.weight != null ? `${scrapeSnapshot.weight} ${scrapeSnapshot.weightUnit || ''}` : '—' }}</strong></div>
            <div><span>图片数</span><strong>{{ Array.isArray(scrapeSnapshot.imageUrls) ? scrapeSnapshot.imageUrls.length : 0 }}</strong></div>
            <div class="scrape-grid-wide"><span>类目路径</span><strong>{{ Array.isArray(scrapeSnapshot.categoryPath) ? scrapeSnapshot.categoryPath.join(' › ') : '—' }}</strong></div>
            <div v-if="scrapeRow?.searchKeywords?.length" class="scrape-grid-wide"><span>搜索关键词</span><strong>{{ scrapeRow.searchKeywords.join(' · ') }}</strong></div>
          </div>
        </div>
        <div class="scrape-section">
          <h3>竞争与成本</h3>
          <div class="scrape-grid">
            <div><span>卖家 / 国家</span><strong>{{ scrapeAttrs.sellerName || '—' }}{{ scrapeAttrs.sellerCountry ? ` / ${String(scrapeAttrs.sellerCountry).toUpperCase()}` : '' }}</strong></div>
            <div><span>配送 / 卖家数</span><strong>{{ scrapeAttrs.fulfillment || '—' }}{{ scrapeAttrs.sellerCount != null ? ` / ${scrapeAttrs.sellerCount}` : '' }}</strong></div>
            <div><span>FBA 费用</span><strong>{{ formatScrapeMetric(scrapeAttrs.fbaFee, scrapeAttrs.ssRawValues?.fbaFee, value => formatScrapeMoney(value, scrapeAttrs.ssCurrency || scrapeSnapshot.currency)) }}</strong></div>
            <div><span>上架时间</span><strong>{{ formatScrapeMetric(scrapeAttrs.launchDate, scrapeAttrs.ssRawValues?.launchDate) }}{{ scrapeAttrs.launchDays != null ? `（${scrapeAttrs.launchDays}天）` : '' }}{{ scrapeAttrs.launchLabel ? ` · ${scrapeAttrs.launchLabel}` : '' }}</strong></div>
            <div><span>自然搜索词</span><strong>{{ formatScrapeMetric(scrapeAttrs.organicKeywordCount, scrapeAttrs.ssRawValues?.organicKeyword, value => formatCountPercent(value, scrapeAttrs.organicKeywordPct)) }}</strong></div>
            <div><span>广告流量词</span><strong>{{ formatScrapeMetric(scrapeAttrs.adKeywordCount, scrapeAttrs.ssRawValues?.adKeyword, value => formatCountPercent(value, scrapeAttrs.adKeywordPct)) }}</strong></div>
          </div>
        </div>
        <div class="scrape-section">
          <h3>采集与筛选状态</h3>
          <div class="scrape-grid">
            <div><span>卖家精灵</span><strong>{{ sellerSpriteStatus(scrapeAttrs) }}</strong></div>
            <div><span>采集模式</span><strong>{{ scrapeAttrs.captureMode || scrapeSnapshot.source || '—' }}</strong></div>
            <div><span>采集字段</span><strong>{{ Array.isArray(scrapeAttrs.ssFields) && scrapeAttrs.ssFields.length ? scrapeAttrs.ssFields.join('、') : '—' }}</strong></div>
            <div><span>自动筛选</span><strong>{{ scrapeAttrs.listingGrade || '—' }}（{{ scrapeAttrs.listingScore ?? '—' }}分）</strong></div>
            <div class="scrape-grid-wide"><span>筛选原因</span><strong>{{ Array.isArray(scrapeAttrs.listingReasons) ? scrapeAttrs.listingReasons.join('；') : '—' }}</strong></div>
          </div>
        </div>
        <el-collapse>
          <el-collapse-item title="完整采集数据（JSON）" name="source-json">
            <pre class="source-json">{{ JSON.stringify(scrapeSnapshot, null, 2) }}</pre>
          </el-collapse-item>
        </el-collapse>
      </template>
      <el-alert v-else type="info" :closable="false" title="这是旧候选记录，没有保存完整采集参数。重新采集该 ASIN 后会保留商品页与卖家精灵字段。" />
    </el-dialog>

    <el-dialog
      v-model="visualPreviewVisible"
      title="同款主图分组预览"
      width="min(860px, calc(100vw - 32px))"
      destroy-on-close
    >
      <div v-if="visualPreview" class="visual-preview">
        <p class="matrix-status">
          扫描 {{ visualPreview.scanned }} 条 · 成组 {{ visualPreview.groupCount }} 组 /
          {{ visualPreview.groupedItemCount }} 条
          <span v-if="visualPreview.hashFailed"> · 图片失败 {{ visualPreview.hashFailed }}</span>
        </p>
        <div v-if="!visualPreview.groups?.length" class="muted">未发现主图相近的同款组。</div>
        <div v-else class="visual-group-list">
          <div v-for="g in visualPreview.groups" :key="g.code" class="visual-group-card">
            <div class="visual-group-head">
              <el-tag type="warning" effect="dark" size="small">{{ g.code }}</el-tag>
              <strong>{{ g.size }} 条</strong>
              <span class="muted">{{ (g.asins || []).slice(0, 4).join(' · ') }}</span>
            </div>
            <div class="visual-group-body">
              <el-image v-if="g.imageUrl" :src="g.imageUrl" fit="cover" class="visual-group-thumb" />
              <ul>
                <li v-for="(t, i) in (g.titles || []).slice(0, 4)" :key="i">{{ t }}</li>
              </ul>
            </div>
          </div>
        </div>
      </div>
      <template #footer>
        <el-button @click="visualPreviewVisible = false">取消</el-button>
        <el-button
          type="primary"
          :loading="visualApplying"
          :disabled="!visualPreview?.groupCount"
          @click="applyVisualGroups"
        >写入标记</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="upgradeVisible" title="接续未完成的选品任务" width="min(560px, calc(100vw - 32px))" destroy-on-close>
      <div v-if="upgradeQueue" class="autorun-panel">
        <p class="matrix-status">还有 {{ upgradeQueue.ids.length }} 条候选待处理。</p>
        <template v-if="upgradeQueue.batchId">
          <p class="matrix-status">当前批次 {{ upgradeQueue.batchId }}。填入原 ChatGPT 对话链接后，新版会接着读取该组回复。留空可在新版任务详情粘贴本组结果。</p>
          <el-input v-model="upgradeConversation" placeholder="https://chatgpt.com/c/…" aria-label="原 ChatGPT 对话链接" />
        </template>
      </div>
      <template #footer>
        <el-button :disabled="autoRunBusy" @click="clearUpgradeQueue">结束未完成任务</el-button>
        <el-button type="primary" :loading="autoRunBusy" @click="startAutoRun(upgradeQueue)">接入自动选品</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="autoRunVisible" title="自动选品进度" width="min(720px, calc(100vw - 32px))" destroy-on-close>
      <div v-if="autoRun" class="autorun-panel">
        <div class="matrix-meta">
          <strong>{{ autoRunLabel }}</strong>
          <span>已处理 {{ autoRun.cursor }} / {{ autoRun.total }} 条</span>
          <span>已回写 {{ autoRun.updated }} 条</span>
          <span v-if="autoRun.skipped">已跳过 {{ autoRun.skipped }} 条</span>
        </div>
        <el-progress :percentage="autoRunPercent" :status="autoRun.status === 'completed' ? 'success' : undefined" />
        <div v-if="autoRun.keywordGroups?.length" class="autorun-current">
          <strong>关键词分组 · {{ autoRun.keywordGroups.length }} 组</strong>
          <div v-for="group in autoRun.keywordGroups" :key="group.keyword">
            {{ group.keyword }} · {{ group.processed }}/{{ group.total }} 件 · {{ group.matrices }} 张
          </div>
        </div>
        <p v-if="autoRunActive && autoRun.reviewPhase" class="matrix-status">
          {{ autoRun.reviewKeyword }} · {{ { collect: '逐张暂选', compare: '跨图同款复核', commit: '正在回写整组最终评级' }[autoRun.reviewPhase] }}
        </p>
        <p v-else-if="autoRunActive" class="matrix-status">
          <span v-if="autoRun.keyword">当前关键词：{{ autoRun.keyword }} · </span>
          第 {{ autoRunGroup }} / {{ autoRunGroups }} 组<span v-if="autoRun.batchId"> · {{ autoRun.batchId }}</span>
          <template v-if="autoRun.status === 'paused' && autoRun.inFlight">。本组仍可完成回写，下一组等待继续。</template>
          <template v-else-if="autoRun.status !== 'paused'">。可关闭此窗口，浏览器扩展会继续处理。</template>
        </p>
        <el-alert v-if="autoRun.error" :title="autoRun.error" type="warning" :closable="false" show-icon />
        <div v-if="autoRunActive && autoRunPhaseLabel" class="autorun-current" role="status">
          <strong>{{ autoRunPhaseLabel }}</strong>
          <span v-if="autoRun.phaseMessage">{{ autoRun.phaseMessage }}</span>
          <span v-if="autoRun.expectedCount > 0">本组已识别 {{ autoRun.parsedCount || 0 }} / {{ autoRun.expectedCount }} 条</span>
          <span v-if="autoRun.lastActivityAt">最近更新 {{ formatRunTime(autoRun.lastActivityAt) }}</span>
        </div>
        <div v-if="autoRunActive && autoRun.batchId" class="autorun-tools">
          <el-button v-if="autoRun.conversationUrl" size="small" :disabled="autoRunBusy" @click="controlAutoRun('FOCUS')">查看 ChatGPT 对话</el-button>
          <el-button size="small" :loading="autoRunMatrixLoading" @click="loadAutoRunMatrix">查看本组矩阵</el-button>
          <template v-if="autoRunMatrix">
            <el-button v-if="autoRunMatrix.groups[0]?.svgUrl" size="small" @click="downloadMatrixGroup(autoRunMatrix.groups[0], 'svg', autoRunMatrix.batchId, autoRunGroup)">下载 SVG</el-button>
            <el-button v-if="autoRunMatrix.groups[0]?.imageUrl" size="small" @click="downloadMatrixGroup(autoRunMatrix.groups[0], 'png', autoRunMatrix.batchId, autoRunGroup)">下载 PNG</el-button>
          </template>
        </div>
        <img v-if="autoRunMatrixPreview" :src="autoRunMatrixPreview" class="matrix-img" alt="当前自动选品矩阵" />
        <template v-if="autoRun.status === 'paused' && autoRun.batchId">
          <el-input v-model="autoRunJson" type="textarea" :rows="4" placeholder="如需补回写，可粘贴本组完整 JSON" />
          <el-button :disabled="autoRunBusy || !autoRunJson.trim()" @click="applyAutoRunJson">提交本组回写</el-button>
        </template>
        <details v-if="autoRun.phaseHistory?.length">
          <summary>最近操作</summary>
          <ol class="autorun-history">
            <li v-for="(step, index) in autoRun.phaseHistory" :key="index">
              <time>{{ formatRunTime(step.at) }}</time>
              {{ phaseLabel(step.phase) }}<span v-if="step.message"> · {{ step.message }}</span>
            </li>
          </ol>
        </details>
      </div>
      <p v-else class="matrix-status">当前没有自动选品任务。</p>
      <template #footer>
        <div class="matrix-footer-actions">
          <el-button @click="autoRunVisible = false">关闭</el-button>
          <template v-if="autoRunActive">
            <el-button type="danger" plain :disabled="autoRunBusy" @click="stopAutoRun">结束任务</el-button>
            <el-button v-if="autoRun.status === 'paused'" type="primary" :loading="autoRunBusy" @click="controlAutoRun('RESUME', { token: auth.token })">继续自动选品</el-button>
            <el-button v-else type="warning" :loading="autoRunBusy" @click="controlAutoRun('PAUSE')">暂停</el-button>
          </template>
        </div>
      </template>
    </el-dialog>

    <Teleport to="body">
      <div
        v-if="previewVisible && previewUrl"
        class="image-preview-layer"
        :class="{ pinned: !!pinnedRow }"
        @mouseenter="onPreviewEnter"
        @mouseleave="onPreviewLeave"
      >
        <button
          v-if="pinnedRow"
          type="button"
          class="image-preview-close"
          aria-label="关闭预览"
          @click.stop="closePinnedPreview"
        >
          ×
        </button>
        <div class="image-preview-stage">
          <img :src="previewUrl" alt="商品预览" class="image-preview-img" />
          <div v-if="pinnedRow" class="image-preview-meta">
            <span class="image-preview-id">{{ formatCandidateId(pinnedRow.id) }}</span>
            <span
              class="image-preview-grade"
              :class="{
                ok: pinnedRow.selectionGrade === 'QUALIFIED',
                bad: pinnedRow.selectionGrade === 'DISQUALIFIED'
              }"
            >
              {{ gradeLabel(pinnedRow.selectionGrade) }}
            </span>
            <span v-if="canQuickReview(pinnedRow)" class="image-preview-hint">
              Enter 通过 · Backspace 未通过
            </span>
          </div>
        </div>
        <div v-if="pinnedRow && canQuickReview(pinnedRow)" class="image-preview-actions">
          <div class="image-preview-btns">
            <el-button
              type="success"
              :loading="gradingPinned"
              @click.stop="quickReviewPinned('QUALIFIED')"
            >
              审核通过
            </el-button>
            <el-button
              type="danger"
              :loading="gradingPinned"
              @click.stop="quickReviewPinned('DISQUALIFIED')"
            >
              审核未通过
            </el-button>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<script setup>
import { computed, h, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import http from '../api/http'
import { useAuthStore } from '../stores/auth'

const platforms = ['AMAZON', 'FYNDIQ', 'TK', 'TEMU', 'BOL', 'FRUUGO', 'CD', 'ALIBABA_1688']
const route = useRoute()
const router = useRouter()
const routeKeyword = typeof route.query.keyword === 'string' ? route.query.keyword : ''
const routePlatform = platforms.includes(String(route.query.platform || '')) ? String(route.query.platform) : ''
const gradeOptions = [
  { value: 'PENDING', label: '待评级' },
  { value: 'QUALIFIED', label: '审核通过' },
  { value: 'CONDITIONAL', label: '待人工复核' },
  { value: 'DISQUALIFIED', label: '审核未通过' }
]
const matrixLayoutOptions = [
  { value: '3x6', label: '3×6 · 18条/组', rows: 3, cols: 6 },
  { value: '4x6', label: '4×6 · 24条/组', rows: 4, cols: 6 },
  { value: '5x6', label: '5×6 · 30条/组', rows: 5, cols: 6 },
  { value: '6x6', label: '6×6 · 36条/组', rows: 6, cols: 6 },
  { value: '6x7', label: '6×7 · 42条/组', rows: 6, cols: 7 },
  { value: '7x7', label: '7×7 · 49条/组', rows: 7, cols: 7 },
  { value: '7x8', label: '7×8 · 56条/组', rows: 7, cols: 8 },
  { value: '8x8', label: '8×8 · 64条/组', rows: 8, cols: 8 },
  { value: '9x8', label: '9×8 · 72条/组', rows: 9, cols: 8 },
  { value: '9x9', label: '9×9 · 81条/组', rows: 9, cols: 9 },
  { value: '10x10', label: '10×10 · 100条/组', rows: 10, cols: 10 }
]
const SELECTION_QUEUE_KEY = 'rgt_selection_queue_v1'

const loading = ref(false)
const deletingSelected = ref(false)
const deletingPlatform = ref(false)
const deletingAll = ref(false)
const syncingToClean = ref(false)
const visualAnalyzing = ref(false)
const visualApplying = ref(false)
const visualClearing = ref(false)
const visualPreviewVisible = ref(false)
const visualPreview = ref(null)
const gradingPinned = ref(false)
const saving = ref(false)
const items = ref([])
const total = ref(0)
const page = ref(1)
const size = ref(20)
const filters = reactive({ platform: routePlatform, q: '', keyword: routeKeyword, grade: '', onlyGrouped: null, visualGroup: '' })
const appliedFilters = ref({ platform: routePlatform || undefined, keyword: routeKeyword || undefined })
const searchError = ref(false)
let searchRequest = 0
let searchController
const matrixLayout = ref('3x6')
const tableRef = ref(null)
const selectedRows = ref([])
const scrapeDataVisible = ref(false)
const scrapeRow = ref(null)

const auth = useAuthStore()
const autoKeywords = ref('')
const autoRun = ref(null)
const autoRunVisible = ref(false)
const autoRunBusy = ref(false)
const autoRunMatrix = ref(null)
const autoRunMatrixPreview = ref('')
const autoRunMatrixLoading = ref(false)
const autoRunJson = ref('')
const upgradeQueue = ref(null)
const upgradeVisible = ref(false)
const upgradeConversation = ref('')
const autoRunRequests = new Map()
let autoRunMessageId = 0
let autoRunSnapshotVersion = 0
let autoRunStatusTimer

let disposed = false

const hoverRow = ref(null)
const pinnedRow = ref(null)
const previewHovering = ref(false)
let leaveTimer = null
let movingPinned = false

const maxPage = computed(() => Math.max(1, Math.ceil((total.value || 0) / size.value)))
const autoRunActive = computed(() => ['preparing', 'waiting', 'paused'].includes(autoRun.value?.status))
const autoRunLabel = computed(() => ({
  preparing: '正在准备矩阵',
  waiting: '等待 ChatGPT 评审及回写',
  paused: '自动选品已暂停',
  completed: autoRun.value?.updated ? '自动选品已完成' : '处理结束：没有成功回写',
  stopped: '自动选品已手动终止'
})[autoRun.value?.status] || '自动选品')
const autoRunPhaseLabel = computed(() => phaseLabel(autoRun.value?.phase))
const autoRunGroupSize = computed(() => (autoRun.value?.rows || 3) * (autoRun.value?.cols || 6))
const autoRunGroups = computed(() => autoRun.value?.matrixCount ?? Math.ceil((autoRun.value?.total || 0) / autoRunGroupSize.value))
const autoRunGroup = computed(() => autoRun.value?.matrixNumber ?? Math.min(autoRunGroups.value, Math.floor((autoRun.value?.cursor || 0) / autoRunGroupSize.value) + 1))
const autoRunPercent = computed(() => autoRun.value?.total
  ? Math.floor(100 * autoRun.value.cursor / autoRun.value.total)
  : 0)
const selectedMatrixLayout = computed(
  () => matrixLayoutOptions.find((x) => x.value === matrixLayout.value) || matrixLayoutOptions[0]
)
const previewUrl = computed(
  () => pinnedRow.value?.mainImageUrl || hoverRow.value?.mainImageUrl || ''
)
const previewVisible = computed(() => !!(pinnedRow.value || hoverRow.value))
const pinnedIndex = computed(() => {
  if (!pinnedRow.value) return -1
  return items.value.findIndex((row) => row.id === pinnedRow.value.id)
})

const dialogVisible = ref(false)
const editingId = ref(null)
const form = reactive({
  platform: 'AMAZON',
  di: '',
  category: '',
  referenceAsin: '',
  site: '',
  productDirection: '',
  title: '',
  mainImageUrl: '',
  linkUrl: ''
})

const scrapeSnapshot = computed(() => {
  const raw = scrapeRow.value?.sourceDataJson
  if (!raw) return null
  try {
    return typeof raw === 'string' ? JSON.parse(raw) : raw
  } catch (_) {
    return null
  }
})
const scrapeAttrs = computed(() => scrapeSnapshot.value?.attrs || {})

function formatCandidateId(id) {
  if (id == null || id === '') return '—'
  return `RG-${String(id).padStart(7, '0')}`
}

function amazonSummary(row) {
  const snapshot = parseAmazonSnapshot(row)
  if (!snapshot) return '旧记录无完整参数'
  const attrs = snapshot.attrs || {}
  const parts = []
  if (attrs.keyword) parts.push(`词:${attrs.keyword}`)
  if (attrs.sellerSprite) parts.push('SS已采集')
  else if (attrs.ssStatus) parts.push(`SS${sellerSpriteStatus(attrs)}`)
  if (attrs.sales30dParent != null) parts.push(`父体30天 ${formatScrapeNumber(attrs.sales30dParent)}`)
  const rating = attrs.ssRating ?? attrs.rating
  const reviews = attrs.ssReviewCount ?? attrs.reviewCount
  if (rating != null || reviews != null) parts.push(`评分 ${formatRatingReviews(rating, reviews)}`)
  return parts.join(' · ') || '已保存采集参数'
}

function parseAmazonSnapshot(row) {
  if (!row?.sourceDataJson) return null
  try {
    return typeof row.sourceDataJson === 'string' ? JSON.parse(row.sourceDataJson) : row.sourceDataJson
  } catch (_) {
    return null
  }
}

function openScrapeData(row) {
  scrapeRow.value = row
  scrapeDataVisible.value = true
}

function formatScrapeNumber(value) {
  if (value == null || value === '') return '—'
  const number = Number(value)
  return Number.isFinite(number) ? number.toLocaleString('en-US', { maximumFractionDigits: 2 }) : String(value)
}

function formatScrapeMetric(value, rawValue, formatter = formatScrapeNumber) {
  if (value != null && value !== '') return formatter(value)
  const raw = String(rawValue || '').trim()
  return raw || '—'
}

function formatScrapeMoney(value, currency) {
  if (value == null || value === '') return '—'
  const code = String(currency || 'USD').toUpperCase()
  const number = Number(value)
  if (!Number.isFinite(number)) return `${value} ${code}`
  try {
    return new Intl.NumberFormat('zh-CN', { style: 'currency', currency: code, maximumFractionDigits: 2 }).format(number)
  } catch (_) {
    return `${number.toLocaleString('en-US', { maximumFractionDigits: 2 })} ${code}`
  }
}

function formatRatingReviews(rating, reviews) {
  const score = rating == null ? '—' : Number(rating).toFixed(1)
  const count = reviews == null ? '评论数 —' : `${formatScrapeNumber(reviews)} 条评论`
  return `${score} · ${count}`
}

function formatCountPercent(count, percent) {
  if (count == null && percent == null) return '—'
  const total = count == null ? '—' : formatScrapeNumber(count)
  return percent == null ? total : `${total}（${Number(percent).toFixed(2)}%）`
}

function formatScrapeBsr(rows) {
  if (!Array.isArray(rows) || !rows.length) return '—'
  return rows.map(row => `${row?.rank != null ? `#${formatScrapeNumber(row.rank)}` : '#'}${row?.category ? ` ${row.category}` : ''}`).join('；')
}

function sellerSpriteStatus(attrs) {
  if (attrs?.ssComplete) return '完整读取'
  if (attrs?.sellerSprite) return '已读取部分参数'
  return ({
    ok: '已就绪但本商品未解析到字段',
    miss: '已加载但本商品未解析到字段',
    login: '未登录或需开通',
    absent: '未检测到插件',
    timeout: '等待超时',
    skipped: '未启用等待卖家精灵',
    error: '采集异常',
    not_collected: '尚未读取；请检查采集标签页'
  })[attrs?.ssStatus] || '无卖家精灵数据'
}

function formatScrapeTime(value) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString('zh-CN', { hour12: false })
}

function gradeLabel(grade) {
  const g = grade || 'PENDING'
  return gradeOptions.find((x) => x.value === g)?.label || '待评级'
}

function gradeTagType(grade) {
  switch (grade) {
    case 'QUALIFIED':
      return 'success'
    case 'CONDITIONAL':
      return 'warning'
    case 'DISQUALIFIED':
      return 'danger'
    default:
      return 'info'
  }
}

function phaseLabel(phase) {
  return ({
    preparing: '准备矩阵',
    opening: '打开 ChatGPT',
    uploading: '上传矩阵',
    sending: '确认发送',
    submitted: '已发送',
    waiting: '等待回复',
    generating: 'ChatGPT 正在分析',
    partial: '核对回复',
    applying: '回写评级',
    retrying: '等待重试',
    recovering: '恢复对话',
    paused: '已暂停',
    completed: '已完成',
    stopped: '已结束'
  })[phase] || ''
}

function formatRunTime(value) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleTimeString('zh-CN', { hour12: false })
}

function readUpgradeQueue() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(SELECTION_QUEUE_KEY) || 'null')
    if (!Array.isArray(saved?.ids)) return
    const offset = Math.max(0, Math.floor(Number(saved.cursor) || 0))
    const ids = saved.ids.slice(offset).filter(id => Number.isSafeInteger(id) && id > 0)
    if (!ids.length) return
    const layout = matrixLayoutOptions.find(item => item.rows === saved.layout?.rows && item.cols === saved.layout?.cols)
      || matrixLayoutOptions[0]
    upgradeQueue.value = { ids, rows: layout.rows, cols: layout.cols, batchId: saved.batchId || '' }
    matrixLayout.value = layout.value
  } catch {
    // Old session data may be unavailable.
  }
}

function removeUpgradeQueue() {
  try {
    sessionStorage.removeItem(SELECTION_QUEUE_KEY)
  } catch {
    // Browser storage may be disabled.
  }
  upgradeQueue.value = null
  upgradeVisible.value = false
  upgradeConversation.value = ''
}

async function clearUpgradeQueue() {
  try {
    await ElMessageBox.confirm('结束这批未完成的选品？已回写的评级会保留。', '结束任务', {
      confirmButtonText: '结束任务', cancelButtonText: '取消', type: 'warning'
    })
  } catch {
    return
  }
  removeUpgradeQueue()
}

async function fetchAuthBlob(path) {
  return http.get(path.replace(/^\/api\//, '/'), {
    responseType: 'blob',
    silent: true
  })
}

function onSelectionChange(rows) {
  selectedRows.value = rows
}

async function getSelectionIds() {
  const picked = selectedRows.value.slice()
  if (picked.length) {
    const ids = picked.filter(hasMainImage).map(row => row.id)
    if (ids.length < picked.length) {
      ElMessage.warning(`已跳过 ${picked.length - ids.length} 条无主图勾选项`)
    }
    return ids
  }
  const criteria = { ...appliedFilters.value, grade: appliedFilters.value.grade || 'PENDING' }
  return http.get('/candidate-data/selection/ids', { params: criteria, silent: true })
}

function requestAutoRun(action, payload = {}) {
  if (!document.documentElement.dataset.rgtBridge) {
    return Promise.reject(new Error('请启用 RGT 扩展并刷新候选数据页'))
  }
  const requestId = crypto.randomUUID?.() || `auto-${Date.now()}-${++autoRunMessageId}`
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      autoRunRequests.delete(requestId)
      reject(new Error('RGT 扩展未响应。请重新加载扩展并刷新页面后查看任务状态'))
    }, action === 'APPLY' || (action === 'START' && payload.batchId) ? 25000 : 10000)
    autoRunRequests.set(requestId, response => {
      clearTimeout(timer)
      if (response?.ok) resolve(response.run)
      else reject(new Error(response?.error || '自动选品请求失败'))
    })
    window.postMessage({
      source: 'RGT_DMS',
      type: `RGT_AUTORUN_${action}`,
      requestId,
      ...payload
    }, window.location.origin)
  })
}

function clearAutoRunMatrix() {
  if (autoRunMatrixPreview.value) URL.revokeObjectURL(autoRunMatrixPreview.value)
  autoRunMatrixPreview.value = ''
  autoRunMatrix.value = null
  autoRunJson.value = ''
}

function updateAutoRun(snapshot) {
  if (disposed) return
  const previous = autoRun.value
  if (snapshot && previous && snapshot.revision < previous.revision) return
  autoRunSnapshotVersion++
  autoRun.value = snapshot || null
  if (snapshot?.batchId !== previous?.batchId) clearAutoRunMatrix()
  if (snapshot?.updated > (snapshot.runId === previous?.runId ? previous?.updated || 0 : 0)) {
    void load()
  }
}

async function refreshAutoRun() {
  const version = autoRunSnapshotVersion
  try {
    const snapshot = await requestAutoRun('STATUS')
    if (version === autoRunSnapshotVersion) updateAutoRun(snapshot)
  } catch {
    // Manual matrix creation also works without the extension.
  }
}

async function startAutoRun(upgrade = null) {
  if (autoRunBusy.value || autoRunActive.value || disposed ||
      (!upgrade && (upgradeQueue.value || loading.value || searchError.value))) return
  autoRunBusy.value = true
  const { rows, cols } = upgrade || selectedMatrixLayout.value
  try {
    const conversationUrl = upgrade?.batchId ? upgradeConversation.value.trim() : ''
    if (conversationUrl && !/^https:\/\/(?:chatgpt\.com|chat\.openai\.com)\/c\/[a-zA-Z0-9-]+(?:[?#].*)?$/.test(conversationUrl)) {
      ElMessage.error('请输入完整的 ChatGPT 对话链接')
      return
    }
    const keywords = [...new Set(autoKeywords.value.split(/[\n,，;；]+/).map(x => x.trim()).filter(Boolean))]
    if (!keywords.length && appliedFilters.value.keyword) keywords.push(appliedFilters.value.keyword)
    let ids = upgrade?.ids
    if (!ids) {
      if (keywords.length && !selectedRows.value.length) {
        ids = []
        for (const keyword of keywords) {
          const found = await http.get('/candidate-data/selection/ids', {
            params: { ...appliedFilters.value, keyword, grade: appliedFilters.value.grade || 'PENDING' }, silent: true
          })
          ids.push(...found)
        }
        ids = [...new Set(ids)]
      } else ids = await getSelectionIds()
    }
    if (disposed) return
    if (!ids?.length) {
      ElMessage.info('当前范围没有可用于自动选品的候选')
      return
    }
    const groups = upgrade ? undefined : await http.post('/candidate-data/selection/keyword-groups', { ids, keywords }, { silent: true })
    const started = await controlAutoRun('START', {
      ids, groups, rows, cols, keywordReview: !upgrade, token: auth.token, batchId: upgrade?.batchId, conversationUrl
    }, true)
    if (started && upgrade) removeUpgradeQueue()
    if (!disposed && autoRunActive.value) autoRunVisible.value = true
  } catch (error) {
    ElMessage.error(error?.response?.data?.message || error.message)
  } finally {
    autoRunBusy.value = false
  }
}

async function controlAutoRun(action, payload, starting = false) {
  if (disposed || (autoRunBusy.value && !starting)) return
  autoRunBusy.value = true
  const version = autoRunSnapshotVersion
  try {
    const snapshot = await requestAutoRun(action, {
      runId: action === 'START' ? undefined : autoRun.value?.runId,
      ...payload
    })
    if (snapshot || version === autoRunSnapshotVersion) {
      updateAutoRun(snapshot)
    }
    return snapshot
  } catch (error) {
    if (!disposed) ElMessage.error(error.message)
    void refreshAutoRun()
  } finally {
    autoRunBusy.value = false
  }
}

async function stopAutoRun() {
  const runId = autoRun.value?.runId
  try {
    await ElMessageBox.confirm('结束后将停止自动选品，已回写的评级会保留。', '结束自动选品', {
      type: 'warning', confirmButtonText: '结束任务', cancelButtonText: '取消'
    })
  } catch {
    return
  }
  if (autoRunActive.value && autoRun.value.runId === runId) await controlAutoRun('STOP')
}

async function loadAutoRunMatrix() {
  const batchId = autoRun.value?.batchId
  if (!batchId || autoRunMatrixLoading.value) return
  autoRunMatrixLoading.value = true
  try {
    const result = await http.get(`/candidate-data/selection/matrix/${batchId}`, { silent: true })
    const blob = await fetchAuthBlob(result.groups[0].imageUrl)
    if (disposed || autoRun.value?.batchId !== batchId) return
    if (autoRunMatrixPreview.value) URL.revokeObjectURL(autoRunMatrixPreview.value)
    autoRunMatrix.value = result
    autoRunMatrixPreview.value = URL.createObjectURL(blob)
  } catch (error) {
    if (!disposed) ElMessage.error(error?.response?.data?.message || '本组矩阵预览加载失败')
  } finally {
    autoRunMatrixLoading.value = false
  }
}

async function applyAutoRunJson() {
  const batchId = autoRun.value?.batchId
  if (autoRun.value?.status !== 'paused' || !batchId) return
  let parsed
  try {
    parsed = parseSelectionJson(autoRunJson.value)
  } catch {
    ElMessage.error('JSON 解析失败，请粘贴完整的 ChatGPT 回复')
    return
  }
  const entries = parsed.items || parsed.results
  if (parsed.batchId && parsed.batchId !== batchId) {
    ElMessage.error('JSON 批次号和自动选品当前组不一致')
  } else if (!Array.isArray(entries) || !entries.length) {
    ElMessage.error('JSON 中缺少 items')
  } else {
    await controlAutoRun('APPLY', { batchId, items: entries, token: auth.token })
  }
}

async function downloadMatrixGroup(group, format, batchId, groupNo) {
  const fileName = `${batchId}-group-${groupNo}.${format}`
  try {
    const blob = await fetchAuthBlob(format === 'svg' ? group.svgUrl : group.imageUrl)
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = fileName
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 2000)
  } catch (error) {
    if (!disposed) ElMessage.error(error?.response?.data?.message || '下载矩阵失败')
  }
}

function normalizePastedJsonText(raw) {
  let t = String(raw || '').trim()
  t = t
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
    .replace(/&nbsp;/gi, ' ')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&')
    .replace(/[\u201C\u201D\u201E\u201F\u2033\u2036]/g, '"')
    .replace(/[\u2018\u2019\u201A\u201B]/g, "'")
  // Strip markdown fences if user pasted fenced JSON
  t = t.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '')
  return t.trim()
}

function parseSelectionJson(rawInput) {
  for (const text of [rawInput, normalizePastedJsonText(rawInput)]) {
    const start = text.indexOf('{')
    const end = text.lastIndexOf('}')
    if (start < 0 || end <= start) continue
    try {
      return JSON.parse(text.slice(start, end + 1))
    } catch {
      // Try the normalized version next.
    }
  }
  throw new Error('未找到完整的 JSON 对象')
}

function onExtSelectionMessage(event) {
  const data = event.data
  if (event.source !== window || event.origin !== window.location.origin || data?.source !== 'RGT_EXT') return
  if (data.type === 'RGT_AUTORUN_ACK') {
    const reply = autoRunRequests.get(data.requestId)
    autoRunRequests.delete(data.requestId)
    reply?.(data)
    return
  }
  if (data.type === 'RGT_AUTORUN_UPDATED') {
    updateAutoRun(data.run)
    return
  }
  if (data.type === 'RGT_EXT_READY') {
    void refreshAutoRun()
    return
  }
}

function resetForm() {
  form.platform = 'AMAZON'
  form.di = ''
  form.category = ''
  form.referenceAsin = ''
  form.site = ''
  form.productDirection = ''
  form.title = ''
  form.mainImageUrl = ''
  form.imageNote = ''
  form.imageSourceUrl = ''
  form.linkUrl = ''
}

function clearLeaveTimer() {
  if (leaveTimer) {
    clearTimeout(leaveTimer)
    leaveTimer = null
  }
}

function onThumbEnter(row) {
  clearLeaveTimer()
  if (pinnedRow.value) return
  hoverRow.value = row
}

function onThumbLeave() {
  if (pinnedRow.value) return
  clearLeaveTimer()
  leaveTimer = setTimeout(() => {
    if (!previewHovering.value) hoverRow.value = null
  }, 120)
}

function onPreviewEnter() {
  clearLeaveTimer()
  previewHovering.value = true
}

function onPreviewLeave() {
  previewHovering.value = false
  if (pinnedRow.value) return
  clearLeaveTimer()
  leaveTimer = setTimeout(() => {
    hoverRow.value = null
  }, 120)
}

function onThumbClick(row) {
  clearLeaveTimer()
  hoverRow.value = null
  pinnedRow.value = row
}

function closePinnedPreview() {
  pinnedRow.value = null
  hoverRow.value = null
  previewHovering.value = false
}

function hasMainImage(row) {
  return !!(row && String(row.mainImageUrl || '').trim())
}

function imageRows() {
  return items.value.filter(hasMainImage)
}

function isTypingTarget(target) {
  if (!target || !(target instanceof Element)) return false
  const tag = target.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
  if (target.isContentEditable) return true
  return !!target.closest('input, textarea, select, [contenteditable="true"]')
}

async function movePinned(delta) {
  if (!pinnedRow.value || movingPinned || loading.value) return
  const direction = delta < 0 ? -1 : 1
  const list = items.value
  const start = pinnedIndex.value
  if (start >= 0) {
    for (let i = start + direction; i >= 0 && i < list.length; i += direction) {
      if (hasMainImage(list[i])) {
        pinnedRow.value = list[i]
        hoverRow.value = null
        return
      }
    }
  }

  const nextPage = page.value + direction
  if (nextPage < 1 || nextPage > maxPage.value) return

  movingPinned = true
  try {
    page.value = nextPage
    if (!(await load())) return
    const pageImages = imageRows()
    if (!pageImages.length) return
    pinnedRow.value = direction > 0 ? pageImages[0] : pageImages[pageImages.length - 1]
    hoverRow.value = null
  } finally {
    movingPinned = false
  }
}

function canQuickReview(row) {
  if (!row) return false
  const g = row.selectionGrade || 'PENDING'
  return g === 'PENDING' || g === 'QUALIFIED' || g === 'CONDITIONAL' || g === 'DISQUALIFIED'
}

async function quickReviewPinned(grade) {
  const row = pinnedRow.value
  if (!row || !canQuickReview(row) || gradingPinned.value) return
  gradingPinned.value = true
  try {
    const updated = await http.patch(`/candidate-data/${row.id}/grade`, { grade })
    const nextGrade = updated?.selectionGrade || grade
    row.selectionGrade = nextGrade
    if (updated?.selectionNote != null) row.selectionNote = updated.selectionNote
    if (updated?.selectionCheckedAt != null) row.selectionCheckedAt = updated.selectionCheckedAt
    ElMessage.success(grade === 'QUALIFIED' ? '已标为审核通过' : '已标为审核未通过')
    // 当前筛选下该条可能离开列表：先尝试同页下一条，失败再整页刷新后继续
    const beforeId = row.id
    await movePinned(1)
    if (pinnedRow.value?.id === beforeId) {
      await load()
      const still = items.value.find((x) => x.id === beforeId)
      if (!still) {
        const pageImages = imageRows()
        pinnedRow.value = pageImages[0] || null
        hoverRow.value = null
      }
    }
  } catch {
    // HTTP 层已提示
  } finally {
    gradingPinned.value = false
  }
}

function onPinnedKeydown(event) {
  if (!pinnedRow.value) return
  if (dialogVisible.value || autoRunVisible.value || upgradeVisible.value) return
  if (isTypingTarget(event.target)) return

  const key = event.key
  if (key === 'Escape') {
    event.preventDefault()
    closePinnedPreview()
    return
  }

  if (key === 'Enter' && canQuickReview(pinnedRow.value)) {
    event.preventDefault()
    void quickReviewPinned('QUALIFIED')
    return
  }
  if (key === 'Backspace' && canQuickReview(pinnedRow.value)) {
    event.preventDefault()
    void quickReviewPinned('DISQUALIFIED')
    return
  }

  const lower = key.length === 1 ? key.toLowerCase() : key
  if (lower === 'w' || key === 'ArrowUp') {
    event.preventDefault()
    movePinned(-1)
    return
  }
  if (lower === 's' || key === 'ArrowDown') {
    event.preventDefault()
    movePinned(1)
  }
}

async function load() {
  searchController?.abort()
  const controller = new AbortController()
  searchController = controller
  const request = ++searchRequest
  const criteria = appliedFilters.value
  const pageSize = size.value
  let targetPage = page.value
  loading.value = true
  searchError.value = false
  try {
    while (true) {
      const data = await http.get('/candidate-data', {
        params: { ...criteria, page: targetPage - 1, size: pageSize },
        signal: controller.signal,
        silent: true
      })
      if (request !== searchRequest || disposed) return false
      const lastPage = Math.max(1, Math.ceil(data.total / pageSize))
      if (targetPage > lastPage) {
        targetPage = lastPage
        continue
      }
      total.value = data.total
      page.value = targetPage
      selectedRows.value = []
      tableRef.value?.clearSelection()
      items.value = data.items
      return true
    }
  } catch (error) {
    if (controller.signal.aborted || request !== searchRequest || disposed) return false
    searchError.value = true
    total.value = 0
    selectedRows.value = []
    items.value = []
    ElMessage.error(error?.response?.data?.message || '候选数据查询失败，请重试')
    return false
  } finally {
    if (request === searchRequest) loading.value = false
  }
}

function reload() {
  const visualGroup = (filters.visualGroup || '').trim().toUpperCase()
  appliedFilters.value = {
    platform: filters.platform || undefined,
    keyword: filters.keyword.trim() || undefined,
    q: filters.q.trim() || undefined,
    grade: filters.grade || undefined,
    visualGroup: visualGroup || undefined,
    onlyGrouped: filters.onlyGrouped === true ? true : undefined
  }
  page.value = 1
  closePinnedPreview()
  return load()
}

function onSearchEnter(event) {
  if (!event.isComposing && event.keyCode !== 229) void reload()
}

function onOnlyGroupedChange() {
  if (filters.onlyGrouped === true) filters.visualGroup = ''
  void reload()
}

function filterByKeyword(word) {
  filters.keyword = word
  void reload()
}

function filterByVisualGroup(code) {
  filters.onlyGrouped = null
  filters.visualGroup = code || ''
  void reload()
}

function resetSearch() {
  Object.assign(filters, { platform: '', q: '', keyword: '', grade: '', onlyGrouped: null, visualGroup: '' })
  return reload()
}

async function analyzeVisualGroups() {
  const platform = filters.platform || 'AMAZON'
  visualAnalyzing.value = true
  try {
    const data = await http.post('/candidate-data/visual-groups/analyze', null, {
      params: { platform, dryRun: true },
      timeout: 180000
    })
    visualPreview.value = data
    visualPreviewVisible.value = true
    if (!data?.groupCount) {
      ElMessage.info('未发现主图相近的同款组')
    }
  } catch (error) {
    ElMessage.error(error?.response?.data?.message || '同款分析失败')
  } finally {
    visualAnalyzing.value = false
  }
}

async function applyVisualGroups() {
  const platform = filters.platform || visualPreview.value?.platform || 'AMAZON'
  visualApplying.value = true
  try {
    const data = await http.post('/candidate-data/visual-groups/analyze', null, {
      params: { platform, dryRun: false },
      timeout: 180000
    })
    visualPreviewVisible.value = false
    ElMessage.success(`已标记 ${data?.groupCount || 0} 组同款（${data?.groupedItemCount || 0} 条）`)
    filters.onlyGrouped = true
    filters.visualGroup = ''
    await reload()
  } catch (error) {
    ElMessage.error(error?.response?.data?.message || '写入同款标记失败')
  } finally {
    visualApplying.value = false
  }
}

async function clearVisualGroups() {
  const platform = filters.platform || 'AMAZON'
  try {
    await ElMessageBox.confirm(`清除 ${platform} 平台全部同款组标记？`, '清除同款标记', {
      type: 'warning',
      confirmButtonText: '清除',
      cancelButtonText: '取消'
    })
  } catch {
    return
  }
  visualClearing.value = true
  try {
    const data = await http.post('/candidate-data/visual-groups/clear', null, {
      params: { platform }
    })
    ElMessage.success(`已清除 ${data?.cleared ?? 0} 条标记`)
    filters.onlyGrouped = null
    filters.visualGroup = ''
    await reload()
  } catch (error) {
    ElMessage.error(error?.response?.data?.message || '清除失败')
  } finally {
    visualClearing.value = false
  }
}

function changePage(next) {
  if (page.value === next) return
  page.value = next
  closePinnedPreview()
  void load()
}

function changePageSize(next) {
  if (size.value === next) return
  size.value = next
  page.value = 1
  closePinnedPreview()
  void load()
}

function openCreate() {
  editingId.value = null
  resetForm()
  dialogVisible.value = true
}

function openEdit(row) {
  editingId.value = row.id
  form.platform = row.platform
  form.di = row.di || ''
  form.category = row.category || ''
  form.referenceAsin = row.referenceAsin || ''
  form.site = row.site || ''
  form.productDirection = row.productDirection || ''
  form.title = row.title || ''
  form.mainImageUrl = row.mainImageUrl || ''
  form.imageNote = row.imageNote || ''
  form.imageSourceUrl = row.imageSourceUrl || ''
  form.linkUrl = row.linkUrl || ''
  dialogVisible.value = true
}

async function save() {
  if (!form.platform || !form.title?.trim()) {
    ElMessage.warning('请填写平台和标题')
    return
  }
  saving.value = true
  try {
    const payload = {
      platform: form.platform,
      di: form.di,
      category: form.category,
      referenceAsin: form.referenceAsin,
      site: form.site,
      productDirection: form.productDirection,
      title: form.title,
      mainImageUrl: form.mainImageUrl,
      imageNote: form.imageNote,
      imageSourceUrl: form.imageSourceUrl,
      linkUrl: form.linkUrl
    }
    if (editingId.value) {
      await http.put(`/candidate-data/${editingId.value}`, payload)
      ElMessage.success('已更新')
    } else {
      await http.post('/candidate-data', payload)
      ElMessage.success('已新增')
    }
    dialogVisible.value = false
    load()
  } catch {
    // The HTTP handler displays the server error.
  } finally {
    saving.value = false
  }
}

async function remove(row) {
  try {
    await ElMessageBox.confirm(`确认删除「${row.title || row.di || row.id}」？`, '删除确认', {
      type: 'warning'
    })
  } catch {
    return
  }
  try {
    await http.delete(`/candidate-data/${row.id}`)
    ElMessage.success('已删除')
    await load()
  } catch {
    // The HTTP handler displays the server error.
  }
}

async function removeSelected() {
  const ids = selectedRows.value.map((r) => r.id).filter((id) => id != null)
  if (!ids.length) return
  try {
    await ElMessageBox.confirm(`确认删除所选 ${ids.length} 条？`, '选择删除', {
      type: 'warning',
      confirmButtonText: '确认删除'
    })
  } catch {
    return
  }
  deletingSelected.value = true
  try {
    const data = await http.post('/candidate-data/batch-delete', ids)
    const n = data?.deleted != null ? data.deleted : ids.length
    ElMessage.success(`已删除 ${n} 条`)
    selectedRows.value = []
    tableRef.value?.clearSelection?.()
    closePinnedPreview()
    await reload()
  } catch {
    // HTTP 层已提示
  } finally {
    deletingSelected.value = false
  }
}

async function syncToClean() {
  const selected = selectedRows.value.slice()
  let ids = null
  if (selected.length) {
    const qualified = selected.filter((r) => r.selectionGrade === 'QUALIFIED')
    const skippedNonQualified = selected.length - qualified.length
    if (!qualified.length) {
      ElMessage.warning('勾选中没有审核通过项，仅审核通过可同步到标准化清洗')
      return
    }
    if (skippedNonQualified > 0) {
      try {
        await ElMessageBox.confirm(
          `勾选 ${selected.length} 条中有 ${skippedNonQualified} 条非审核通过，将只同步 ${qualified.length} 条审核通过项；同步成功后将从候选数据删除这些条，继续？`,
          '同步到标准化清洗',
          { type: 'warning', confirmButtonText: '仅同步通过项' }
        )
      } catch {
        return
      }
    } else {
      try {
        await ElMessageBox.confirm(
          `确认将勾选的 ${qualified.length} 条审核通过同步到标准化清洗？同步成功后将从候选数据删除这些条。`,
          '同步到标准化清洗',
          { type: 'warning', confirmButtonText: '同步并删除' }
        )
      } catch {
        return
      }
    }
    ids = qualified.map((r) => r.id).filter((id) => id != null)
  } else {
    try {
      await ElMessageBox.confirm(
        '未勾选时将同步全部审核通过候选到标准化清洗；同步成功后将从候选数据删除这些条，确认继续？',
        '同步到标准化清洗',
        { type: 'warning', confirmButtonText: '同步全部通过并删除' }
      )
    } catch {
      return
    }
  }

  syncingToClean.value = true
  try {
    const data = await http.post('/candidate-data/sync-to-clean', ids ? { ids } : {})
    const synced = data?.synced ?? 0
    const deleted = data?.deleted ?? synced
    const skipped = data?.skipped ?? 0
    const parts = [`已同步 ${synced} 条到标准化清洗，并已从候选数据删除 ${deleted} 条`]
    if (skipped > 0) parts.push(`跳过 ${skipped} 条`)
    ElMessage({
      type: synced > 0 ? 'success' : 'info',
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
    if (synced > 0) {
      selectedRows.value = []
      tableRef.value?.clearSelection?.()
      closePinnedPreview()
      await reload()
    }
  } catch {
    // HTTP 层已提示
  } finally {
    syncingToClean.value = false
  }
}

async function deleteAll() {
  try {
    await ElMessageBox.prompt('将清空全部候选数据，不可恢复。请输入 DELETE 确认：', '全删除', {
      confirmButtonText: '删除',
      cancelButtonText: '取消',
      inputPlaceholder: 'DELETE',
      type: 'warning',
      inputValidator: (v) => {
        if (String(v || '').trim() !== 'DELETE') return '请输入 DELETE'
        return true
      }
    })
  } catch {
    return
  }
  try {
    await ElMessageBox.confirm('确认清空全部候选数据？此操作不可恢复。', '二次确认', {
      type: 'error',
      confirmButtonText: '确认删除'
    })
  } catch {
    return
  }
  deletingAll.value = true
  try {
    const data = await http.delete('/candidate-data/all')
    const n = data?.deleted != null ? data.deleted : 0
    ElMessage.success(`已清空全部候选，共 ${n} 条`)
    selectedRows.value = []
    tableRef.value?.clearSelection?.()
    closePinnedPreview()
    await reload()
  } catch {
    // HTTP 层已提示
  } finally {
    deletingAll.value = false
  }
}

async function deleteByPlatform() {
  let platform = filters.platform || 'TK'
  try {
    const { value } = await ElMessageBox.prompt('将删除该平台下全部候选数据，不可恢复。请输入平台代码确认：', '按平台删除', {
      confirmButtonText: '删除',
      cancelButtonText: '取消',
      inputValue: platform,
      inputPlaceholder: '例如 TK',
      type: 'warning',
      inputValidator: (v) => {
        const p = String(v || '').trim().toUpperCase()
        if (!platforms.includes(p)) return `请输入有效平台：${platforms.join(' / ')}`
        return true
      }
    })
    platform = String(value || '').trim().toUpperCase()
  } catch {
    return
  }
  try {
    await ElMessageBox.confirm(
      `确认删除平台「${platform}」的全部候选数据？此操作不可恢复。`,
      '二次确认',
      { type: 'error', confirmButtonText: '确认删除' }
    )
  } catch {
    return
  }
  deletingPlatform.value = true
  try {
    const data = await http.delete('/candidate-data/by-platform', { params: { platform } })
    const n = data?.deleted != null ? data.deleted : 0
    ElMessage.success(`已删除 ${platform} 共 ${n} 条`)
    closePinnedPreview()
    await reload()
  } catch {
    // HTTP 层已提示
  } finally {
    deletingPlatform.value = false
  }
}

onMounted(() => {
  readUpgradeQueue()
  void load()
  window.addEventListener('keydown', onPinnedKeydown)
  window.addEventListener('message', onExtSelectionMessage)
  void refreshAutoRun()
  autoRunStatusTimer = setInterval(() => {
    if (!document.hidden) void refreshAutoRun()
  }, 15000)
})

watch([() => route.query.platform, () => route.query.keyword], ([value, term]) => {
  const platform = platforms.includes(String(value || '')) ? String(value) : ''
  const keyword = typeof term === 'string' ? term : ''
  if (filters.platform === platform && filters.keyword === keyword) return
  filters.keyword = keyword
  filters.platform = platform
  void reload()
})

onBeforeUnmount(() => {
  disposed = true
  searchController?.abort()
  window.removeEventListener('keydown', onPinnedKeydown)
  window.removeEventListener('message', onExtSelectionMessage)
  clearInterval(autoRunStatusTimer)
  for (const reply of autoRunRequests.values()) reply({ ok: false })
  autoRunRequests.clear()
  clearAutoRunMatrix()
  clearLeaveTimer()
})
</script>

<style scoped>
.autorun-summary,
.autorun-tools {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
}
.autorun-summary {
  margin: 8px 0;
}
.autorun-error {
  color: var(--el-color-warning-dark-2);
}
.autorun-panel {
  display: grid;
  gap: 12px;
}
.autorun-panel > .el-button {
  justify-self: start;
}
.autorun-current {
  display: grid;
  gap: 4px;
  color: var(--el-text-color-secondary);
}
.autorun-current strong {
  color: var(--el-text-color-primary);
}
.autorun-history {
  margin: 6px 0 0;
  padding-left: 24px;
  color: var(--el-text-color-secondary);
}
.autorun-history time {
  font-variant-numeric: tabular-nums;
}
.matrix-footer-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  justify-content: flex-end;
  margin-left: auto;
}
.matrix-status {
  margin: 8px 0;
  color: var(--el-text-color-secondary);
}
:deep(.el-dialog__footer) {
  padding-top: 12px;
}
.toolbar {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  margin-bottom: 14px;
  align-items: center;
}

.toolbar-hint {
  color: #64748b;
  font-size: 12px;
  white-space: nowrap;
}

.matrix-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 14px;
  color: #64748b;
  font-size: 13px;
}

.matrix-img {
  width: 100%;
  max-height: 420px;
  object-fit: contain;
  background: #fff;
  border-radius: 8px;
}


.thumb {
  width: 48px;
  height: 48px;
  border-radius: 8px;
  border: 1px solid var(--rgt-border, #eddada);
  cursor: pointer;
}

.link {
  color: var(--rgt-brand, #c62828);
  text-decoration: none;
  word-break: break-all;
}

.link:hover {
  text-decoration: underline;
}

.muted {
  color: #a07070;
}

.pager {
  margin-top: 14px;
  display: flex;
  justify-content: flex-end;
}

.pager-top {
  margin-top: 0;
  margin-bottom: 10px;
}

.ops {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: nowrap;
}
.scrape-meta {
  margin: 0 0 14px;
  color: #64748b;
  font-size: 13px;
}
.scrape-section {
  margin: 14px 0;
  padding: 14px;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  background: #fff;
}
.scrape-section h3 {
  margin: 0 0 12px;
  font-size: 14px;
  color: #334155;
}
.scrape-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px 18px;
}
.scrape-grid > div {
  display: grid;
  grid-template-columns: 120px minmax(0, 1fr);
  gap: 8px;
  align-items: start;
  min-width: 0;
}
.scrape-grid span {
  color: #64748b;
}
.scrape-grid strong {
  color: #0f172a;
  font-weight: 500;
  overflow-wrap: anywhere;
}
.scrape-grid-wide {
  grid-column: 1 / -1;
}
.source-json {
  max-height: 360px;
  overflow: auto;
  margin: 0;
  padding: 12px;
  border-radius: 6px;
  background: #0f172a;
  color: #e2e8f0;
  font-size: 12px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
@media (max-width: 640px) {
  .scrape-grid {
    grid-template-columns: 1fr;
  }
  .scrape-grid-wide {
    grid-column: auto;
  }
}
</style>

<style>
.image-preview-layer {
  position: fixed;
  top: 50%;
  left: 58%;
  transform: translate(-50%, -50%);
  width: min(50vw, 560px);
  height: min(58vh, 640px);
  z-index: 4000;
  background: #fff;
  border-radius: 12px;
  box-shadow: 0 12px 40px rgba(0, 0, 0, 0.28);
  border: 1px solid rgba(0, 0, 0, 0.08);
  padding: 12px;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  pointer-events: auto;
}

.image-preview-layer.pinned {
  box-shadow: 0 16px 48px rgba(0, 0, 0, 0.34);
}

.image-preview-stage {
  position: relative;
  flex: 1 1 auto;
  min-height: 0;
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
}

.image-preview-img {
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
  display: block;
  border-radius: 6px;
}

.image-preview-meta {
  position: absolute;
  top: 8px;
  left: 8px;
  z-index: 1;
  max-width: calc(100% - 56px);
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 8px;
  padding: 6px 10px;
  border-radius: 8px;
  background: rgba(15, 23, 42, 0.72);
  color: #f8fafc;
  font-size: 13px;
  line-height: 1.3;
  pointer-events: none;
}

.image-preview-id {
  font-weight: 600;
  letter-spacing: 0.02em;
}

.image-preview-grade.ok {
  color: #86efac;
}

.image-preview-grade.bad {
  color: #fda4af;
}

.image-preview-hint {
  color: rgba(248, 250, 252, 0.72);
  font-size: 12px;
}

.image-preview-actions {
  width: 100%;
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.image-preview-btns {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}

.image-preview-close {
  position: absolute;
  top: 8px;
  right: 8px;
  width: 28px;
  height: 28px;
  border: none;
  border-radius: 50%;
  background: rgba(0, 0, 0, 0.55);
  color: #fff;
  font-size: 18px;
  line-height: 1;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 1;
}

.image-preview-close:hover {
  background: rgba(0, 0, 0, 0.75);
}

.visual-group-tag {
  cursor: pointer;
}

.visual-preview {
  display: flex;
  flex-direction: column;
  gap: 12px;
  max-height: min(70vh, 640px);
  overflow: auto;
}

.visual-group-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.visual-group-card {
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 8px;
  padding: 10px 12px;
  background: var(--el-fill-color-blank);
}

.visual-group-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
}

.visual-group-body {
  display: flex;
  gap: 12px;
  align-items: flex-start;
}

.visual-group-thumb {
  width: 72px;
  height: 72px;
  border-radius: 6px;
  flex: 0 0 auto;
}

.visual-group-body ul {
  margin: 0;
  padding-left: 18px;
  color: var(--el-text-color-regular);
  font-size: 13px;
  line-height: 1.45;
}
</style>
