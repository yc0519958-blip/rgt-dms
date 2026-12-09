<template>
  <div class="page-card">
    <h2 class="page-title">类目 / 标签</h2>
    <el-row :gutter="16">
      <el-col :span="12">
        <h3>类目树</h3>
        <div class="toolbar">
          <el-input v-model="catForm.name" placeholder="类目名称" style="width:160px" />
          <el-input v-model="catForm.code" placeholder="编码" style="width:120px" />
          <el-input-number v-model="catForm.parentId" placeholder="父ID" />
          <el-button type="primary" @click="createCategory">新增</el-button>
        </div>
        <el-table :data="categories" height="420">
          <el-table-column prop="id" label="ID" width="70" />
          <el-table-column prop="path" label="路径" />
          <el-table-column prop="code" label="编码" width="120" />
        </el-table>
      </el-col>
      <el-col :span="12">
        <h3>标签</h3>
        <div class="toolbar">
          <el-input v-model="tagForm.name" placeholder="标签名" style="width:160px" />
          <el-color-picker v-model="tagForm.color" />
          <el-button type="primary" @click="createTag">新增</el-button>
        </div>
        <el-table :data="tags" height="180">
          <el-table-column prop="id" label="ID" width="70" />
          <el-table-column prop="name" label="名称" />
          <el-table-column prop="color" label="颜色" width="100" />
        </el-table>

        <h3 style="margin-top:18px">归类规则</h3>
        <div class="toolbar">
          <el-input v-model="ruleForm.keyword" placeholder="关键词" style="width:140px" />
          <el-input-number v-model="ruleForm.categoryId" placeholder="类目ID" />
          <el-input-number v-model="ruleForm.priority" :min="1" />
          <el-button type="primary" @click="createRule">新增规则</el-button>
        </div>
        <el-table :data="rules" height="180">
          <el-table-column prop="id" label="ID" width="70" />
          <el-table-column prop="keyword" label="关键词" />
          <el-table-column prop="categoryId" label="类目ID" width="90" />
          <el-table-column prop="priority" label="优先级" width="90" />
        </el-table>
      </el-col>
    </el-row>
  </div>
</template>

<script setup>
import { onMounted, reactive, ref } from 'vue'
import http from '../api/http'
import { ElMessage } from 'element-plus'

const categories = ref([])
const tags = ref([])
const rules = ref([])
const catForm = reactive({ name: '', code: '', parentId: null })
const tagForm = reactive({ name: '', color: '#2A9D8F' })
const ruleForm = reactive({ keyword: '', categoryId: null, priority: 100 })

async function load() {
  const [c, t, r] = await Promise.all([
    http.get('/meta/categories'),
    http.get('/meta/tags'),
    http.get('/meta/category-rules')
  ])
  categories.value = c
  tags.value = t
  rules.value = r
}

async function createCategory() {
  await http.post('/meta/categories', catForm)
  ElMessage.success('类目已创建')
  load()
}

async function createTag() {
  await http.post('/meta/tags', tagForm)
  ElMessage.success('标签已创建')
  load()
}

async function createRule() {
  await http.post('/meta/category-rules', ruleForm)
  ElMessage.success('规则已创建')
  load()
}

onMounted(load)
</script>
