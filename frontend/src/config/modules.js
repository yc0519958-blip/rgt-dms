/**
 * 系统模块唯一配置源。
 * 顶栏用 menuTree（可含 children 大模块）；路由用扁平 modules。
 */
const productManage = {
  path: 'products',
  title: '产品管理',
  component: () => import('../views/ProductsView.vue'),
  menu: true
}

const product1688 = {
  path: 'products-1688',
  title: '1688管理',
  component: () => import('../views/ProductsView.vue'),
  menu: true,
  platformScope: 'ALIBABA_1688'
}

const productDetail = {
  path: 'products/:id',
  title: '商品详情',
  component: () => import('../views/ProductDetailView.vue'),
  menu: false
}

const planner = { path: "planner", title: "选品中心", component: () => import("../views/PlannerView.vue"), menu: true }

const analysis = { path: 'operations', title: '经营分析', component: () => import('../views/OperationsView.vue'), menu: true }

const marketResearch = {
  path: 'market-research',
  title: '市场选品',
  component: () => import('../views/MarketResearchView.vue'),
  menu: true
}

const crawl = {
  path: 'crawl',
  title: '平台采集',
  component: () => import('../views/CrawlView.vue'),
  menu: true
}

const clean = {
  path: 'clean',
  title: '标准化清洗',
  component: () => import('../views/CleanView.vue'),
  menu: true
}

const candidateData = {
  path: 'candidate-data',
  title: '候选数据',
  component: () => import('../views/CandidateDataView.vue'),
  menu: true
}

const categories = {
  path: 'categories',
  title: '类目标签',
  component: () => import('../views/CategoriesView.vue'),
  menu: true
}

const accounts = {
  path: 'accounts',
  title: '平台账号',
  component: () => import('../views/AccountsView.vue'),
  menu: true
}

/** 顶栏菜单树：有 children 的为下拉大模块；产品/1688 为数据管理下的两个小模块 */
export const menuTree = [
  {
    key: 'data-mgmt',
    title: '数据管理',
    children: [productManage, product1688]
  },
  planner,
  analysis,
  marketResearch,
  crawl,
  {
    key: 'clean-data',
    title: '清洗数据',
    children: [clean, candidateData]
  },
  categories,
  accounts
]

/** 扁平路由列表（含不在菜单中的详情页） */
export const modules = [
  productManage,
  product1688,
  productDetail,
  planner,
  analysis,
  marketResearch,
  crawl,
  clean,
  candidateData,
  categories,
  accounts
]

export const menuModules = modules.filter((m) => m.menu)

export const defaultHomePath = '/planner'
