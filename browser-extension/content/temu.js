(function () {
  const BTN_ID = 'rgt-crawl-btn'

  function isProductPage() {
    const href = location.href.toLowerCase()
    const path = location.pathname.toLowerCase()
    return path.includes('goods') || href.includes('goods_id=') || path.includes('-g-') || path.includes('/product')
  }

  function ensureButton() {
    if (!isProductPage()) {
      const old = document.getElementById(BTN_ID)
      if (old) old.remove()
      return
    }
    if (document.getElementById(BTN_ID)) return

    const btn = document.createElement('button')
    btn.id = BTN_ID
    btn.type = 'button'
    btn.textContent = '抓取数据'
    btn.title = 'TEMU 抓取即将支持'
    btn.addEventListener('click', () => {
      btn.textContent = '即将支持'
      btn.classList.add('rgt-err')
      setTimeout(() => {
        btn.textContent = '抓取数据'
        btn.classList.remove('rgt-err')
      }, 1800)
    })
    document.documentElement.appendChild(btn)
  }

  ensureButton()
  let last = location.href
  setInterval(() => {
    if (location.href !== last) {
      last = location.href
      ensureButton()
    }
  }, 800)
})()
