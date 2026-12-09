const STORAGE_KEY = 'rgt_ai_match_settings'
const MIGRATE_FLAG = 'rgt_ai_match_settings_v2'

/** paste_send first: prompt should land in Cursor chat. */
export const AI_MATCH_MODES = [
  {
    value: 'paste_send',
    label: '模拟粘贴并发送',
    desc: '要在 Cursor 对话里看到提示词请用此模式：聚焦窗口后 Ctrl+V / Enter（Windows，可能不稳）'
  },
  {
    value: 'clipboard',
    label: '仅复制提示词',
    desc: '只复制到剪贴板，自行粘贴到 Cursor 对话运行'
  },
  {
    value: 'sdk_auto',
    label: '后台自动跑（Cursor SDK）',
    desc: '不进聊天框；本机 Agent.prompt 后台跑，需环境变量 CURSOR_API_KEY'
  }
]

const DEFAULTS = {
  mode: 'paste_send'
}

function persist(settings) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(settings))
  return settings
}

/**
 * One-time: old clipboard / sdk_auto → paste_send so「发给 Cursor」进 Agent 输入框。
 */
function migrateOnce(parsed) {
  try {
    if (localStorage.getItem(MIGRATE_FLAG) === '1') {
      return parsed
    }
    const mode = parsed?.mode
    if (mode === 'clipboard' || mode === 'sdk_auto' || !mode) {
      const next = { mode: 'paste_send' }
      persist(next)
      localStorage.setItem(MIGRATE_FLAG, '1')
      return next
    }
    localStorage.setItem(MIGRATE_FLAG, '1')
    return parsed
  } catch {
    return { mode: 'paste_send' }
  }
}

export function loadSettings() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) {
      const next = { ...DEFAULTS }
      try {
        persist(next)
        localStorage.setItem(MIGRATE_FLAG, '1')
      } catch {
        /* ignore */
      }
      return next
    }
    const parsed = JSON.parse(raw)
    const migrated = migrateOnce(parsed && typeof parsed === 'object' ? parsed : {})
    const mode = ['clipboard', 'sdk_auto', 'paste_send'].includes(migrated?.mode)
      ? migrated.mode
      : DEFAULTS.mode
    return { mode }
  } catch {
    return { ...DEFAULTS }
  }
}

export function saveSettings(partial) {
  const next = { ...loadSettings(), ...partial }
  if (!['clipboard', 'sdk_auto', 'paste_send'].includes(next.mode)) {
    next.mode = DEFAULTS.mode
  }
  try {
    localStorage.setItem(MIGRATE_FLAG, '1')
  } catch {
    /* ignore */
  }
  return persist(next)
}
