<template>
  <el-container class="layout">
    <el-header class="topbar" height="64px">
      <div class="topbar-decor" aria-hidden="true">
        <span class="decor-glow"></span>
        <svg class="decor-network" viewBox="0 0 420 64" preserveAspectRatio="xMaxYMid meet">
          <g fill="none" stroke="rgba(232,208,150,0.42)" stroke-width="1">
            <path d="M40 46 L92 22 L148 34 L198 14 L248 30 L302 18 L352 36 L392 20" />
            <path d="M92 22 L118 48 L168 40 L214 52 L268 38 L318 50 L366 28" />
            <path d="M148 34 L168 40 L198 14 L214 52" />
            <path d="M248 30 L268 38 L302 18 L318 50 L352 36" />
          </g>
          <g fill="rgba(255,245,220,0.9)">
            <circle cx="40" cy="46" r="2.2" />
            <circle cx="92" cy="22" r="2.6" />
            <circle cx="118" cy="48" r="1.8" />
            <circle cx="148" cy="34" r="2.4" />
            <circle cx="168" cy="40" r="1.8" />
            <circle cx="198" cy="14" r="2.8" />
            <circle cx="214" cy="52" r="1.8" />
            <circle cx="248" cy="30" r="2.4" />
            <circle cx="268" cy="38" r="1.8" />
            <circle cx="302" cy="18" r="2.6" />
            <circle cx="318" cy="50" r="1.8" />
            <circle cx="352" cy="36" r="2.4" />
            <circle cx="366" cy="28" r="1.8" />
            <circle cx="392" cy="20" r="2.2" />
          </g>
          <g fill="none" stroke="rgba(232,208,150,0.55)" stroke-width="1">
            <circle cx="198" cy="14" r="4.5" />
            <circle cx="302" cy="18" r="4.2" />
            <circle cx="92" cy="22" r="3.8" />
          </g>
        </svg>
        <span class="decor-gold-line"></span>
      </div>

      <div class="brand" @click="router.push(defaultHomePath)">
        <img src="/rgt-logo.jpg" alt="RGT" class="logo" />
        <div class="brand-text">
          <div class="brand-name">RGT</div>
          <div class="brand-sub">产品数据管理</div>
        </div>
      </div>

      <el-menu
        :default-active="activeMenu"
        mode="horizontal"
        router
        class="top-menu"
        background-color="transparent"
        :ellipsis="true"
      >
        <template v-for="item in menuTree" :key="item.key || item.path">
          <el-sub-menu v-if="item.children?.length" :index="'group-' + (item.key || item.title)">
            <template #title>{{ item.title }}</template>
            <el-menu-item
              v-for="child in item.children"
              :key="child.path"
              :index="'/' + child.path"
            >
              {{ child.title }}
            </el-menu-item>
          </el-sub-menu>
          <el-menu-item v-else :index="'/' + item.path">
            {{ item.title }}
          </el-menu-item>
        </template>
      </el-menu>

      <div class="header-right">
        <span class="user">{{ auth.displayName || auth.username }}（{{ auth.role }}）</span>
        <el-button class="logout-btn" @click="onLogout">退出</el-button>
      </div>
    </el-header>

    <el-main class="main">
      <nav v-if="inSelection" class="selection-nav" aria-label="选品中心">
        <router-link to="/planner">自动选品</router-link>
        <router-link to="/market-research">调查记录</router-link>
        <router-link to="/operations">经营分析</router-link>
      </nav>
      <router-view />
    </el-main>
  </el-container>
</template>

<script setup>
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useAuthStore } from '../stores/auth'
import { defaultHomePath, menuTree } from '../config/modules'

const route = useRoute()
const router = useRouter()
const auth = useAuthStore()

const inSelection = computed(() => ['/planner','/operations','/market-research'].includes(route.path))
const activeMenu = computed(() => {
  if (inSelection.value) return '/planner'
  if (route.path === '/products-1688' || route.path.startsWith('/products-1688/')) {
    return '/products-1688'
  }
  if (route.path.startsWith('/products')) return '/products'
  if (route.path.startsWith('/clean')) return '/clean'
  const leaf = route.path.replace(/^\//, '').split('/')[0]
  return leaf ? '/' + leaf : route.path
})

function onLogout() {
  auth.logout()
  router.push('/login')
}
</script>

<style scoped>
.selection-nav{display:flex;gap:6px;max-width:1520px;margin:0 auto 14px;flex-wrap:wrap}
.selection-nav a{display:inline-block;padding:9px 14px;border-radius:9px;font-size:14px;font-weight:600;color:#475f5b;text-decoration:none}
.selection-nav a.router-link-active{color:white;background:#12634e}
.selection-nav a:not(.router-link-active):hover{background:#e3f3ec}
@media(max-width:480px){.selection-nav a{padding:8px}}
.layout {
  min-height: 100vh;
  flex-direction: column;
}

.topbar {
  position: relative;
  overflow: hidden;
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 0 18px;
  background: linear-gradient(105deg, #8e1b1b 0%, #c62828 52%, #e53935 100%);
  color: #fff;
  border-bottom: 1px solid rgba(212, 184, 122, 0.42);
  box-shadow:
    0 1px 0 rgba(255, 245, 230, 0.18) inset,
    0 3px 14px rgba(140, 24, 24, 0.26);
  z-index: 20;
}

/* 轻噪点，保持通透 */
.topbar::before {
  content: "";
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 0;
  opacity: 0.12;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='120' height='120'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='120' height='120' filter='url(%23n)' opacity='0.5'/%3E%3C/svg%3E");
  background-size: 120px 120px;
  mix-blend-mode: soft-light;
}

/* 轻玻璃高光 */
.topbar::after {
  content: "";
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 0;
  background:
    linear-gradient(180deg, rgba(255, 255, 255, 0.18) 0%, rgba(255, 255, 255, 0.05) 12%, transparent 42%),
    radial-gradient(640px 120px at 12% -40%, rgba(255, 245, 230, 0.2), transparent 60%);
}

.topbar-decor {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 0;
  overflow: hidden;
}

.decor-glow {
  position: absolute;
  right: -20px;
  top: -40px;
  width: 260px;
  height: 140px;
  border-radius: 50%;
  background: radial-gradient(circle, rgba(255, 245, 220, 0.16), transparent 68%);
  opacity: 0.85;
}

/* 右侧节点连线网络（无六边形） */
.decor-network {
  position: absolute;
  right: 8px;
  top: 0;
  height: 64px;
  width: min(42vw, 420px);
  opacity: 0.9;
  mask-image: linear-gradient(90deg, transparent 0%, rgba(0, 0, 0, 0.35) 18%, #000 42%, #000 100%);
}

.decor-gold-line {
  position: absolute;
  right: 48px;
  top: 8px;
  width: 140px;
  height: 1px;
  transform: rotate(-14deg);
  background: linear-gradient(
    90deg,
    transparent 0%,
    rgba(212, 184, 122, 0.2) 20%,
    rgba(232, 208, 150, 0.75) 50%,
    rgba(212, 184, 122, 0.2) 80%,
    transparent 100%
  );
  box-shadow: 0 0 8px rgba(212, 184, 122, 0.3);
}

.brand {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: 10px;
  cursor: pointer;
  flex-shrink: 0;
}

.logo {
  width: 40px;
  height: 40px;
  border-radius: 10px;
  object-fit: cover;
  background: #fff;
  box-shadow:
    0 0 0 1px rgba(212, 184, 122, 0.5),
    0 4px 10px rgba(0, 0, 0, 0.16);
}

.brand-name {
  font-size: 20px;
  font-weight: 800;
  letter-spacing: 1px;
  line-height: 1.1;
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.18);
}

.brand-sub {
  font-size: 12px;
  opacity: 0.9;
  color: rgba(255, 240, 220, 0.92);
}

.top-menu {
  position: relative;
  z-index: 1;
  flex: 1;
  border-bottom: none !important;
  min-width: 0;
}

.top-menu > :deep(.el-menu-item),
.top-menu > :deep(.el-sub-menu) > .el-sub-menu__title {
  border-bottom: none !important;
  font-weight: 600;
  margin: 0 2px;
  border-radius: 8px;
  height: 40px;
  line-height: 40px;
  color: #ffe8e8 !important;
}

.top-menu > :deep(.el-menu-item:hover),
.top-menu > :deep(.el-sub-menu) > .el-sub-menu__title:hover {
  background: rgba(255, 255, 255, 0.14) !important;
  color: #fff !important;
}

.top-menu > :deep(.el-menu-item.is-active),
.top-menu > :deep(.el-sub-menu.is-active) > .el-sub-menu__title {
  background: rgba(255, 245, 230, 0.18) !important;
  color: #fff !important;
  box-shadow:
    inset 0 0 0 1px rgba(212, 184, 122, 0.5),
    inset 0 1px 0 rgba(255, 255, 255, 0.18);
  backdrop-filter: blur(6px);
}

.header-right {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: 12px;
  flex-shrink: 0;
}

.user {
  font-size: 13px;
  opacity: 0.94;
  color: rgba(255, 245, 230, 0.95);
  text-shadow: 0 1px 1px rgba(0, 0, 0, 0.14);
}

.logout-btn {
  --el-button-bg-color: rgba(255, 245, 230, 0.12);
  --el-button-border-color: rgba(212, 184, 122, 0.58);
  --el-button-text-color: #fff8ec;
  --el-button-hover-bg-color: rgba(255, 245, 230, 0.22);
  --el-button-hover-border-color: rgba(232, 208, 150, 0.95);
  --el-button-hover-text-color: #fff;
  backdrop-filter: blur(8px);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.18),
    0 2px 8px rgba(0, 0, 0, 0.1);
}

.main {
  padding: 18px;
}
@media (max-width: 680px) {
  .header-right .user { display: none }
  .main { padding: 10px }
}
</style>

<!-- 下拉弹出层 teleport 到 body，需非 scoped -->
<style>
.el-menu--horizontal .el-menu--popup,
.el-popper.is-light .el-menu--popup {
  background: #ffffff !important;
  border: 1px solid #f0dede !important;
  border-radius: 12px !important;
  box-shadow: 0 12px 32px rgba(90, 18, 18, 0.16) !important;
  padding: 6px !important;
  min-width: 168px;
}

.el-menu--horizontal .el-menu--popup .el-menu-item,
.el-popper.is-light .el-menu--popup .el-menu-item {
  color: #6b1f1f !important;
  font-weight: 600 !important;
  border-radius: 8px !important;
  height: 40px !important;
  line-height: 40px !important;
  margin: 2px 0 !important;
  background: transparent !important;
}

.el-menu--horizontal .el-menu--popup .el-menu-item:hover,
.el-menu--horizontal .el-menu--popup .el-menu-item:focus,
.el-popper.is-light .el-menu--popup .el-menu-item:hover,
.el-popper.is-light .el-menu--popup .el-menu-item:focus {
  background: #fdecec !important;
  color: #c62828 !important;
}

.el-menu--horizontal .el-menu--popup .el-menu-item.is-active,
.el-popper.is-light .el-menu--popup .el-menu-item.is-active {
  background: #fdecec !important;
  color: #c62828 !important;
}
</style>
