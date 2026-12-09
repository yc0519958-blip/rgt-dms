import { createRouter, createWebHistory } from 'vue-router'
import { useAuthStore } from '../stores/auth'
import { defaultHomePath, modules } from '../config/modules'

const routes = [
  { path: '/login', component: () => import('../views/LoginView.vue'), meta: { public: true } },
  {
    path: '/',
    component: () => import('../layouts/MainLayout.vue'),
    redirect: defaultHomePath,
    children: modules.map((m) => ({
      path: m.path,
      name: m.path,
      component: m.component,
      meta: {
        title: m.title,
        menu: m.menu,
        platformScope: m.platformScope || null
      }
    }))
  }
]

const router = createRouter({
  history: createWebHistory(),
  routes
})

router.beforeEach((to) => {
  const auth = useAuthStore()
  if (!to.meta.public && !auth.isLoggedIn) {
    return '/login'
  }
  if (to.path === '/login' && auth.isLoggedIn) {
    return defaultHomePath
  }
})

export default router
