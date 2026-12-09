<template>
  <div class="login-page">
    <div class="login-panel">
      <img src="/rgt-logo.jpg" alt="RGT" class="logo" />
      <h1>RGT</h1>
      <p>产品数据管理系统</p>
      <el-form :model="form" @submit.prevent="onSubmit">
        <el-form-item>
          <el-input v-model="form.username" placeholder="用户名" size="large" />
        </el-form-item>
        <el-form-item>
          <el-input v-model="form.password" type="password" placeholder="密码" size="large" show-password />
        </el-form-item>
        <el-button type="primary" size="large" style="width:100%" :loading="loading" @click="onSubmit">登录</el-button>
      </el-form>
      <div class="hint">默认账号 admin / admin123</div>
    </div>
  </div>
</template>

<script setup>
import { reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useAuthStore } from '../stores/auth'
import { defaultHomePath } from '../config/modules'
import { ElMessage } from 'element-plus'

const router = useRouter()
const auth = useAuthStore()
const loading = ref(false)
const form = reactive({ username: 'admin', password: 'admin123' })

async function onSubmit() {
  loading.value = true
  try {
    await auth.login(form)
    ElMessage.success('登录成功')
    router.push(defaultHomePath)
  } finally {
    loading.value = false
  }
}
</script>

<style scoped>
.login-page {
  min-height: 100vh;
  display: grid;
  place-items: center;
  background:
    linear-gradient(135deg, rgba(142, 27, 27, 0.94), rgba(229, 57, 53, 0.82)),
    url('/rgt-logo.jpg') center/cover;
}
.login-panel {
  width: min(420px, 92vw);
  background: rgba(255,255,255,0.97);
  border-radius: 16px;
  padding: 28px 28px 20px;
  text-align: center;
  box-shadow: 0 20px 50px rgba(142, 27, 27, 0.28);
}
.logo { width: 72px; height: 72px; border-radius: 14px; object-fit: cover; }
h1 { margin: 10px 0 0; color: #c62828; letter-spacing: 2px; font-size: 36px; }
p { margin: 4px 0 20px; color: #7a5f5f; }
.hint { margin-top: 14px; color: #a88888; font-size: 12px; }
</style>
