<template>
  <router-view />
</template>

<script setup>
import { watch, onUnmounted } from 'vue'
import { useAuthStore } from './stores/auth'
import { connectExtension,linkState } from './extensionLink'
const auth=useAuthStore()
const check=()=>connectExtension(auth)
watch(()=>auth.username,()=>{linkState.value='checking';check()},{immediate:true})
const timer=setInterval(()=>{if(linkState.value!=='connected' || !document.hidden)check()},30000)
window.addEventListener('focus',check)
onUnmounted(()=>{clearInterval(timer);window.removeEventListener('focus',check)})
</script>
