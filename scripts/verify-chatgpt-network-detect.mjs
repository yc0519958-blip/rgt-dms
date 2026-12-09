/** Smoke-check network unreachable detection strings (no browser). */
const pageRe =
  /无法访问此网站|this site can['’]?t be reached|意外终止了连接|err_connection_|err_name_not_resolved|err_tunnel|err_timed_out|err_proxy|err_ssl|err_cert|err_network_changed|dns_probe/i

function isChatgptNetworkErrorTab(tab) {
  const url = String(tab?.url || tab?.pendingUrl || '')
  const title = String(tab?.title || '')
  if (/^chrome-error:\/\//i.test(url) || /chromewebdata/i.test(url)) return true
  return /无法访问此网站|This site can['’]?t be reached|ERR_CONNECTION_|ERR_NAME_NOT_RESOLVED|ERR_TUNNEL|ERR_TIMED_OUT|ERR_PROXY|ERR_SSL|ERR_CERT|DNS_PROBE/i.test(
    title
  )
}

const cases = [
  ['page zh', pageRe.test('无法访问此网站。chatgpt.com 意外终止了连接。err_connection_closed'.toLowerCase()), true],
  ['page en', pageRe.test("this site can't be reached".toLowerCase()), true],
  ['tab chrome-error', isChatgptNetworkErrorTab({ url: 'chrome-error://chromewebdata/' }), true],
  ['tab title', isChatgptNetworkErrorTab({ url: 'https://chatgpt.com/', title: 'ERR_CONNECTION_CLOSED' }), true],
  ['tab ok', isChatgptNetworkErrorTab({ url: 'https://chatgpt.com/', title: 'ChatGPT' }), false],
  [
    'autorun pause msg',
    /网络不可达|ERR_CONNECTION_|chrome-error|代理\/VPN/i.test(
      'ChatGPT 网络不可达，请检查代理/VPN 后继续选品'
    ),
    true
  ]
]

let fail = 0
for (const [name, got, want] of cases) {
  const ok = got === want
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`)
  if (!ok) fail++
}
console.log(`---\n汇总: ${cases.length - fail} PASS / ${fail} FAIL`)
process.exit(fail ? 1 : 0)
