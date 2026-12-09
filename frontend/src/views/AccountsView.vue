<template>
  <div class="page-card">
    <h2 class="page-title">平台账号 / 代理 / 限速</h2>
    <div class="toolbar">
      <el-select v-model="form.platform" style="width:140px">
        <el-option v-for="p in platforms" :key="p" :label="p" :value="p" />
      </el-select>
      <el-input v-model="form.name" placeholder="账号名称" style="width:180px" />
      <el-input v-model="form.proxyUrl" placeholder="代理 URL" style="width:220px" />
      <el-input-number v-model="form.rateLimitMs" :min="0" :step="100" />
      <el-switch v-model="form.mockMode" active-text="Mock" inactive-text="Live" />
      <el-button type="primary" @click="create">新增账号</el-button>
    </div>
    <el-input v-model="form.credentialsJson" type="textarea" :rows="3" placeholder='凭据 JSON，例如 {"endpoint":"...","accessToken":"..."}' style="margin-bottom:12px" />

    <el-table :data="accounts" stripe>
      <el-table-column prop="id" label="ID" width="70" />
      <el-table-column prop="platform" label="平台" width="100" />
      <el-table-column prop="name" label="名称" />
      <el-table-column prop="proxyUrl" label="代理" min-width="160" show-overflow-tooltip />
      <el-table-column prop="rateLimitMs" label="限速ms" width="100" />
      <el-table-column prop="mockMode" label="Mock" width="90">
        <template #default="{ row }">{{ row.mockMode ? '是' : '否' }}</template>
      </el-table-column>
      <el-table-column prop="enabled" label="启用" width="80">
        <template #default="{ row }">{{ row.enabled ? '是' : '否' }}</template>
      </el-table-column>
    </el-table>
  </div>
</template>

<script setup>
import { onMounted, reactive, ref } from 'vue'
import http from '../api/http'
import { ElMessage } from 'element-plus'

const platforms = ['AMAZON', 'TEMU', 'BOL', 'FRUUGO', 'CD', 'ALIBABA_1688']
const accounts = ref([])
const form = reactive({
  platform: 'AMAZON',
  name: '',
  proxyUrl: '',
  rateLimitMs: 500,
  mockMode: true,
  enabled: true,
  credentialsJson: '{"mode":"mock"}'
})

async function load() {
  accounts.value = await http.get('/meta/accounts')
}

async function create() {
  await http.post('/meta/accounts', form)
  ElMessage.success('账号已保存')
  load()
}

onMounted(load)
</script>
