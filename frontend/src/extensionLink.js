// Fixed by the extension manifest public key, independent of its unpacked directory.
const extensionId = 'fabipmnoblblkjfanmjbheodgjfgaoif'
import { ref } from 'vue'
import http from './api/http'

export const linkState = ref('checking')
export const messages = {
  checking:'正在检测本机扩展…',
  absent:'等待本机 RGT 扩展 1.9.0 或更高版本',
  offline:'连接暂不可用，系统会自动重试',
  connected:'已自动连接 · 正常更新无需重新授权',
  blocked:'设备已撤销或过期，需要重新授权',
  other:'扩展已关联其他账号，请先核对当前控制台账号'
}

function send(message) {
  return new Promise((resolve,reject)=>{
    const runtime = globalThis.chrome?.runtime
    if (!runtime?.sendMessage) return resolve({state:'absent'})
    const timer = setTimeout(()=>reject(Error('timeout')),12000)
    runtime.sendMessage(extensionId,message,reply=>{
      clearTimeout(timer)
      resolve(runtime.lastError || !reply?.state ? {state:'absent'} : reply)
    })
  })
}

export async function wakeDesk() {
  return send({type:'RGT_DESK_WAKE'})
}

let pending
export function connectExtension(auth, renew=false) {
  if (pending) return pending
  if (!auth.isLoggedIn || window.top!==window || !['http://127.0.0.1:5173','http://localhost:5173'].includes(location.origin)) return
  const username=auth.username
  const active=()=>auth.isLoggedIn && auth.username===username
  const connect=async()=>{
    if(!active()) return
    const status=await send({type:'RGT_DEVICE_STATUS',username})
    if(!active()) return
    if(status.state!=='new' && !(renew && status.state==='blocked')) {
      linkState.value=status.state
      return
    }
    // The app owns the signed-in request. Only a one-use grant goes to the pinned extension.
    const {code}=await http.post('/devices',{}, {silent:true,timeout:8000})
    if(!active()) return
    const result=await send({type:'RGT_DEVICE_CONNECT',code,username,renew})
    linkState.value=result.state
  }
  pending=(navigator.locks ? navigator.locks.request('rgt-device',connect) : connect())
    .catch(()=>{linkState.value='offline'})
    .finally(()=>{pending=null})
  return pending
}
