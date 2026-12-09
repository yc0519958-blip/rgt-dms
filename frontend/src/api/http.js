import axios from 'axios'
import { useAuthStore } from '../stores/auth'
import { ElMessage } from 'element-plus'

const http = axios.create({
  baseURL: '/api',
  timeout: 60000
})

http.interceptors.request.use((config) => {
  const auth = useAuthStore()
  if (auth.token) {
    config.headers.Authorization = `Bearer ${auth.token}`
  }
  return config
})

http.interceptors.response.use(
  (resp) => {
    const body = resp.data
    const silent = resp.config?.silent
    if (body && typeof body.success === 'boolean') {
      if (!body.success) {
        if (!silent) ElMessage.error(body.message || '请求失败')
        return Promise.reject(new Error(body.message || '请求失败'))
      }
      return body.data
    }
    return body
  },
  (err) => {
    const status = err.response?.status
    const bodyMsg = err.response?.data?.message
    const silent = err.config?.silent
    if (status === 401 || status === 403) {
      const auth = useAuthStore()
      auth.logout()
      const msg = bodyMsg || '登录已失效，请重新登录'
      ElMessage.error(msg)
      if (!location.pathname.startsWith('/login')) {
        location.href = '/login'
      }
      return Promise.reject(err)
    }
    if (!silent) ElMessage.error(bodyMsg || err.message || '网络错误')
    return Promise.reject(err)
  }
)

export default http
