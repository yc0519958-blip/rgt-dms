<template>
  <div class="page-card collection-workbench">
    <header class="page-head">
      <h2 class="page-title">平台采集</h2>
      <div class="overview-grid" aria-label="采集概览">
        <button type="button" class="overview-card" title="打开清洗队列" @click="openRawResults() ">
          <span>待清洗 RAW</span><strong>{{ stats.rawPending || 0 }}</strong>
        </button>
        <button type="button" class="overview-card" title="查看候选数据" @click="openCandidateResults() ">
          <span>Amazon 候选</span><strong>{{ amazonCandidateTotal }}</strong>
        </button>
        <button type="button" class="overview-card" title="查看最近任务记录（含当前浏览器批次）" @click="activeTab = 'jobs'">
          <span>采集任务</span><strong>{{ jobsTableRows.length }}</strong>
        </button>
      </div>
      <div class="head-actions">
        <el-button size="small" :loading="loading || resultsLoading || candidateLoading" @click="refreshAll">刷新数据</el-button>
        <el-button size="small" @click="goClean">标准化清洗</el-button>
      </div>
    </header>

    <section class="collect-bar" aria-label="新建采集">
      <div class="collect-input-row">
      <el-select size="small"
        v-model="form.platform"
        class="platform-select"
        filterable
        placeholder="平台"
        @change="onPlatformChange"
      >
        <el-option
          v-for="p in platformOptions"
          :key="p.code"
          :label="p.label"
          :value="p.code"
        />
      </el-select>

      <el-select size="small"
        v-if="currentProfile.sites.length"
        v-model="form.site"
        class="site-select"
        placeholder="站点"
      >
        <el-option
          v-for="s in currentProfile.sites"
          :key="s.code"
          :label="s.label"
          :value="s.code"
        />
      </el-select>

      <div v-if="currentProfile.modes.length <= 3" class="seg" role="group">
        <button
          v-for="m in currentProfile.modes"
          :key="m"
          type="button"
          class="seg-btn"
          :class="{ active: form.mode === m }"
          @click="form.mode = m"
        >{{ modeLabel(m) }}</button>
      </div>
      <el-select size="small"
        v-else
        v-model="form.mode"
        class="mode-select"
        placeholder="方式"
      >
        <el-option
          v-for="m in currentProfile.modes"
          :key="m"
          :label="modeLabel(m)"
          :value="m"
        />
      </el-select>

      <el-input size="small"
        v-model="form.query"
        clearable
        class="query-input"
        :placeholder="queryPlaceholder"
        @keyup.enter="runCollect"
      />

      <el-button size="small" type="primary" class="collect-btn" :loading="collecting" @click="runCollect">采集</el-button>
      <el-button size="small" v-if="form.platform === 'AMAZON' && form.mode === 'keyword'" @click="amazonBatchDialogVisible = true">批量关键词</el-button>
      <el-button size="small" v-if="form.platform === 'AMAZON' && form.mode === 'keyword' && form.query.trim()"
        link type="primary" @click="viewKeywordCandidates(form.query)">查看同词商品</el-button>
      </div>

      <div v-if="form.platform === 'AMAZON'" class="amazon-page-settings">
        <div class="page-range-row">
        <span class="amazon-page-settings-title">搜索页范围</span>
        <span class="amazon-page-settings-label">从</span>
        <el-input-number size="small"
          v-model="amazonPageRange.startPage"
          :min="1"
          :max="9999"
          :step="1"
          controls-position="right"
          aria-label="搜索起始页"
          @change="saveAmazonPageRange"
        />
        <span class="amazon-page-settings-label">页到</span>
        <el-input-number size="small"
          v-model="amazonPageRange.endPage"
          :min="0"
          :max="9999"
          :step="1"
          controls-position="right"
          aria-label="搜索结束页，0 表示末页"
          @change="saveAmazonPageRange"
        />
        <span class="amazon-page-settings-label">页</span>
        <span class="amazon-page-settings-hint">结束页填 0 自动抓到末页</span>
        </div>
        <div class="mode-choice" role="group" aria-label="采集模式">
          <button type="button" title="仅采集平台原生商品数据" :aria-pressed="!waitSellerSprite" :class="{ selected: !waitSellerSprite }" @click="waitSellerSprite = false; saveWaitSellerSprite()">
            <strong>快速采集</strong><small>原生数据</small>
          </button>
          <button type="button" title="等待卖家精灵核心参数" :aria-pressed="waitSellerSprite" :class="{ selected: waitSellerSprite }" @click="waitSellerSprite = true; saveWaitSellerSprite()">
            <strong>精准采集</strong><small>卖家精灵</small>
          </button>
        </div>
        <p class="settings-note">ASIN 去重 · 保留搜索词 · 验证时暂停</p>
      </div>
    </section>

    <el-alert
      v-if="amazonAutoJob"
      class="amazon-batch-alert"
      :type="amazonAutoJobAlertType"
      :closable="amazonAutoJobTerminal"
      show-icon
      :title="amazonAutoJobTitle"
      :description="amazonAutoJobDescription"
      @close="amazonAutoJob = null"
    />
    <section v-if="amazonBatch" class="batch-workbench">
      <div class="batch-heading">
        <div class="batch-caption">
          <h3>批量任务进度</h3>
          <el-tag size="small" effect="plain" :type="amazonBatchStatusType === 'error' ? 'danger' : amazonBatchStatusType">{{ amazonBatchTitle }}</el-tag>
        </div>
        <div class="batch-meter" :aria-label="`已处理 ${amazonBatchPercent}%，成功 ${amazonBatchCompleted} / ${amazonBatch.tasks.length}`">
          <el-progress :percentage="amazonBatchPercent" :stroke-width="5" :color="amazonBatchProgressColor" :format="value => value + '% 已处理'" />
        </div>
        <div class="amazon-batch-controls">
          <template v-if="!amazonBatchIsTerminal">
            <el-button v-if="amazonBatch.status === 'RUNNING'" size="small" :loading="amazonBatchControlBusy" @click="controlAmazonKeywordBatch('PAUSE')">暂停</el-button>
            <el-button v-if="amazonBatch.status === 'PAUSED' && !amazonBatch.verificationTaskId" type="primary" size="small" :loading="amazonBatchControlBusy" @click="controlAmazonKeywordBatch('RESUME')">继续</el-button>
            <el-button type="danger" plain size="small" :loading="amazonBatchControlBusy" @click="controlAmazonKeywordBatch('STOP')">停止</el-button>
          </template>
          <el-button size="small" text :aria-expanded="batchDetailsExpanded" aria-controls="collection-batch-details" @click="batchDetailsExpanded = !batchDetailsExpanded">{{ batchDetailsExpanded ? '收起明细' : '展开明细' }}</el-button>
          <el-button v-if="amazonBatchIsTerminal" size="small" text @click="clearAmazonBatchDisplay">关闭</el-button>
        </div>
      </div>
      <p class="batch-message" :class="'batch-message--' + amazonBatchStatusType" role="status">{{ amazonBatchProgressText }}</p>
      <div id="collection-batch-details" v-show="batchDetailsExpanded">
        <el-table :data="amazonBatch.tasks" size="small" row-key="taskId" max-height="140" empty-text="暂无关键词">
        <el-table-column prop="keyword" label="关键词" min-width="170" show-overflow-tooltip />
        <el-table-column label="状态" width="125"><template #default="{ row }"><el-tag :type="amazonBatchTaskType(row.status)" effect="plain" size="small">{{ row.error?.includes('人机验证') && row.status === 'PAUSED' ? '等待验证' : amazonBatchTaskLabel(row.status) }}</el-tag></template></el-table-column>
        <el-table-column label="当前页" width="90"><template #default="{ row }">{{ row.currentPage || '—' }}</template></el-table-column>
        <el-table-column label="已采页" width="90"><template #default="{ row }">{{ row.pagesDone ?? 0 }}</template></el-table-column>
        <el-table-column label="新增" width="90"><template #default="{ row }">{{ row.ingestedCount ?? 0 }}</template></el-table-column>
        <el-table-column label="已有" width="90"><template #default="{ row }">{{ row.skippedCount ?? 0 }}</template></el-table-column>
        <el-table-column v-if="amazonBatch.waitSellerSprite !== false" label="精灵完整" width="100"><template #default="{ row }">{{ row.sellerSpriteCount ?? '—' }}</template></el-table-column>
        <el-table-column label="异常信息" min-width="180" show-overflow-tooltip><template #default="{ row }">{{ row.error || '—' }}</template></el-table-column>
        <el-table-column label="结果" width="90"><template #default="{ row }"><el-button link type="primary" @click="openCandidateResults(row.keyword)">候选</el-button></template></el-table-column>
        </el-table>
      </div>
    </section>

    <el-dialog v-model="amazonBatchDialogVisible" title="批量搜索关键词" width="min(640px, calc(100vw - 32px))" destroy-on-close>
      <p v-if="researchName" class="amazon-batch-help">观察方向 · {{ researchName }}。建议先保留 1–2 个词，核对历史采集记录后再提交。手动批次独立于研究任务。</p>
      <p class="amazon-batch-help">每行一个关键词，最多 100 个。扩展管理搜索页并逐个执行采集任务。{{ waitSellerSprite ? '已勾选等待卖家精灵。' : '未勾选等待卖家精灵，将直接抓取 Amazon 原生字段。' }}</p>
      <p class="amazon-batch-count">{{ form.site || 'US' }} · 第 {{ normalizeAmazonPageRange().startPage }} 页至{{ normalizeAmazonPageRange().endPage ? '第 ' + normalizeAmazonPageRange().endPage + ' 页' : '末页' }} · {{ waitSellerSprite ? '等待卖家精灵' : '跳过卖家精灵' }}</p>
      <el-input
        v-model="amazonBatchKeywords"
        type="textarea"
        :rows="9"
        maxlength="12000"
        show-word-limit
        placeholder="Heat-Resistant Coasters&#10;Wood Drink Coasters&#10;Ceramic Coasters"
      />
      <p class="amazon-batch-count">已识别 {{ amazonBatchKeywordList.length }} / 100 个关键词</p>
      <template #footer>
        <el-button @click="amazonBatchDialogVisible = false">取消</el-button>
        <el-button type="success" :loading="amazonAutoJobSubmitting" @click="submitAmazonKeywordAutoJob">提交自动任务</el-button>
        <el-button type="primary" :loading="amazonBatchStarting" @click="startAmazonKeywordBatch">本页启动采集</el-button>
      </template>
    </el-dialog>

    <el-alert
      v-if="ingestWaiting"
      class="ingest-wait-alert"
      type="warning"
      :closable="true"
      show-icon
      @close="stopIngestWait"
      title="等待插件入库…"
      :description="ingestWaitDescription"
    />

    <el-tabs v-model="activeTab" class="collect-tabs" @tab-change="onTabChange">
      <el-tab-pane label="采集结果" name="results">
        <div class="result-switch">
          <el-radio-group v-model="resultSource" size="small" @change="onResultSourceChange">
            <el-radio-button value="candidate">Amazon 候选 {{ amazonCandidateTotal }}</el-radio-button>
            <el-radio-button value="raw">RAW / 清洗队列 {{ stats.rawPending || 0 }}</el-radio-button>
          </el-radio-group>
          <span class="sync-caption" role="status">{{ syncCaption }}</span>
        </div>
        <template v-if="resultSource === 'candidate'">
          <div class="toolbar result-filters">
            <span class="result-hint">{{ candidateKeyword ? '按搜索词关联展示，包含历史同词商品，不代表本次新增数量。' : '直接读取已入库的 Amazon 候选，无需重复同步或清洗。' }}</span>
            <el-input size="small" v-model="candidateKeywordInput" clearable placeholder="完整搜索关键词" style="width:220px" @keyup.enter="searchCandidateResults" @clear="searchCandidateResults" />
            <el-button size="small" @click="searchCandidateResults">查询</el-button>
            <el-button size="small" type="primary" @click="goCandidateWorkspace">候选数据 / 选品</el-button>
          </div>
          <el-table :data="candidateItems" v-loading="candidateLoading" stripe size="small" row-key="id" :empty-text="candidateError || '暂无候选商品'">
            <el-table-column label="主图" width="64"><template #default="{ row }"><el-image v-if="row.mainImageUrl" :src="row.mainImageUrl" fit="cover" referrerpolicy="no-referrer" style="width:40px;height:40px;border-radius:4px" :preview-src-list="[row.mainImageUrl]" preview-teleported /><span v-else>—</span></template></el-table-column>
            <el-table-column label="RG-ID" width="116"><template #default="{ row }">RG-{{ String(row.id).padStart(7, '0') }}</template></el-table-column>
            <el-table-column prop="referenceAsin" label="ASIN" width="124" />
            <el-table-column prop="site" label="站点" width="76" />
            <el-table-column prop="title" label="标题" min-width="200" show-overflow-tooltip />
            <el-table-column label="搜索词" min-width="160"><template #default="{ row }"><div class="keyword-links"><el-button v-for="word in row.searchKeywords || []" :key="word" link type="primary" size="small" @click="openCandidateResults(word)">{{ word }}</el-button><span v-if="!row.searchKeywords?.length">—</span></div></template></el-table-column>
            <el-table-column label="选品评级" width="120"><template #default="{ row }">{{ candidateGradeLabel(row.selectionGrade) }}</template></el-table-column>
            <el-table-column label="更新时间" min-width="155"><template #default="{ row }">{{ formatCreatedAt(row.updatedAt) }}</template></el-table-column>
            <el-table-column label="操作" width="86"><template #default="{ row }"><a v-if="row.linkUrl && /^https?:\/\//i.test(row.linkUrl)" :href="row.linkUrl" target="_blank" rel="noopener noreferrer" class="link">原页</a></template></el-table-column>
          </el-table>
          <p v-if="candidateError && candidateItems.length" class="sync-error">{{ candidateError }}</p>
          <div class="pager"><el-pagination background layout="total, prev, pager, next" :total="candidateTotal" :page-size="20" :current-page="candidatePage + 1" @current-change="onCandidatePageChange" /></div>
        </template>
        <template v-else>
        <div class="toolbar result-filters">
          <span class="result-hint">仅待清洗 RAW 商品；Amazon 候选独立保存。</span>
          <el-select size="small" v-model="resultFilter.platform" clearable placeholder="平台" style="width:140px" @change="searchRawResults">
            <el-option
              v-for="p in platformOptions"
              :key="p.code"
              :label="p.label"
              :value="p.code"
            />
          </el-select>
          <el-input
            size="small" v-model="resultFilter.jobId"
            clearable
            placeholder="任务 ID"
            style="width:120px"
            @clear="searchRawResults"
            @keyup.enter="searchRawResults"
          />
          <el-button size="small" @click="searchRawResults">查询</el-button>
        </div>

        <el-table
          :data="rawItems"
          v-loading="resultsLoading"
          stripe size="small"
          row-key="id"
           :empty-text="rawError || '暂无待清洗商品'"
        >
          <el-table-column label="主图" width="72">
            <template #default="{ row }">
              <el-image
                v-if="row.imageUrl"
                :src="row.imageUrl"
                fit="cover"
                referrerpolicy="no-referrer"
                style="width:40px;height:40px;border-radius:4px"
                :preview-src-list="[row.imageUrl]"
                preview-teleported
              />
              <span v-else class="muted">—</span>
            </template>
          </el-table-column>
          <el-table-column prop="platform" label="平台" width="100" />
          <el-table-column prop="asin" label="ASIN" min-width="130" show-overflow-tooltip />
          <el-table-column prop="title" label="标题" min-width="200" show-overflow-tooltip />
          <el-table-column label="品牌" width="120" show-overflow-tooltip>
            <template #default="{ row }">
              <span v-if="row.brand">{{ row.brand }}</span>
              <span v-else class="muted">—</span>
            </template>
          </el-table-column>
          <el-table-column label="30天销量" width="100">
            <template #default="{ row }">
              <span v-if="row.sales30dParent != null">{{ formatInt(row.sales30dParent) }}</span>
              <span v-else class="muted">—</span>
            </template>
          </el-table-column>
          <el-table-column label="平台价格" width="120">
            <template #default="{ row }">
              <span v-if="row.price != null">{{ formatPlatformPrice(row.price, row.currency) }}</span>
              <span v-else class="muted">—</span>
            </template>
          </el-table-column>
          <el-table-column label="状态" width="130">
            <template #default="{ row }">
              <el-tag :type="productStatusType(row.status)" effect="plain" size="small" :title="row.errorMessage || productStatusLabel(row.status)">
                {{ productStatusLabel(row.status) }}
              </el-tag>
              <div v-if="row.errorMessage" class="raw-error" :title="row.errorMessage">{{ row.errorMessage }}</div>
            </template>
          </el-table-column>
          <el-table-column label="来源任务" width="100">
            <template #default="{ row }">
              <span v-if="row.jobId">#{{ row.jobId }}</span>
              <span v-else class="muted">—</span>
            </template>
          </el-table-column>

          <el-table-column label="操作" width="176" fixed="right">
            <template #default="{ row }">
              <el-button link type="primary" @click="openRawDetail(row.id)">详情</el-button>
              <a v-if="row.productUrl" :href="row.productUrl" target="_blank" rel="noopener noreferrer" class="link">原页</a>
              <el-button link type="success" @click="goClean">清洗</el-button>
            </template>
          </el-table-column>
        </el-table>

        <p v-if="rawError && rawItems.length" class="sync-error">{{ rawError }}</p>
        <div class="pager">
          <el-pagination
            background
            layout="total, prev, pager, next"
            :total="resultTotal"
            :page-size="resultFilter.size"
            :current-page="resultFilter.page + 1"
            @current-change="onResultPageChange"
          />
        </div>
        </template>
      </el-tab-pane>

      <el-tab-pane :label="`采集任务 (${jobsTableRows.length})`" name="jobs">
        <div class="result-switch"><el-radio-group v-model="jobFilter" size="small"><el-radio-button value="all">全部</el-radio-button><el-radio-button value="active">进行中</el-radio-button><el-radio-button value="failed">失败 / 停止</el-radio-button></el-radio-group><span class="sync-caption">{{ syncCaption }} · 最近任务，含当前浏览器批次</span></div>
        <el-table :data="filteredJobs" v-loading="loading" stripe size="small" empty-text="暂无任务" row-key="rowKey">
          <el-table-column label="ID" width="90">
            <template #default="{ row }">
              <span v-if="row.rowKind === 'local-batch'">本地</span>
              <span v-else-if="row.rowKind === 'keyword-batch'">K-{{ row.id }}</span>
              <span v-else>{{ row.id }}</span>
            </template>
          </el-table-column>
          <el-table-column label="任务 / 搜索词" min-width="220"><template #default="{ row }"><div>{{ row.name }}</div><div v-if="row.keywords?.length" class="keyword-links"><el-button v-for="word in row.keywords.slice(0, 3)" :key="word" link size="small" type="primary" @click="openCandidateResults(word)">{{ word }}</el-button><span v-if="row.keywords.length > 3" class="muted">+{{ row.keywords.length - 3 }} 词</span></div></template></el-table-column>
          <el-table-column label="平台" width="110">
            <template #default="{ row }">
              <el-tag v-if="row.platform === 'AMAZON'" type="warning" effect="plain" size="small">亚马逊</el-tag>
              <el-tag v-else-if="row.platform === 'ALIBABA_1688'" effect="plain" size="small">1688</el-tag>
              <span v-else>{{ row.platform }}</span>
            </template>
          </el-table-column>
          <el-table-column label="状态" width="120">
            <template #default="{ row }">
              <el-tag :type="jobStatusType(row.status)" effect="plain" size="small">
                {{ jobStatusLabel(row.status) }}
              </el-tag>
            </template>
          </el-table-column>
          <el-table-column label="总数¹" width="74">
            <template #default="{ row }">{{ row.totalItems ?? '—' }}</template>
          </el-table-column>
          <el-table-column label="成功" width="70">
            <template #default="{ row }">{{ row.successItems ?? '—' }}</template>
          </el-table-column>
          <el-table-column label="失败" width="70">
            <template #default="{ row }">{{ row.failedItems ?? '—' }}</template>
          </el-table-column>
          <el-table-column label="新增商品" width="86"><template #default="{ row }">{{ row.ingestedCount ?? '—' }}</template></el-table-column>
          <el-table-column label="异常" min-width="130" show-overflow-tooltip><template #default="{ row }">{{ row.errorMessage || '—' }}</template></el-table-column>
          <el-table-column label="创建时间" min-width="155">
            <template #default="{ row }">{{ formatCreatedAt(row.createdAt) }}</template>
          </el-table-column>
          <el-table-column label="操作" width="150">
            <template #default="{ row }">
              <el-button link type="primary" @click="showJobLog(row)">日志</el-button>
              <el-button link type="success" @click="filterResultsByJob(row)">{{ row.platform === 'AMAZON' ? (row.keywords?.length ? '关联候选' : '候选库') : '结果' }}</el-button>
            </template>
          </el-table-column>
        </el-table>
        <p class="sync-caption">¹ 关键词批次按词统计，普通采集任务按商品统计；未记录的统计显示 —。</p>
      </el-tab-pane>
    </el-tabs>

    <el-dialog
      v-model="jobLogVisible"
      :title="jobLogDialogTitle"
      width="760px"
      destroy-on-close
      @closed="onJobLogClosed"
    >
      <div v-if="currentJob" class="log-summary">
        <el-tag v-if="currentJob.platform === 'AMAZON'" type="warning" effect="plain" size="small">亚马逊</el-tag>
        <el-tag v-else effect="plain" size="small">{{ currentJob.platform }}</el-tag>
        <el-tag :type="jobStatusType(currentJob.status)" effect="plain" size="small">
          {{ jobStatusLabel(currentJob.status) }}
        </el-tag>
        <span class="summary-counts">
          成功 {{ currentJob.successItems ?? '—' }} / 失败 {{ currentJob.failedItems ?? '—' }} / 总数 {{ currentJob.totalItems ?? '—' }}
        </span>
        <el-button link type="primary" size="small" @click="copyLog">复制</el-button>
      </div>
      <pre class="log">{{ currentJob?.logText || '暂无日志' }}</pre>
      <el-table :data="jobItems" size="small" style="margin-top:12px">
        <el-table-column label="目标">
          <template #default="{ row }">
            <el-button v-if="row.keyword" link type="primary" @click="openCandidateResults(row.keyword)">{{ row.keyword }}</el-button>
            <span v-else>{{ row.target }}</span>
          </template>
        </el-table-column>
        <el-table-column label="状态" width="110">
          <template #default="{ row }">
            <el-tag :type="jobStatusType(row.status)" effect="plain" size="small">
              {{ jobStatusLabel(row.status) }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="message" label="消息" />
      </el-table>
      <template #footer>
        <el-button v-if="currentJob?.id && (currentJob.keywords?.length || 0) <= 1" type="success" plain @click="filterResultsByJob(currentJob)">{{ currentJob.platform === 'AMAZON' ? '查看候选数据' : '看结果' }}</el-button>
        <el-button v-if="currentJob?.platform !== 'AMAZON'" type="primary" @click="goClean">清洗</el-button>
        <el-button @click="jobLogVisible = false">关闭</el-button>
      </template>
    </el-dialog>

    <el-dialog
      v-model="rawDetailVisible"
      title="采集详情"
      width="92vw"
      destroy-on-close
      class="raw-detail-dialog"
      align-center
    >
      <div v-loading="rawDetailLoading" class="detail-body">
        <template v-if="rawDetail">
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
                  :preview-src-list="detailImages"
                  :initial-index="idx"
                  preview-teleported
                />
              </div>
              <div class="img-count">{{ detailImages.length }} 张</div>
            </div>

            <div class="detail-meta">
              <h3 class="detail-title" :title="rawDetail.title || ''">{{ rawDetail.title || '—' }}</h3>
              <div class="kv-grid kv-grid--2">
                <div class="kv-row">
                  <span class="kv-label">平台</span>
                  <span class="kv-value">{{ rawDetail.platform }}</span>
                </div>
                <div class="kv-row">
                  <span class="kv-label">状态</span>
                  <span class="kv-value">
                    <el-tag :type="productStatusType(rawDetail.status)" effect="plain" size="small">
                      {{ productStatusLabel(rawDetail.status) }}
                    </el-tag>
                  </span>
                </div>
                <div class="kv-row">
                  <span class="kv-label">任务</span>
                  <span class="kv-value">{{ rawDetail.jobId ? `#${rawDetail.jobId}` : '—' }}</span>
                </div>
                <div class="kv-row">
                  <span class="kv-label">ASIN</span>
                  <span class="kv-value">{{ rawDetail.platformProductId || '—' }}</span>
                </div>
                <div v-if="rawDetail.sku" class="kv-row">
                  <span class="kv-label">SKU</span>
                  <span class="kv-value">{{ rawDetail.sku }}</span>
                </div>
                <div class="kv-row">
                  <span class="kv-label">颜色</span>
                  <span class="kv-value">{{ rawDetail.color || '—' }}</span>
                </div>
                <div class="kv-row">
                  <span class="kv-label">尺寸</span>
                  <span class="kv-value">{{ rawDetail.size || '—' }}</span>
                </div>
                <div class="kv-row">
                  <span class="kv-label">重量</span>
                  <span class="kv-value">
                    <template v-if="rawDetail.weight != null">{{ formatWeight(rawDetail.weight, rawDetail.weightUnit) }}</template>
                    <template v-else>—</template>
                  </span>
                </div>
                <div class="kv-row">
                  <span class="kv-label">价格</span>
                  <span class="kv-value">{{ formatPlatformPrice(rawDetail.price, rawDetail.currency) }}</span>
                </div>
                <div class="kv-row kv-row--full">
                  <span class="kv-label">链接</span>
                  <span class="kv-value">
                    <a v-if="rawDetail.productUrl" :href="rawDetail.productUrl" target="_blank" rel="noopener" class="link">打开</a>
                    <span v-else>—</span>
                  </span>
                </div>
                <div class="kv-row kv-row--full">
                  <span class="kv-label">类目</span>
                  <span class="kv-value">
                    {{ rawDetail.categoryPath?.length ? rawDetail.categoryPath.join(' > ') : '—' }}
                  </span>
                </div>
              </div>
              <div class="copy-section">
                <div class="copy-section-title">文案</div>
                <pre class="copy-block">{{ rawDetail.copywriting || '—' }}</pre>
              </div>
              <div class="copy-section">
                <div class="copy-section-title">卖家精灵</div>
                <p v-if="detailSsStatusText" class="ss-status-line">{{ detailSsStatusText }}</p>
                <p v-if="detailSsFieldsText" class="ss-fields-line">已抓字段：{{ detailSsFieldsText }}</p>
                <template v-if="detailHasSellerSpriteData">
                  <div class="kv-grid kv-grid--2">
                    <div class="kv-row">
                      <span class="kv-label">品牌</span>
                      <span class="kv-value">{{ detailSsAttrs.brand || '—' }}</span>
                    </div>
                    <div class="kv-row">
                      <span class="kv-label">卖家</span>
                      <span class="kv-value">
                        {{ detailSsAttrs.sellerName || '—' }}
                        <template v-if="detailSsAttrs.sellerCountry"> ({{ String(detailSsAttrs.sellerCountry).toUpperCase() }})</template>
                      </span>
                    </div>
                    <div class="kv-row">
                      <span class="kv-label">配送</span>
                      <span class="kv-value">{{ detailSsAttrs.fulfillment || '—' }}</span>
                    </div>
                    <div class="kv-row">
                      <span class="kv-label">卖家数</span>
                      <span class="kv-value">{{ detailSsAttrs.sellerCount != null ? detailSsAttrs.sellerCount : '—' }}</span>
                    </div>
                    <div class="kv-row kv-row--full">
                      <span class="kv-label">BSR</span>
                      <span class="kv-value">{{ formatBsrList(detailSsAttrs.bsrList) }}</span>
                    </div>
                    <div class="kv-row">
                      <span class="kv-label">30天销量(父)</span>
                      <span class="kv-value">{{ formatRawSsAttr(detailSsAttrs, 'sales30dParent', formatNullableInt) }}</span>
                    </div>
                    <div class="kv-row">
                      <span class="kv-label">30天销量(子)</span>
                      <span class="kv-value">{{ detailSsAttrs.sales30dChildText || formatNullableInt(detailSsAttrs.sales30dChild) }}</span>
                    </div>
                    <div class="kv-row">
                      <span class="kv-label">销售额</span>
                      <span class="kv-value">{{ formatRawSsAttr(detailSsAttrs, 'salesRevenue', value => formatMoneyAttr(value, detailSsAttrs.ssCurrency || rawDetail.currency)) }}</span>
                    </div>
                    <div class="kv-row">
                      <span class="kv-label">FBA费用</span>
                      <span class="kv-value">{{ formatRawSsAttr(detailSsAttrs, 'fbaFee', value => formatMoneyAttr(value, detailSsAttrs.ssCurrency || rawDetail.currency)) }}</span>
                    </div>
                    <div class="kv-row">
                      <span class="kv-label">变体数</span>
                      <span class="kv-value">{{ formatRawSsAttr(detailSsAttrs, 'variantCount', formatNullableInt) }}</span>
                    </div>
                    <div class="kv-row">
                      <span class="kv-label">Prime价</span>
                      <span class="kv-value">{{ formatMoneyAttr(detailSsAttrs.primePrice, rawDetail.currency) }}</span>
                    </div>
                    <div class="kv-row">
                      <span class="kv-label">卖家精灵价格</span>
                      <span class="kv-value">{{ formatRawSsAttr(detailSsAttrs, 'ssPrice', value => formatMoneyAttr(value, detailSsAttrs.ssCurrency || rawDetail.currency)) }}</span>
                    </div>
                    <div class="kv-row">
                      <span class="kv-label">评分</span>
                      <span class="kv-value">
                        <template v-if="detailSsAttrs.ssRating != null">
                          {{ detailSsAttrs.ssRating }}
                          <template v-if="detailSsAttrs.ssReviewCount != null">({{ formatInt(detailSsAttrs.ssReviewCount) }})</template>
                        </template>
                        <template v-else>{{ detailSsAttrs.ssRawValues?.ssRating || '—' }}</template>
                      </span>
                    </div>
                    <div class="kv-row">
                      <span class="kv-label">上架时间</span>
                      <span class="kv-value">
                        <template v-if="detailSsAttrs.launchDate">
                          {{ detailSsAttrs.launchDate }}
                          <template v-if="detailSsAttrs.launchDays != null"> ({{ detailSsAttrs.launchDays }}天)</template>
                        </template>
                        <template v-else>{{ detailSsAttrs.ssRawValues?.launchDate || '—' }}</template>
                        <template v-if="detailSsAttrs.launchLabel"> · {{ detailSsAttrs.launchLabel }}</template>
                      </span>
                    </div>
                    <div class="kv-row">
                      <span class="kv-label">自然搜索词</span>
                      <span class="kv-value">{{ formatRawSsAttr(detailSsAttrs, 'organicKeyword', value => formatCountPct(detailSsAttrs.organicKeywordCount, detailSsAttrs.organicKeywordPct)) }}</span>
                    </div>
                    <div class="kv-row">
                      <span class="kv-label">广告流量词</span>
                      <span class="kv-value">{{ formatRawSsAttr(detailSsAttrs, 'adKeyword', value => formatCountPct(detailSsAttrs.adKeywordCount, detailSsAttrs.adKeywordPct)) }}</span>
                    </div>
                  </div>
                </template>
                <p v-else-if="!detailSsAttrs?.ssStatus" class="muted">旧数据无卖家精灵状态，请重新采集</p>
              </div>
              <el-collapse v-model="detailCollapse" class="detail-collapse">
                <el-collapse-item title="卖家精灵 attrs" name="ss-attrs">
                  <pre class="copy-block">{{ formatSsAttrs(rawDetail.attrsJson) }}</pre>
                </el-collapse-item>
                <el-collapse-item title="全部 attrs" name="attrs">
                  <pre class="copy-block">{{ formatAttrs(rawDetail.attrsJson) }}</pre>
                </el-collapse-item>
              </el-collapse>
            </div>
          </div>
        </template>
        <p v-else-if="!rawDetailLoading" class="muted">暂无详情</p>
      </div>
      <template #footer>
        <el-button type="primary" @click="goClean">清洗</el-button>
        <el-button @click="rawDetailVisible = false">关闭</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { mergeCollectionJobs } from '../utils/collection-sync.mjs'
import { computed, h, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import http from '../api/http'
import { ElMessage } from 'element-plus'

const AMAZON_SITES = [
  { code: 'US', label: '美国站', host: 'www.amazon.com' },
  { code: 'DE', label: '德国站', host: 'www.amazon.de' },
  { code: 'UK', label: '英国站', host: 'www.amazon.co.uk' },
  { code: 'CA', label: '加拿大站', host: 'www.amazon.ca' },
  { code: 'FR', label: '法国站', host: 'www.amazon.fr' },
  { code: 'IT', label: '意大利站', host: 'www.amazon.it' },
  { code: 'ES', label: '西班牙站', host: 'www.amazon.es' },
  { code: 'JP', label: '日本站', host: 'www.amazon.co.jp' },
  { code: 'AU', label: '澳大利亚站', host: 'www.amazon.com.au' },
  { code: 'NL', label: '荷兰站', host: 'www.amazon.nl' },
  { code: 'SE', label: '瑞典站', host: 'www.amazon.se' },
  { code: 'PL', label: '波兰站', host: 'www.amazon.pl' },
  { code: 'BE', label: '比利时站', host: 'www.amazon.com.be' },
  { code: 'MX', label: '墨西哥站', host: 'www.amazon.com.mx' },
  { code: 'IN', label: '印度站', host: 'www.amazon.in' },
  { code: 'AE', label: '阿联酋站', host: 'www.amazon.ae' },
  { code: 'SA', label: '沙特站', host: 'www.amazon.sa' },
  { code: 'SG', label: '新加坡站', host: 'www.amazon.sg' },
  { code: 'BR', label: '巴西站', host: 'www.amazon.com.br' },
]
const AMAZON_HOSTS = Object.fromEntries(AMAZON_SITES.map(site => [site.code, site.host]))

const MODE_LABELS = {
  keyword: '关键词',
  link: '链接',
  image: '图片'
}

/** 加平台只加配置；modes/sites 驱动采集条 */
const PLATFORM_PROFILES = {
  AMAZON: {
    label: '亚马逊',
    sites: AMAZON_SITES,
    modes: ['keyword', 'link'],
    defaultMode: 'keyword',
    defaultSite: 'US'
  },
  ALIBABA_1688: {
    label: '1688',
    sites: [],
    modes: ['image', 'link'],
    defaultMode: 'image',
    defaultSite: ''
  },
  TEMU: {
    label: 'Temu',
    sites: [],
    modes: ['link'],
    defaultMode: 'link',
    defaultSite: ''
  },
  BOL: {
    label: 'Bol',
    sites: [],
    modes: ['link'],
    defaultMode: 'link',
    defaultSite: ''
  },
  FRUUGO: {
    label: 'Fruugo',
    sites: [],
    modes: ['link'],
    defaultMode: 'link',
    defaultSite: ''
  },
  CD: {
    label: 'CD',
    sites: [],
    modes: ['link'],
    defaultMode: 'link',
    defaultSite: ''
  },
  FYNDIQ: {
    label: 'Fyndiq',
    sites: [],
    modes: ['link'],
    defaultMode: 'link',
    defaultSite: ''
  },
  TK: {
    label: 'TikTok',
    sites: [],
    modes: ['link'],
    defaultMode: 'link',
    defaultSite: ''
  }
}

const PLATFORM_ORDER = [
  'AMAZON',
  'ALIBABA_1688',
  'TEMU',
  'BOL',
  'FRUUGO',
  'CD',
  'FYNDIQ',
  'TK'
]

const platformOptions = PLATFORM_ORDER.map((code) => ({
  code,
  label: PLATFORM_PROFILES[code].label
}))

const TERMINAL_STATUSES = new Set(['SUCCESS', 'FAILED', 'CANCELLED'])
const POLL_INTERVAL_MS = 1500

const router = useRouter()
const activeTab = ref('results')
const resultSource = ref('candidate')
const candidateItems = ref([])
const candidateTotal = ref(0)
const candidatePage = ref(0)
const candidateKeyword = ref('')
const candidateKeywordInput = ref('')
const candidateLoading = ref(false)
const candidateError = ref('')
const rawError = ref('')
const jobFilter = ref('all')
const observedBatch = ref(null)
const lastSyncAt = ref(null)
const syncError = ref(false)
const syncCaption = computed(() => syncError.value ? '部分同步失败，请刷新重试（保留上次数据）' : lastSyncAt.value ? '已同步 ' + new Date(lastSyncAt.value).toLocaleTimeString('zh-CN') : '等待数据同步')
let syncTimer = null
let refreshPromise = null
let candidateRequest = 0
let rawRequest = 0
let rawQueryKey = null
let candidateQueryKey = null
const loading = ref(false)
const resultsLoading = ref(false)
const collecting = ref(false)
const ingestWaiting = ref(false)
const ingestWaitMode = ref('')
const jobs = ref([])
const keywordJobs = ref([])
const stats = ref({ rawPending: 0, cleaned: 0 })
const amazonCandidateTotal = ref(0)
const amazonCandidateLatest = ref(null)
const rawItems = ref([])
const resultTotal = ref(0)
const resultFilter = reactive({
  platform: '',
  jobId: '',
  page: 0,
  size: 20
})

const jobLogVisible = ref(false)
const currentJob = ref(null)
const jobItems = ref([])
const rawDetailVisible = ref(false)
const rawDetailLoading = ref(false)
const rawDetail = ref(null)
const detailCollapse = ref([])

const form = reactive({
  platform: 'AMAZON',
  site: 'US',
  mode: 'keyword',
  query: ''
})
const amazonPageRange = reactive(loadAmazonPageRange())
const waitSellerSprite = ref(loadWaitSellerSprite())
const amazonBatchDialogVisible = ref(false)
const researchName = ref('')
const amazonBatchKeywords = ref('')
const amazonBatchStarting = ref(false)
const amazonBatch = ref(null)
const batchDetailsExpanded = ref(true)
watch(() => amazonBatch.value?.batchId, () => { batchDetailsExpanded.value = true })
watch(amazonBatch, value => { if (value) observedBatch.value = value })
const amazonBatchStatusError = ref('')
const amazonAutoJob = ref(null)
const amazonAutoJobSubmitting = ref(false)
let amazonAutoJobTimer = null
const amazonBatchKeywordList = computed(() => {
  const seen = new Set()
  return String(amazonBatchKeywords.value || '')
    .split(/[\r\n]+/)
    .map(value => value.trim())
    .filter(value => {
      const key = value.toLocaleLowerCase()
      if (!value || seen.has(key)) return false
      seen.add(key)
      return true
    })
})
const amazonBatchIsTerminal = computed(() => ['COMPLETED', 'FAILED'].includes(amazonBatch.value?.status))
const amazonBatchControlBusy = ref(false)
const amazonBatchCompleted = computed(() => (amazonBatch.value?.tasks || []).filter(t => t.status === 'COMPLETED').length)
const amazonBatchPercent = computed(() => {
  const tasks = amazonBatch.value?.tasks || []
  return tasks.length ? Math.round(tasks.filter(t => ['COMPLETED', 'FAILED', 'CANCELLED'].includes(t.status)).length / tasks.length * 100) : 0
})
const amazonBatchStatusType = computed(() => {
  if (amazonBatch.value?.status === 'PAUSED') return 'warning'
  if (amazonBatchIsTerminal.value) {
    return amazonBatch.value?.status === 'FAILED'
      ? 'error'
      : amazonBatch.value?.tasks?.some(task => task.status === 'FAILED' || task.status === 'CANCELLED') ? 'warning' : 'success'
  }
  return 'info'
})
const amazonBatchProgressColor = computed(() => ({
  error: '#b42338',
  warning: '#b7791f',
  success: '#15803d',
  info: '#64748b'
})[amazonBatchStatusType.value])
const amazonBatchTitle = computed(() => {
  if (!amazonBatch.value) return ''
  const tasks = amazonBatch.value.tasks || []
  const done = tasks.filter(task => task.status === 'COMPLETED').length
  const failed = tasks.filter(task => task.status === 'FAILED' || task.status === 'CANCELLED').length
  if (amazonBatch.value.status === 'PAUSED') {
    return `批量搜索已暂停 · ${done + failed}/${tasks.length} 个关键词已处理`
  }
  return amazonBatchIsTerminal.value
    ? `批量搜索已结束 · ${done}/${tasks.length} 成功 · ${failed} 失败/停止`
    : `批量搜索进行中 · ${done + failed}/${tasks.length} 个关键词已处理`
})
const amazonBatchProgressText = computed(() => {
  if (amazonBatchStatusError.value) return amazonBatchStatusError.value
  const tasks = amazonBatch.value?.tasks || []
  if (amazonBatch.value?.status === 'PAUSED') {
    return amazonBatch.value.verificationTaskId ? '检测到平台安全验证，请在亚马逊页面人工完成验证；返回原搜索页后自动恢复。' : '已暂停：不会打开新搜索页。点击继续恢复任务，已有 ASIN 保留搜索词。'
  }
  const active = tasks.find(task => task.status === 'RUNNING')
  if (active) return `当前关键词：${active.keyword}。新 ASIN 同步到候选，已有 ASIN 只追加搜索词。`
  const next = tasks.find(task => ['LOADING', 'READY', 'QUEUED', 'PAUSED'].includes(task.status))
  if (next && !amazonBatchIsTerminal.value) return `下一个关键词：${next.keyword}。`
  const failed = tasks.find(task => (task.status === 'FAILED' || task.status === 'CANCELLED') && task.error)
  return failed ? `${failed.keyword}：${failed.error}`
    : amazonBatchIsTerminal.value ? '采集结果已同步到候选数据（重复 ASIN 保留搜索词）。' : '搜索页正在加载。'
})

function mapKeywordJobRow(job) {
  if (!job?.id) return null
  const n = job.keywordCount ?? (Array.isArray(job.keywords) ? job.keywords.length : 0)
  const site = job.site || 'US'
  return {
    rowKey: `keyword-${job.id}`,
    rowKind: 'keyword-batch',
    id: job.id,
    name: `关键词自动采集 · ${site} · ${n} 词`,
    platform: 'AMAZON',
    status: job.status,
    totalItems: n,
    successItems: null,
    failedItems: null,
    createdAt: job.createdAt,
    errorMessage: job.errorMessage || '',
    keywords: job.keywords || [],
    site,
    batchId: job.batchId,
    startPage: job.startPage,
    endPage: job.endPage,
    logText: job.errorMessage
      || (job.status === 'COMPLETED' ? '关键词自动采集已完成，可在候选数据查看。' : `状态：${job.status || '—'}`)
  }
}

const jobsTableRows = computed(() => mergeCollectionJobs(
  (keywordJobs.value || []).map(mapKeywordJobRow).filter(Boolean), jobs.value || [], observedBatch.value
))
const filteredJobs = computed(() => jobsTableRows.value.filter(row =>
  jobFilter.value === 'all' ||
  (jobFilter.value === 'active' && ['PENDING', 'CLAIMED', 'RUNNING', 'PAUSED'].includes(row.status)) ||
  (jobFilter.value === 'failed' && (['FAILED', 'CANCELLED'].includes(row.status) || row.failedItems > 0))
))

function upsertKeywordJobLocal(job) {
  if (!job?.id) return
  const list = [...(keywordJobs.value || [])]
  const idx = list.findIndex((item) => item.id === job.id)
  if (idx >= 0) list[idx] = { ...list[idx], ...job }
  else list.unshift(job)
  keywordJobs.value = list
}

const amazonAutoJobTerminal = computed(() =>
  ['COMPLETED', 'FAILED'].includes(amazonAutoJob.value?.status))
const amazonAutoJobAlertType = computed(() => {
  if (!amazonAutoJob.value) return 'info'
  if (amazonAutoJob.value.status === 'FAILED') return 'error'
  if (amazonAutoJob.value.status === 'COMPLETED') return 'success'
  if (amazonAutoJob.value.status === 'PAUSED') return 'warning'
  return 'warning'
})
const amazonAutoJobTitle = computed(() => {
  const job = amazonAutoJob.value
  if (!job) return ''
  const n = Array.isArray(job.keywords) ? job.keywords.length : 0
  if (job.status === 'PENDING') return `自动任务排队中 · ${n} 个关键词`
  if (job.status === 'CLAIMED') return `扩展已认领 · ${n} 个关键词`
  if (job.status === 'RUNNING') return `自动采集进行中 · ${n} 个关键词`
  if (job.status === 'PAUSED') return `自动采集已暂停 · ${n} 个关键词`
  if (job.status === 'COMPLETED') return `自动任务已完成 · ${n} 个关键词`
  if (job.status === 'FAILED') return `自动任务失败 · ${n} 个关键词`
  return `自动任务 · ${job.status}`
})
const amazonAutoJobDescription = computed(() => {
  const job = amazonAutoJob.value
  if (!job) return ''
  if (job.errorMessage) return job.errorMessage
  const range = job.endPage
    ? `第 ${job.startPage}–${job.endPage} 页`
    : `第 ${job.startPage} 页至末页`
  if (job.status === 'PENDING') return `${job.site || 'US'} · ${range}。请保持 Chrome 扩展已自动连接且在线，扩展会自动开搜。`
  if (job.status === 'CLAIMED' || job.status === 'RUNNING') {
    return `${job.site || 'US'} · ${range}。扩展正在搜索；已有 ASIN 只追加搜索词，可用暂停/继续/停止控制。`
  }
  if (job.status === 'PAUSED') {
    return `${job.site || 'US'} · ${range}。已暂停，点下方「继续」恢复。`
  }
  if (job.status === 'COMPLETED') return '可在「候选数据」查看入库结果。'
  return ''
})

function amazonBatchTaskType(status) {
  return ({
    QUEUED: 'info',
    READY: 'primary',
    RUNNING: 'warning',
    PAUSED: 'warning',
    COMPLETED: 'success',
    FAILED: 'danger',
    CANCELLED: 'info'
  })[status] || 'info'
}

function amazonBatchTaskLabel(status) {
  return ({
    QUEUED: '排队',
    LOADING: '加载中',
    READY: '待采集',
    RUNNING: '采集中',
    PAUSED: '已暂停',
    COMPLETED: '完成',
    FAILED: '失败',
    CANCELLED: '已停止'
  })[status] || '等待'
}

let detailPollTimer = null
let ingestWaitTimer = null
let amazonBatchPollTimer = null
let amazonBatchPolling = false
let ingestWaitStartedAt = 0
let ingestWaitBaseline = { total: 0, updatedAt: '' }

const currentProfile = computed(() => {
  return PLATFORM_PROFILES[form.platform] || PLATFORM_PROFILES.AMAZON
})

const queryPlaceholder = computed(() => {
  if (form.platform === 'AMAZON' && form.mode === 'keyword') return '搜索关键词或类目'
  if (form.platform === 'AMAZON' && form.mode === 'link') return '商品/搜索链接、ASIN 或关键词'
  if (form.mode === 'keyword') return '搜索词'
  if (form.mode === 'image') return '图片 URL'
  return '商品链接'
})

const jobLogDialogTitle = computed(() =>
  currentJob.value?.id != null ? `日志 · #${currentJob.value.id}` : '日志'
)

const detailImages = computed(() => {
  const list = rawDetail.value?.imageUrls
  return Array.isArray(list) ? list.filter(Boolean) : []
})

const detailSsAttrs = computed(() => {
  const raw = rawDetail.value?.attrsJson
  if (!raw) return null
  try {
    const obj = typeof raw === 'string' ? JSON.parse(raw) : raw
    return obj && typeof obj === 'object' ? obj : null
  } catch (_) {
    return null
  }
})

const detailHasSellerSpriteData = computed(() => {
  const attrs = detailSsAttrs.value
  if (!attrs) return false
  return Boolean(attrs.sellerSprite
    || (Array.isArray(attrs.ssFields) && attrs.ssFields.length)
    || Object.keys(attrs.ssRawValues || {}).length
    || ['brand', 'sellerName', 'fulfillment', 'sellerCount', 'bsrList', 'sales30dParent',
      'sales30dChild', 'salesRevenue', 'fbaFee', 'variantCount', 'ssPrice', 'primePrice',
      'ssRating', 'ssReviewCount', 'launchDate', 'organicKeywordCount', 'adKeywordCount']
      .some((key) => attrs[key] != null && attrs[key] !== ''))
})

const detailSsStatusText = computed(() => {
  const a = detailSsAttrs.value
  if (!a) return ''
  if (a.ssComplete) return a.ssMessage || '卖家精灵核心参数已齐'
  if (a.sellerSprite || detailHasSellerSpriteData.value) return a.ssMessage || '卖家精灵部分参数已读取'
  const status = a.ssStatus
  if (status === 'login') return a.ssMessage || '卖家精灵未登录，请登录后重抓'
  if (status === 'absent') return a.ssMessage || '未检测到卖家精灵插件'
  if (status === 'timeout') return a.ssMessage || '卖家精灵数据等待超时，请刷新亚马逊页后重抓'
  if (status === 'skipped') return a.ssMessage || '未启用等待卖家精灵'
  if (status === 'miss') return a.ssMessage || '本卡未解析到卖家精灵字段'
  if (status === 'partial') return a.ssMessage || '卖家精灵部分参数已读取'
  // 禁止把页级「数据已就绪」显示在无增强字段的卡上
  if (status === 'ok') return '本卡无卖家精灵增强字段'
  if (a.ssMessage && /已就绪/.test(a.ssMessage) && !a.sellerSprite) {
    return '本卡未解析到卖家精灵字段'
  }
  return a.ssMessage || ''
})

const SS_ATTR_KEYS = [
  'sellerSprite', 'ssComplete', 'ssStatus', 'ssMessage', 'ssFields', 'ssRawValues',
  'brand', 'sellerName', 'sellerCountry', 'fulfillment', 'sellerCount',
  'bsrList', 'sales30dParent', 'sales30dChild', 'sales30dChildText',
  'salesRevenue', 'fbaFee', 'variantCount', 'ssPrice', 'primePrice', 'ssCurrency',
  'ssRating', 'ssReviewCount', 'launchDate', 'launchDays', 'launchLabel',
  'organicKeywordCount', 'organicKeywordPct', 'adKeywordCount', 'adKeywordPct'
]

const detailSsFieldsText = computed(() => {
  const fields = detailSsAttrs.value?.ssFields
  if (!Array.isArray(fields) || !fields.length) return ''
  return fields.join(', ')
})

function modeLabel(mode) {
  return MODE_LABELS[mode] || mode
}

function stopIngestWait() {
  ingestWaiting.value = false
  if (ingestWaitTimer) {
    clearInterval(ingestWaitTimer)
    ingestWaitTimer = null
  }
}

function startIngestWait(mode, asin) {
  stopIngestWait()
  ingestWaitMode.value = mode
  ingestWaiting.value = true
  ingestWaitStartedAt = Date.now()
  ingestWaitBaseline = {
    total: amazonCandidateTotal.value,
    updatedAt: amazonCandidateLatest.value?.updatedAt || ''
  }
  if (mode === 'product') openRawResults()
  else openCandidateResults('')
  ingestWaitTimer = setInterval(async () => {
    try {
      await Promise.all([mode === 'product' ? loadResults() : loadAmazonCandidates(), loadStats()])
    } catch (_) { /* ignore */ }
    const latestUpdatedAt = amazonCandidateLatest.value?.updatedAt || ''
    const changed = mode === 'product'
      ? rawItems.value.some(row => row.platform === 'AMAZON' && row.platformProductId === asin
        && Date.parse(row.directCapturedAt) >= ingestWaitStartedAt)
      : amazonCandidateTotal.value > ingestWaitBaseline.total
      || (!!latestUpdatedAt && latestUpdatedAt !== ingestWaitBaseline.updatedAt)
    const waitLimit = mode === 'search' ? 30 * 60 * 1000 : 3 * 60 * 1000
    const timeout = Date.now() - ingestWaitStartedAt > waitLimit
    if (changed || timeout) {
      stopIngestWait()
      if (changed) {
        void refreshAll()
        ElMessage({
          type: 'success',
          duration: 8000,
          showClose: true,
          message: h('span', null, [
            mode === 'product' ? '已写入标准化清洗。' : '已同步候选数据，可在候选数据模块查看。',
            h(
              'a',
              {
                style: 'margin-left:8px;color:var(--el-color-primary);cursor:pointer;text-decoration:underline',
                onClick: () => router.push(mode === 'product' ? '/clean' : '/candidate-data')
              },
              '去查看'
            )
          ])
        })
      }
    }
  }, 3000)
}

function onPlatformChange(platform) {
  const profile = PLATFORM_PROFILES[platform] || PLATFORM_PROFILES.AMAZON
  form.platform = platform
  form.site = profile.defaultSite || ''
  form.mode = profile.defaultMode
  if (!profile.modes.includes(form.mode)) {
    form.mode = profile.modes[0]
  }
}

function amazonHost(site) {
  return AMAZON_HOSTS[site] || AMAZON_HOSTS.US
}

const ingestWaitDescription = computed(() => {
  if (ingestWaitMode.value === 'search') {
    return waitSellerSprite.value
      ? '请保持亚马逊标签页在前台。插件会逐屏滚动并等待卖家精灵加载，再同步到候选数据。'
      : '请保持亚马逊标签页在前台。未勾选等待卖家精灵，插件将直接抓取 Amazon 原生字段并同步到候选数据。'
  }
  return waitSellerSprite.value
    ? '请保持亚马逊标签页在前台。插件会等待当前商品的卖家精灵参数，再将读取到的字段同步到标准化清洗。'
    : '请保持亚马逊标签页在前台。未勾选等待卖家精灵，插件将直接抓取商品页原生字段并同步到标准化清洗。'
})

function withRgtAuto(url, pageRange = null) {
  try {
    const u = new URL(url)
    u.searchParams.set('rgt_auto', '1')
    u.searchParams.set('rgt_wait_ss', waitSellerSprite.value ? '1' : '0')
    if (pageRange) {
      u.searchParams.set('rgt_start_page', String(pageRange.startPage))
      u.searchParams.set('rgt_end_page', String(pageRange.endPage))
      if (pageRange.startPage > 1) u.searchParams.set('page', String(pageRange.startPage))
      else u.searchParams.delete('page')
    }
    return u.toString()
  } catch (_) {
    const join = String(url).includes('?') ? '&' : '?'
    return `${url}${join}rgt_auto=1&rgt_wait_ss=${waitSellerSprite.value ? '1' : '0'}`
  }
}

function amazonSearchUrl(site, keyword) {
  return withRgtAuto(`https://${amazonHost(site)}/s?k=${encodeURIComponent(keyword)}`, normalizeAmazonPageRange())
}

function normalizeAmazonPageRange() {
  const start = Number.parseInt(amazonPageRange.startPage, 10)
  const end = Number.parseInt(amazonPageRange.endPage, 10)
  const startPage = Number.isFinite(start) ? Math.min(9999, Math.max(1, start)) : 1
  const requestedEnd = Number.isFinite(end) ? Math.min(9999, Math.max(0, end)) : 0
  return { startPage, endPage: requestedEnd > 0 && requestedEnd < startPage ? startPage : requestedEnd }
}

function loadAmazonPageRange() {
  try {
    const saved = JSON.parse(localStorage.getItem('rgtAmazonPageRange') || '{}')
    const startPage = Number.parseInt(saved.startPage, 10)
    const endPage = Number.parseInt(saved.endPage, 10)
    return {
      startPage: Number.isFinite(startPage) ? Math.min(9999, Math.max(1, startPage)) : 1,
      endPage: Number.isFinite(endPage) ? Math.min(9999, Math.max(0, endPage)) : 0
    }
  } catch (_) {
    return { startPage: 1, endPage: 0 }
  }
}

function saveAmazonPageRange() {
  Object.assign(amazonPageRange, normalizeAmazonPageRange())
  try {
    localStorage.setItem('rgtAmazonPageRange', JSON.stringify(amazonPageRange))
  } catch (_) { /* ignore unavailable browser storage */ }
}

function loadWaitSellerSprite() {
  try {
    const raw = localStorage.getItem('rgtWaitSellerSprite')
    if (raw == null || raw === '') return true
    return raw === '1' || raw === 'true'
  } catch (_) {
    return true
  }
}

function saveWaitSellerSprite() {
  try {
    localStorage.setItem('rgtWaitSellerSprite', waitSellerSprite.value ? '1' : '0')
  } catch (_) { /* ignore unavailable browser storage */ }
}

function sendAmazonBatchRequest(message, requestId = crypto.randomUUID()) {
  return new Promise((resolve, reject) => {
    const finish = (error, response) => {
      clearTimeout(timer)
      window.removeEventListener('message', onResponse)
      if (error) reject(error)
      else resolve(response)
    }
    const onResponse = (event) => {
      if (event.source !== window || event.origin !== window.location.origin) return
      const response = event.data
      if (response?.source !== 'RGT_EXT' || response.type !== 'RGT_AMAZON_BATCH_ACK'
          || response.requestId !== requestId) return
      if (response.transportError) {
        finish(new Error('扩展连接已失效，请重新加载扩展并刷新本页'))
      } else if (response.schedulerVersion !== 2) {
        finish(new Error('请在扩展管理页重新加载 RGT 商品抓取 1.7.19，再刷新本页'))
      } else if (!response.ok) {
        finish(new Error(response.error || '扩展请求失败'))
      } else {
        finish(null, response)
      }
    }
    const timer = setTimeout(() => {
      finish(new Error('RGT 扩展未响应，请确认扩展已启用并刷新本页'))
    }, 8000)
    window.addEventListener('message', onResponse)
    window.postMessage({ source: 'RGT_DMS', ...message, requestId }, window.location.origin)
  })
}

async function startAmazonKeywordBatch() {
  const keywords = amazonBatchKeywordList.value
  if (!keywords.length || keywords.length > 100) {
    ElMessage.warning('请输入 1 到 100 个不同关键词')
    return
  }

  amazonBatchStarting.value = true
  const requestId = crypto.randomUUID()
  try {
    const { batch: existing } = await sendAmazonBatchRequest({ type: 'RGT_AMAZON_BATCH_STATUS' })
    if (existing?.status === 'RUNNING' || existing?.status === 'PAUSED') {
      amazonBatch.value = existing
      startAmazonBatchPolling()
      throw new Error(existing.status === 'PAUSED'
        ? '已有批量任务处于暂停，请先继续或停止'
        : '已有关键词批量任务正在运行，请查看页面上的进度')
    }
    let response
    try {
      response = await sendAmazonBatchRequest({
        type: 'RGT_AMAZON_BATCH_START',
        payload: {
          keywords,
          site: form.site || 'US',
          ...normalizeAmazonPageRange(),
          waitSellerSprite: waitSellerSprite.value !== false
        }
      }, requestId)
    } catch (error) {
      const status = await sendAmazonBatchRequest({ type: 'RGT_AMAZON_BATCH_STATUS' }).catch(() => null)
      if (status?.batch?.requestId !== requestId) throw error
      response = status
    }
    amazonBatch.value = response.batch
    amazonBatchDialogVisible.value = false
    startAmazonBatchPolling()
    ElMessage.success(`扩展已接收 ${response.batch.tasks.length} 个关键词`)
  } catch (error) {
    ElMessage.error(error?.message || '批量采集启动失败')
  } finally {
    amazonBatchStarting.value = false
  }
}

async function controlAmazonKeywordBatch(action) {
  amazonBatchControlBusy.value = true
  try {
    const type = action === 'PAUSE'
      ? 'RGT_AMAZON_BATCH_PAUSE'
      : action === 'RESUME'
        ? 'RGT_AMAZON_BATCH_RESUME'
        : 'RGT_AMAZON_BATCH_STOP'
    const response = await sendAmazonBatchRequest({ type })
    amazonBatch.value = response.batch
    amazonBatchStatusError.value = ''
    if (response.batch?.status === 'RUNNING' || response.batch?.status === 'PAUSED') {
      startAmazonBatchPolling()
    } else {
      stopAmazonBatchPolling()
      void refreshAll()
      void pollAmazonAutoJob()
    }
    ElMessage.success(action === 'PAUSE' ? '已暂停批量采集' : action === 'RESUME' ? '已继续批量采集' : '已停止批量采集')
  } catch (error) {
    ElMessage.error(error?.message || '批量控制失败')
  } finally {
    amazonBatchControlBusy.value = false
  }
}

async function submitAmazonKeywordAutoJob() {
  const keywords = amazonBatchKeywordList.value
  if (!keywords.length || keywords.length > 100) {
    ElMessage.warning('请输入 1 到 100 个不同关键词')
    return
  }
  amazonAutoJobSubmitting.value = true
  try {
    const range = normalizeAmazonPageRange()
    const job = await http.post('/extension/amazon-keyword-batches', {
      keywords,
      site: form.site || 'US',
      startPage: range.startPage,
      endPage: range.endPage,
      waitSellerSprite: waitSellerSprite.value !== false
    })
    amazonAutoJob.value = job
    upsertKeywordJobLocal(job)
    amazonBatchDialogVisible.value = false
    activeTab.value = 'jobs'
    startAmazonAutoJobPolling()
    await refreshAll()
    ElMessage.success(`已提交自动任务 #${job.id}，扩展将自动认领采集`)
  } catch (error) {
    // HTTP 层已提示
  } finally {
    amazonAutoJobSubmitting.value = false
  }
}

function stopAmazonAutoJobPolling() {
  if (amazonAutoJobTimer) {
    clearInterval(amazonAutoJobTimer)
    amazonAutoJobTimer = null
  }
}

function startAmazonAutoJobPolling() {
  stopAmazonAutoJobPolling()
  amazonAutoJobTimer = setInterval(() => {
    void pollAmazonAutoJob()
  }, 4000)
  void pollAmazonAutoJob()
}

async function pollAmazonAutoJob() {
  try {
    const currentId = amazonAutoJob.value?.id
    const currentStatus = amazonAutoJob.value?.status
    if (currentId && !['COMPLETED', 'FAILED'].includes(currentStatus)) {
      const job = await http.get(`/extension/amazon-keyword-batches/${currentId}`, { silent: true })
      amazonAutoJob.value = job
      upsertKeywordJobLocal(job)
      if (['COMPLETED', 'FAILED'].includes(job?.status)) {
        stopAmazonAutoJobPolling()
        void refreshAll()
      }
      return
    }
    const active = await http.get('/extension/amazon-keyword-batches/active', { silent: true })
    if (active?.id && !['COMPLETED', 'FAILED'].includes(active.status)) {
      amazonAutoJob.value = active
      upsertKeywordJobLocal(active)
      if (!amazonAutoJobTimer) startAmazonAutoJobPolling()
    }
  } catch (_) { /* ignore */ }
}

async function pollAmazonBatch() {
  if (amazonBatchPolling) return
  amazonBatchPolling = true
  try {
    let { batch } = await sendAmazonBatchRequest({ type: 'RGT_AMAZON_BATCH_STATUS' })
    const savedQueue = readLegacyAmazonBatchQueue()
    if (batch && savedQueue?.batchId === batch.batchId) {
      const keywords = savedQueue.batches.slice(savedQueue.index + 1).flat()
      if (keywords.length) {
        ({ batch } = await sendAmazonBatchRequest({
          type: 'RGT_AMAZON_BATCH_START',
          payload: { resumeBatchId: batch.batchId, keywords }
        }))
      }
      try { localStorage.removeItem('rgtAmazonBatchQueue') } catch (_) { /* unavailable storage */ }
    }
    const dismissed = readDismissedAmazonBatch()
    const oldBatch = amazonBatch.value
    const keepBatch = batch?.status === 'RUNNING'
      || batch?.status === 'PAUSED'
      || batch?.batchId !== dismissed
    if (batch) observedBatch.value = batch
    amazonBatch.value = keepBatch ? batch : null
    amazonBatchStatusError.value = ''
    const ingested = current => current?.tasks?.reduce((count, task) => count + (task.ingestedCount || 0), 0) || 0
    if (ingested(batch) > ingested(oldBatch)
      || (oldBatch?.status === 'RUNNING' && batch?.status !== 'RUNNING')
      || (oldBatch?.status === 'PAUSED' && batch?.status === 'RUNNING')) {
      void refreshAll()
    }
    if (batch?.status === 'RUNNING' || batch?.status === 'PAUSED') startAmazonBatchPolling()
    else stopAmazonBatchPolling()
  } catch (error) {
    if (amazonBatch.value) amazonBatchStatusError.value = error.message
    else stopAmazonBatchPolling()
  } finally {
    amazonBatchPolling = false
  }
}

function startAmazonBatchPolling() {
  if (amazonBatchPollTimer) return
  amazonBatchPollTimer = setInterval(pollAmazonBatch, 2500)
}

function stopAmazonBatchPolling() {
  clearInterval(amazonBatchPollTimer)
  amazonBatchPollTimer = null
}

function readLegacyAmazonBatchQueue() {
  try {
    const queue = JSON.parse(localStorage.getItem('rgtAmazonBatchQueue') || 'null')
    if (Array.isArray(queue?.batches)) return { ...queue, index: Number(queue.index) || 0 }
  } catch (_) { /* unavailable storage */ }
  return null
}

function readDismissedAmazonBatch() {
  try { return localStorage.getItem('rgtAmazonDismissedBatch') } catch (_) { return null }
}

function clearAmazonBatchDisplay() {
  try { localStorage.setItem('rgtAmazonDismissedBatch', amazonBatch.value?.batchId || '') } catch (_) { /* unavailable storage */ }
  amazonBatch.value = null
}

function normalizeGenericHttpUrl(raw) {
  let url
  try {
    url = new URL(raw)
  } catch (_) {
    return null
  }
  if (!/^https?:$/i.test(url.protocol)) return null
  return url.toString()
}

function normalizeAmazonProductUrl(raw) {
  let url
  try {
    url = new URL(raw)
  } catch (_) {
    return null
  }
  if (!/amazon\./i.test(url.hostname)) return null
  const path = url.pathname || ''
  if (!/\/(dp|gp\/product)\//i.test(path)) return null
  return url.toString()
}

function normalizeAmazonSearchUrl(raw) {
  let url
  try {
    url = new URL(raw)
  } catch (_) {
    return null
  }
  if (!/^https?:$/i.test(url.protocol) || !/amazon\./i.test(url.hostname)) return null
  if (!/^\/s(?:\/|$)/i.test(url.pathname)) return null
  return url.toString()
}

function normalize1688OfferUrl(raw) {
  let url
  try {
    url = new URL(raw)
  } catch (_) {
    return null
  }
  if (!/1688\.com/i.test(url.hostname)) return null
  const m = (url.pathname || '').match(/(\d{6,})/)
  if (m) return `https://detail.1688.com/offer/${m[1]}.html`
  return url.toString()
}

function openUrl(url) {
  window.open(url, '_blank', 'noopener')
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

function tryDirectExtensionNotify({ imageUrl, jobId }) {
  if (!hasLocalBridge()) return
  const requestId = `rgt-img-${Date.now()}`
  const payload = {
    source: 'RGT_DMS',
    type: 'RGT_1688_IMAGE_SEARCH',
    imageUrl,
    jobId,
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

async function runCollect() {
  const query = String(form.query || '').trim()
  if (!query) {
    ElMessage.warning(queryPlaceholder.value)
    return
  }

  const profile = currentProfile.value
  if (!profile.modes.includes(form.mode)) {
    form.mode = profile.defaultMode
  }

  collecting.value = true
  try {
    if (form.platform === 'AMAZON') {
      if (form.mode === 'keyword') {
        const site = form.site || profile.defaultSite || 'US'
        const url = amazonSearchUrl(site, query)
        openUrl(url)
        void startIngestWait('search')
        ElMessage.success('已打开搜索页：采集结果将同步到候选数据')
        return
      }
      const amazonSearchUrlInput = normalizeAmazonSearchUrl(query)
      if (amazonSearchUrlInput) {
        openUrl(withRgtAuto(amazonSearchUrlInput, normalizeAmazonPageRange()))
        void startIngestWait('search')
        ElMessage.success('已打开亚马逊搜索页：采集结果将同步到候选数据')
        return
      }
      if (/^[A-Z0-9]{10}$/i.test(query)) {
        const asinUrl = `https://${amazonHost(form.site || profile.defaultSite || 'US')}/dp/${query.toUpperCase()}`
        openUrl(withRgtAuto(asinUrl))
        void startIngestWait('product', query.toUpperCase())
        ElMessage.success('已打开商品页，单抓商品将进入标准化清洗')
        return
      }
      const productUrl = normalizeAmazonProductUrl(query)
      if (!productUrl) {
        if (/^https?:\/\//i.test(query) || /amazon\./i.test(query)) {
          ElMessage.warning('请输入亚马逊商品链接或搜索结果链接')
          return
        }
        const site = form.site || profile.defaultSite || 'US'
        form.mode = 'keyword'
        openUrl(amazonSearchUrl(site, query))
        void startIngestWait('search')
        ElMessage.info('已将纯文本按关键词搜索，采集结果将同步到候选数据')
        return
      }
      openUrl(withRgtAuto(productUrl))
      void startIngestWait('product', new URL(productUrl).pathname.match(/\/(?:dp|gp\/product)\/([a-z0-9]{10})/i)?.[1]?.toUpperCase())
      ElMessage.success('已打开商品页，单抓商品将进入标准化清洗')
      return
    }

    if (form.platform === 'ALIBABA_1688') {
      if (form.mode === 'image') {
        if (!/^https?:\/\//i.test(query)) {
          ElMessage.warning('请输入图片 URL')
          return
        }
        const job = await http.post('/extension/image-search-jobs', { imageUrl: query })
        tryDirectExtensionNotify({ imageUrl: query, jobId: job?.id })
        ElMessage.success('已发送图搜')
        return
      }
      const offerUrl = normalize1688OfferUrl(query)
      if (!offerUrl) {
        ElMessage.warning('请输入有效 1688 链接')
        return
      }
      openUrl(offerUrl)
      ElMessage.success('已打开详情页')
      return
    }

    // 其它平台：链接采集
    if (form.mode === 'link') {
      const url = normalizeGenericHttpUrl(query)
      if (!url) {
        ElMessage.warning('请输入有效链接')
        return
      }
      openUrl(url)
      ElMessage.success('已打开页面')
      return
    }

    ElMessage.warning('当前平台暂不支持该方式')
  } finally {
    collecting.value = false
  }
}

function jobStatusLabel(status) {
  if (['PENDING', 'QUEUED'].includes(status)) return '待执行'
  if (['LOADING', 'READY'].includes(status)) return '准备中'
  if (status === 'CLAIMED') return '认领中'
  if (status === 'RUNNING') return '执行中'
  if (status === 'PAUSED') return '已暂停'
  if (status === 'SUCCESS' || status === 'COMPLETED') return '已完成'
  if (status === 'FAILED') return '失败'
  if (status === 'CANCELLED') return '已取消'
  return status || '—'
}

function jobStatusType(status) {
  if (status === 'PENDING' || status === 'CLAIMED') return 'info'
  if (status === 'RUNNING' || status === 'PAUSED') return 'warning'
  if (status === 'SUCCESS' || status === 'COMPLETED') return 'success'
  if (status === 'FAILED') return 'danger'
  return 'info'
}

function productStatusLabel(status) {
  if (status === 'RAW') return '已抓取·待清洗'
  if (status === 'CLEANING') return '清洗中'
  if (status === 'CLEANED') return '已清洗'
  if (status === 'TAGGED') return '已标注'
  if (status === 'PUBLISHED') return '已发布'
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

function formatCreatedAt(value) {
  if (!value) return '—'
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return String(value)
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

function formatAttrs(attrsJson) {
  if (!attrsJson) return '—'
  try {
    const obj = typeof attrsJson === 'string' ? JSON.parse(attrsJson) : attrsJson
    return JSON.stringify(obj, null, 2)
  } catch (_) {
    return String(attrsJson)
  }
}

function formatSsAttrs(attrsJson) {
  if (!attrsJson) return '—'
  try {
    const obj = typeof attrsJson === 'string' ? JSON.parse(attrsJson) : attrsJson
    if (!obj || typeof obj !== 'object') return '—'
    const ordered = {}
    SS_ATTR_KEYS.forEach((k) => {
      if (Object.prototype.hasOwnProperty.call(obj, k)) ordered[k] = obj[k]
    })
    if (!Object.keys(ordered).length) {
      return '（无卖家精灵字段，请重新采集）'
    }
    return JSON.stringify(ordered, null, 2)
  } catch (_) {
    return String(attrsJson)
  }
}

function formatInt(n) {
  if (n == null || n === '') return '—'
  const num = Number(n)
  if (!Number.isFinite(num)) return String(n)
  return num.toLocaleString('en-US')
}

function formatNullableInt(n) {
  if (n == null || n === '') return '—'
  return formatInt(n)
}

function formatRawSsAttr(attrs, rawKey, formatter = formatNullableInt) {
  const fieldByRawKey = {
    sales30dParent: 'sales30dParent',
    salesRevenue: 'salesRevenue',
    fbaFee: 'fbaFee',
    variantCount: 'variantCount',
    organicKeyword: 'organicKeywordCount',
    adKeyword: 'adKeywordCount'
  }
  const key = fieldByRawKey[rawKey]
  const value = key ? attrs?.[key] : null
  if (value != null) return formatter(value)
  if (rawKey === 'organicKeyword' && attrs?.organicKeywordPct != null) {
    return formatter(attrs.organicKeywordCount, attrs.organicKeywordPct)
  }
  if (rawKey === 'adKeyword' && attrs?.adKeywordPct != null) {
    return formatter(attrs.adKeywordCount, attrs.adKeywordPct)
  }
  return String(attrs?.ssRawValues?.[rawKey] || '').trim() || '—'
}

function formatMoneyAttr(n, currency) {
  if (n == null || n === '') return '—'
  const num = Number(n)
  if (!Number.isFinite(num)) return String(n)
  const cur = (currency || 'USD').trim() || 'USD'
  return `${cur === 'USD' ? '$' : ''}${num.toLocaleString('en-US', { maximumFractionDigits: 2 })}${cur !== 'USD' ? ` ${cur}` : ''}`
}

function formatCountPct(count, pct) {
  if (count == null && pct == null) return '—'
  const c = count != null ? formatInt(count) : '—'
  if (pct == null) return c
  return `${c} (${Number(pct).toFixed(2)}%)`
}

function formatBsrList(list) {
  if (!Array.isArray(list) || !list.length) return '—'
  return list
    .map((row) => {
      const rank = row?.rank != null ? `#${formatInt(row.rank)}` : '#'
      const cat = row?.category || ''
      return cat ? `${rank} in ${cat}` : rank
    })
    .join(' · ')
}

function isTerminal(status) {
  return TERMINAL_STATUSES.has(status)
}

function clearDetailPoll() {
  if (detailPollTimer) {
    clearInterval(detailPollTimer)
    detailPollTimer = null
  }
}

async function loadStats() {
  stats.value = await http.get('/clean/stats', { silent: true })
}
async function loadAmazonCandidates() {
  const data = await http.get('/candidate-data', { params: { platform: 'AMAZON', page: 0, size: 1 }, silent: true })
  amazonCandidateTotal.value = data.total || 0
  amazonCandidateLatest.value = data.items?.[0] || null
  return data
}
async function loadKeywordJobs() {
  const data = await http.get('/extension/amazon-keyword-batches', { params: { page: 0, size: 50 }, silent: true })
  keywordJobs.value = data?.items || []
}
async function loadJobs() {
  const data = await http.get('/crawl/jobs', { params: { page: 0, size: 50 }, silent: true })
  jobs.value = data.items || []
}
async function loadJobsTable() {
  loading.value = true
  try {
    const results = await Promise.allSettled([loadJobs(), loadKeywordJobs()])
    if (results.some(result => result.status === 'rejected')) throw new Error('部分任务同步失败')
  } finally { loading.value = false }
}
async function loadResults() {
  const request = ++rawRequest
  resultsLoading.value = true
  try {
    const params = { status: 'RAW', page: resultFilter.page, size: resultFilter.size }
    if (resultFilter.platform) params.platform = resultFilter.platform
    const jobId = String(resultFilter.jobId || '').trim()
    if (jobId && /^\d+$/.test(jobId)) params.jobId = Number(jobId)
    const key = JSON.stringify(params)
    if (key !== rawQueryKey) { rawItems.value = []; rawError.value = ''; rawQueryKey = key }
    const data = await http.get('/clean/raw', { params, silent: true })
    if (request !== rawRequest) return
    rawItems.value = data.items || []
    resultTotal.value = data.total || 0
    rawError.value = ''
  } catch (error) {
    if (request === rawRequest) rawError.value = 'RAW 数据同步失败，请刷新重试'
    throw error
  } finally { if (request === rawRequest) resultsLoading.value = false }
}
async function loadCandidateResults() {
  const request = ++candidateRequest
  candidateLoading.value = true
  try {
    const params = { platform: 'AMAZON', keyword: candidateKeyword.value || undefined, page: candidatePage.value, size: 20 }
    const key = JSON.stringify(params)
    if (key !== candidateQueryKey) { candidateItems.value = []; candidateError.value = ''; candidateQueryKey = key }
    const data = await http.get('/candidate-data', { params, silent: true })
    if (request !== candidateRequest) return
    candidateItems.value = data.items || []
    candidateTotal.value = data.total || 0
    candidateError.value = ''
  } catch (error) {
    if (request === candidateRequest) candidateError.value = '候选数据同步失败，请刷新重试'
    throw error
  } finally { if (request === candidateRequest) candidateLoading.value = false }
}
function candidateGradeLabel(grade) {
  return ({ QUALIFIED: '审核通过', CONDITIONAL: '待人工复核', DISQUALIFIED: '审核未通过' })[grade] || '待评级'
}
function searchCandidateResults() {
  const keyword = candidateKeywordInput.value.trim()
  if (keyword !== candidateKeyword.value) candidateTotal.value = 0
  candidateKeyword.value = keyword
  candidatePage.value = 0
  void loadCandidateResults().catch(() => {})
}
function onCandidatePageChange(page) {
  candidatePage.value = Math.max(0, page - 1)
  void loadCandidateResults().catch(() => {})
}
function openCandidateResults(keyword = '') {
  activeTab.value = 'results'
  resultSource.value = 'candidate'
  candidateKeywordInput.value = String(keyword || '')
  searchCandidateResults()
  jobLogVisible.value = false
}
function openRawResults() {
  activeTab.value = 'results'
  resultSource.value = 'raw'
  resultFilter.platform = ''
  resultFilter.jobId = ''
  searchRawResults()
}
function searchRawResults() {
  resultFilter.page = 0
  resultTotal.value = 0
  void loadResults().catch(() => {})
}
function goCandidateWorkspace() {
  router.push({ path: '/candidate-data', query: { platform: 'AMAZON', ...(candidateKeyword.value ? { keyword: candidateKeyword.value } : {}) } })
}
function onResultSourceChange() {
  void (resultSource.value === 'candidate' ? loadCandidateResults() : loadResults()).catch(() => {})
}
function refreshAll() {
  if (refreshPromise) return refreshPromise
  refreshPromise = Promise.allSettled([loadJobsTable(), loadStats(), loadAmazonCandidates(),
    resultSource.value === 'candidate' ? loadCandidateResults() : loadResults()]).then(results => {
    syncError.value = results.some(result => result.status === 'rejected')
    if (!syncError.value) lastSyncAt.value = Date.now()
  }).finally(() => { refreshPromise = null })
  return refreshPromise
}
function onTabChange(name) {
  if (name === 'results') onResultSourceChange()
  if (name === 'jobs') void refreshAll()
}

function onResultPageChange(page) {
  resultFilter.page = Math.max(0, page - 1)
  void loadResults().catch(() => {})
}

function filterResultsByJob(job) {
  if (!job?.id) return
  if (job.platform === 'AMAZON' || job.rowKind === 'keyword-batch') {
    const words = job.keywords || []
    if (words.length > 1) { void showJobLog(job); return }
    openCandidateResults(words[0] || '')
    return
  }
  resultFilter.jobId = String(job.id)
  resultFilter.platform = job.platform && job.platform !== 'ALIBABA_1688' ? job.platform : ''
  resultFilter.page = 0
  activeTab.value = 'results'
  resultSource.value = 'raw'
  jobLogVisible.value = false
  void loadResults().catch(() => {})
}

async function refreshJobLog(jobId) {
  if (jobId == null) return
  currentJob.value = await http.get(`/crawl/jobs/${jobId}`)
  jobItems.value = await http.get(`/crawl/jobs/${jobId}/items`)
  if (currentJob.value && isTerminal(currentJob.value.status)) clearDetailPoll()
}

function startDetailPoll(jobId) {
  clearDetailPoll()
  detailPollTimer = setInterval(() => {
    refreshJobLog(jobId).catch(() => {})
  }, POLL_INTERVAL_MS)
}

function viewKeywordCandidates(keyword) {
  router.push({ path: '/candidate-data', query: { platform: 'AMAZON', keyword: keyword.trim() } })
}

async function showJobLog(row) {
  if (['keyword-batch', 'local-batch'].includes(row?.rowKind)) {
    clearDetailPoll()
    jobLogVisible.value = true
    currentJob.value = {
      ...row,
      id: row.id,
      platform: 'AMAZON',
      status: row.status === 'COMPLETED' ? 'SUCCESS' : row.status,
      totalItems: row.totalItems ?? 0,
      successItems: row.successItems,
      failedItems: row.failedItems,
      logText: row.errorMessage || row.logText || `关键词采集任务 #${row.id}`
    }
    jobItems.value = row.taskDetails ? row.taskDetails.map(task => ({ keyword: task.keyword, status: task.status, message: task.error || `已采 ${task.pagesDone ?? 0} 页 · 新增 ${task.ingestedCount ?? 0} 件` })) : (row.keywords || []).map(keyword => ({ keyword, target: keyword, status: null, message: '未保存逐词执行明细' }))
    return
  }
  jobLogVisible.value = true
  await refreshJobLog(row.id)
  if (currentJob.value && !isTerminal(currentJob.value.status)) startDetailPoll(row.id)
}

function onJobLogClosed() {
  clearDetailPoll()
  currentJob.value = null
  jobItems.value = []
}

async function copyLog() {
  const text = currentJob.value?.logText || ''
  if (!text) {
    ElMessage.warning('暂无日志')
    return
  }
  try {
    await navigator.clipboard.writeText(text)
    ElMessage.success('已复制')
  } catch (_) {
    ElMessage.error('复制失败')
  }
}

async function openRawDetail(id) {
  rawDetailVisible.value = true
  rawDetailLoading.value = true
  rawDetail.value = null
  detailCollapse.value = []
  try {
    rawDetail.value = await http.get(`/clean/raw/${id}`)
  } finally {
    rawDetailLoading.value = false
  }
}

function goClean() {
  jobLogVisible.value = false
  rawDetailVisible.value = false
  router.push('/clean')
}

watch(jobsTableRows, rows => {
  if (!jobLogVisible.value || !['keyword-batch', 'local-batch'].includes(currentJob.value?.rowKind)) return
  const updated = rows.find(row => row.rowKey === currentJob.value.rowKey || (row.batchId && row.batchId === currentJob.value.batchId))
  if (updated) void showJobLog(updated)
})

watch(jobLogVisible, (open) => {
  if (!open) clearDetailPoll()
})

onMounted(() => {
  const { researchTerms, researchName: name, ...state } = window.history.state || {}
  if (Array.isArray(researchTerms) && researchTerms.length) {
    researchName.value = name
    amazonBatchKeywords.value = researchTerms.join('\n')
    Object.assign(amazonPageRange, { startPage: 1, endPage: 5 })
    amazonBatchDialogVisible.value = true
    window.history.replaceState(state, '')
  }
  void refreshAll().catch(() => {})
  void pollAmazonBatch()
  void pollAmazonAutoJob()
  syncTimer = setInterval(() => { if (!document.hidden) void refreshAll() }, 10000)
})

onBeforeUnmount(() => {
  clearInterval(syncTimer)
  clearDetailPoll()
  stopIngestWait()
  stopAmazonBatchPolling()
  stopAmazonAutoJobPolling()
})
</script>

<style scoped>
.page-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 14px;
}
.page-title {
  margin: 0;
}
.stats-inline {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.collect-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  padding: 14px 16px;
  margin-bottom: 16px;
  border: 1px solid #e8e0d8;
  border-radius: 12px;
  background: linear-gradient(180deg, #fffdfb 0%, #faf7f4 100%);
}
.amazon-page-settings {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding-top: 10px;
  border-top: 1px solid #eee5de;
  color: #64748b;
  font-size: 12px;
}
.amazon-page-settings-title {
  margin-right: 4px;
  color: #475569;
  font-weight: 600;
}
.amazon-page-settings-label {
  color: #64748b;
}
.amazon-page-settings :deep(.el-input-number) {
  width: 112px;
}
.amazon-page-settings :deep(.el-input-number .el-input__wrapper) {
  box-shadow: 0 0 0 1px #e4ddd5 inset;
}
.amazon-page-settings :deep(.el-input-number.is-focus .el-input__wrapper) {
  box-shadow: 0 0 0 1px #9f1239 inset;
}
.amazon-wait-ss-check {
  margin-left: 8px;
}
.amazon-page-settings-hint {
  margin-left: 4px;
  color: #8a7b70;
}
.amazon-batch-alert {
  margin-bottom: 12px;
}
.job-status-busy,
.job-action-loading {
  color: inherit;
  font-size: 12px;
}
.job-action-loading {
  color: #94a3b8;
}
.amazon-batch-controls {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin: -4px 0 12px;
}
.amazon-batch-tasks {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: -4px 0 12px;
}
.amazon-batch-help {
  margin: 0 0 12px;
  color: #64748b;
  line-height: 1.6;
}
.amazon-batch-count {
  margin: 8px 0 0;
  color: #64748b;
  font-size: 12px;
  text-align: right;
}
.ingest-wait-alert {
  margin-bottom: 12px;
}
.ss-status-line {
  margin: 0 0 8px;
  font-size: 13px;
  color: #9f1239;
  font-weight: 600;
}
.ss-fields-line {
  margin: 0 0 10px;
  font-size: 12px;
  color: #64748b;
}
.seg {
  display: inline-flex;
  padding: 3px;
  border-radius: 10px;
  background: #f1ece7;
  border: 1px solid #e4ddd5;
}
.seg-btn {
  appearance: none;
  border: 0;
  background: transparent;
  color: #64748b;
  font-size: 13px;
  font-weight: 600;
  line-height: 1;
  padding: 8px 14px;
  border-radius: 8px;
  cursor: pointer;
  transition: all 0.15s ease;
}
.seg-btn.active {
  background: #fff;
  color: #9f1239;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.08);
}
.platform-select {
  width: 132px;
}
.platform-select :deep(.el-select__wrapper) {
  box-shadow: 0 0 0 1px #e4ddd5 inset;
}
.platform-select :deep(.el-select__wrapper.is-focused) {
  box-shadow: 0 0 0 1px #9f1239 inset;
}
.site-select {
  width: 120px;
}
.mode-select {
  width: 110px;
}
.query-input {
  flex: 1;
  min-width: 220px;
}
.collect-btn {
  min-width: 88px;
}
.collect-tabs {
  margin-top: 4px;
}
.result-filters {
  margin-bottom: 12px;
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  align-items: center;
}
.result-hint {
  color: #64748b;
  font-size: 12px;
  margin-right: auto;
}
.muted {
  color: #94a3b8;
}
.link {
  color: #b91c1c;
  text-decoration: none;
}
.link:hover {
  text-decoration: underline;
}
.pager {
  margin-top: 12px;
  display: flex;
  justify-content: flex-end;
}
.log-summary {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-bottom: 10px;
}
.summary-counts {
  color: #64748b;
  font-size: 13px;
}
.log {
  max-height: 240px;
  overflow: auto;
  background: #0f172a;
  color: #e2e8f0;
  padding: 12px;
  border-radius: 8px;
  font-size: 12px;
}
.detail-body {
  min-height: 200px;
}
.detail-layout {
  display: grid;
  grid-template-columns: minmax(260px, 360px) 1fr;
  gap: 20px;
}
.detail-media {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.detail-main {
  width: 100%;
  height: 320px;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  background: #fff;
}
.detail-thumbs {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.thumb {
  width: 56px;
  height: 56px;
  border-radius: 6px;
  border: 1px solid #e2e8f0;
}
.img-count {
  color: #64748b;
  font-size: 12px;
}
.detail-title {
  margin: 0 0 12px;
  font-size: 18px;
  line-height: 1.4;
  color: #0f172a;
}
.kv-grid {
  display: grid;
  gap: 8px 16px;
}
.kv-grid--2 {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
.kv-row {
  display: grid;
  grid-template-columns: 72px 1fr;
  gap: 8px;
  align-items: start;
  min-width: 0;
}
.kv-row--full {
  grid-column: 1 / -1;
}
.kv-label {
  color: #64748b;
  font-size: 13px;
}
.kv-value {
  color: #0f172a;
  font-size: 13px;
  word-break: break-word;
}
.copy-section {
  margin-top: 16px;
}
.copy-section-title {
  font-weight: 600;
  margin-bottom: 6px;
  color: #334155;
}
.copy-block {
  margin: 0;
  padding: 10px 12px;
  background: #f8fafc;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  white-space: pre-wrap;
  word-break: break-word;
  font-size: 12px;
  max-height: 220px;
  overflow: auto;
}
.detail-collapse {
  margin-top: 12px;
}
@media (max-width: 960px) {
  .detail-layout {
    grid-template-columns: 1fr;
  }
  .collect-bar {
    align-items: stretch;
  }
  .query-input {
    min-width: 100%;
  }
}
/* Compact collection workspace: keep the search form and status above the data. */
.collection-workbench { --work-accent: #b42338; --work-border: #e4e8ee; padding: 9px 12px; }
.collection-workbench .page-head { margin-bottom: 8px; gap: 12px; flex-wrap: wrap; min-height: 28px; }
.collection-workbench .page-title { font-size: 18px; color: #15243b; letter-spacing: -.2px; white-space: nowrap; }
.head-actions, .overview-grid { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.overview-grid { margin-left: auto; }
.head-actions :deep(.el-button + .el-button), .collect-input-row :deep(.el-button + .el-button), .amazon-batch-controls :deep(.el-button + .el-button) { margin-left: 0; }
.overview-card { display: inline-flex; align-items: center; gap: 7px; white-space: nowrap; padding: 3px 9px; border: 1px solid var(--work-border); border-radius: 6px; background: #f8fafc; color: #475569; }
button.overview-card { cursor: pointer; font: inherit; line-height: 1.2; }
button.overview-card:hover, button.overview-card:focus-visible { border-color: var(--work-accent); outline: 1px solid var(--work-accent); }
.overview-card span { font-size: 12px; font-weight: 500; }
.overview-card strong { font-size: 15px; color: #15243b; font-variant-numeric: tabular-nums; }
.collection-workbench .collect-bar { display: block; background: #fff; border: 1px solid var(--work-border); padding: 7px 9px; border-radius: 8px; margin-bottom: 7px; }
.collect-input-row { display: flex; flex-wrap: wrap; align-items: center; gap: 7px; }
.collect-input-row .platform-select { width: 108px; }
.collect-input-row .site-select { width: 100px; }
.collect-input-row .query-input { min-width: 180px; }
.collect-input-row .collect-btn { min-width: 64px; }
.collect-input-row .seg { padding: 2px; border-radius: 6px; }
.collect-input-row .seg-btn { padding: 4px 10px; border-radius: 4px; font-size: 12px; line-height: 16px; }
.collection-workbench .amazon-page-settings { margin-top: 5px; padding-top: 5px; border-color: var(--work-border); gap: 6px 12px; }
.page-range-row { display:flex; flex-wrap:wrap; align-items:center; gap:5px; }
.amazon-page-settings :deep(.el-input-number) { width: 82px; }
.mode-choice { display:flex; flex-wrap:wrap; align-items:center; gap:4px; }
.mode-choice button { display:inline-flex; align-items:center; gap:5px; cursor:pointer; white-space:nowrap; padding:4px 8px; border:1px solid var(--work-border); background:#fff; border-radius:5px; color:#334155; line-height:16px; }
.mode-choice button.selected { border-color:var(--work-accent); background:#fff6f7; color:var(--work-accent); }
.mode-choice button:focus-visible { outline:2px solid var(--work-accent); outline-offset:1px; }
.mode-choice strong { font-size:12px; font-weight:600; }
.mode-choice small { font-size:11px; color:#64748b; }
.settings-note { margin:0 0 0 auto; color:#64748b; font-size:11px; line-height:1.4; }
.batch-workbench { border:1px solid var(--work-border); background:#fff; border-radius:8px; padding:7px 9px; margin-bottom:7px; }
.batch-heading, .batch-caption, .amazon-batch-controls { display:flex; flex-wrap:wrap; align-items:center; gap:6px; }
.batch-heading { justify-content:space-between; }
.batch-caption { min-width:0; }
.batch-caption h3 { font-size:13px; font-weight:650; margin:0; color:#15243b; white-space:nowrap; }
.batch-caption :deep(.el-tag) { white-space:normal; height:auto; min-height:20px; max-width:100%; }
.batch-meter { flex:1; min-width:140px; max-width:320px; }
.amazon-batch-controls { margin:0; }
.batch-message { color:#64748b; font-size:12px; line-height:1.4; overflow-wrap:anywhere; margin:3px 0 5px; }
.batch-message--error { color:#b42338; }
.batch-message--warning { color:#92400e; }
.raw-error { font-size:11px; color:#b42338; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; margin-top:2px; }
.collection-workbench :deep(.el-table th.el-table__cell) { background:#f7f9fc; color:#475569; font-weight:600; }
.collection-workbench :deep(.el-table td.el-table__cell), .collection-workbench :deep(.el-table th.el-table__cell) { padding:4px 0; }
.batch-workbench :deep(.el-table .cell) { line-height:19px; }
.collection-workbench .amazon-batch-alert, .collection-workbench .ingest-wait-alert { margin-bottom:7px; }
.collection-workbench :deep(.el-alert) { padding:6px 9px; }
.collection-workbench :deep(.el-alert__description) { margin-top:2px; }
.collection-workbench .collect-tabs { margin-top:0; --el-tabs-header-height:32px; }
.collect-tabs :deep(.el-tabs__header) { margin-bottom:7px; }
.collect-tabs :deep(.el-tabs__item) { font-weight:600; font-size:13px; }
.collection-workbench .result-filters { margin-bottom:6px; gap:6px; }
.collection-workbench .pager { margin-top:6px; }
@media(max-width: 900px) {
  .overview-grid { margin-left:0; }
  .head-actions { margin-left:auto; }
  .settings-note { margin-left:0; }
}
@media(max-width: 600px) {
  .collection-workbench { padding:8px; }
  .collection-workbench .page-head { gap:6px; }
  .overview-grid { order:3; width:100%; }
  .collect-input-row .query-input { flex-basis:100%; min-width:0; }
  .batch-meter { max-width:none; }
  .batch-heading { align-items:flex-start; }
  .batch-caption { flex-basis:100%; }
  .batch-caption :deep(.el-tag) { max-width:100%; }
}
 .result-switch { display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:6px; margin-bottom:7px; }
.sync-caption { color:#64748b; font-size:12px; margin:4px 0; }
.sync-error { color:#b42338; font-size:12px; margin:4px 0; }
.keyword-links { display:flex; flex-wrap:wrap; align-items:center; gap:2px 8px; max-height:52px; overflow:auto; }
.keyword-links :deep(.el-button + .el-button) { margin-left:0; }
.keyword-links :deep(.el-button) { max-width:100%; white-space:normal; height:auto; padding:0; }
</style>
