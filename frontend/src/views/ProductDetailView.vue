<template>
  <div class="page-card">
    <ProductDetailPanel v-if="productId" :product-id="productId" />
  </div>
</template>

<script setup>
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import ProductDetailPanel from '../components/ProductDetailPanel.vue'

const route = useRoute()
const productId = computed(() => route.params.id)
</script>
