import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import http from '../api/http'

export const useAuthStore = defineStore('auth', () => {
  const token = ref(localStorage.getItem('rgt_token') || '')
  const username = ref(localStorage.getItem('rgt_username') || '')
  const displayName = ref(localStorage.getItem('rgt_displayName') || '')
  const role = ref(localStorage.getItem('rgt_role') || '')

  const isLoggedIn = computed(() => !!token.value)

  async function login(form) {
    const data = await http.post('/auth/login', form)
    token.value = data.token
    username.value = data.username
    displayName.value = data.displayName
    role.value = data.role
    localStorage.setItem('rgt_token', data.token)
    localStorage.setItem('rgt_username', data.username)
    localStorage.setItem('rgt_displayName', data.displayName || '')
    localStorage.setItem('rgt_role', data.role)
  }

  function logout() {
    token.value = ''
    username.value = ''
    displayName.value = ''
    role.value = ''
    localStorage.removeItem('rgt_token')
    localStorage.removeItem('rgt_username')
    localStorage.removeItem('rgt_displayName')
    localStorage.removeItem('rgt_role')
  }

  return { token, username, displayName, role, isLoggedIn, login, logout }
})
