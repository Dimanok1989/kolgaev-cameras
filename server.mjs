import {createServer} from 'node:http'
import {readFile} from 'node:fs/promises'
import {Readable} from 'node:stream'
import {pipeline} from 'node:stream/promises'
import {loadEnv} from 'vite'

const dev = process.argv.includes('--dev')
const env = loadEnv(dev?'development':'production',process.cwd(),'APP_')
const api = env.APP_API_BASEURL?.replace(/\/+$/,'')
if(!api)throw new Error('Не задан APP_API_BASEURL')
const cameras = new URL(api+'/cameras').pathname
const port = Number(env.APP_PORT || 5173)
const host = '127.0.0.1:'+port
const origin = new URL(env.APP_ORIGIN || 'http://'+host)

function clearSession(res){
  res.setHeader('Set-Cookie',[
    'site_token=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0',
    'camera_access=; Secure; HttpOnly; SameSite=Strict; Path='+cameras+'/; Max-Age=0'
  ])
}

const server = createServer(async(req,res)=>{
  res.setHeader('Cache-Control','no-store')
  res.setHeader('Cross-Origin-Resource-Policy','same-origin')
  res.setHeader('X-Frame-Options','DENY')
  const fail = status=>{res.writeHead(status);res.end()}
  if(![host,origin.host].includes(req.headers.host) || (req.headers.origin && req.headers.origin!==origin.origin)) return fail(403)
  const path = req.url.split('?')[0]
  const controller = new AbortController()
  res.once('close',()=>controller.abort())
  const requestApi = (url,options,video=false)=>fetch(url,{
    redirect:'error',...options,
    signal:video?controller.signal:AbortSignal.any([controller.signal,AbortSignal.timeout(15000)])
  })
  try {
    const cookie = req.headers.cookie || ''
    const token = decodeURIComponent(cookie.match(/(?:^|;\s*)site_token=([^;]+)/)?.[1]||'')
    const headers = {Accept:'application/json',Authorization:'Bearer '+token}
    if(path==='/session' && req.method==='POST'){
      const value = req.headers.authorization?.match(/^Bearer (\S+)$/)?.[1]
      if(!value)return fail(401)
      const check = await requestApi(api+'/app',{headers:{...headers,Authorization:'Bearer '+value}})
      await check.body?.cancel()
      if(!check.ok)return fail(check.status)
      const secure = origin.protocol==='https:'?'; Secure':''
      res.setHeader('Set-Cookie','site_token='+encodeURIComponent(value)+'; HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000'+secure)
      return res.end()
    }
    if(path==='/logout' && req.method==='POST'){
      if(token){
        const result = await requestApi(api+'/auth/logout',{method:'DELETE',headers})
        await result.body?.cancel()
        if(!result.ok && result.status!==401)return fail(result.status)
      }
      clearSession(res)
      return res.end()
    }
    const video = path.startsWith(cameras+'/') && /^\/\d+\/video\/(main|sub)$/.test(path.slice(cameras.length))
    if(req.method==='GET' && (path===cameras || video)){
      if(!token)return fail(401)
      const access = cookie.match(/(?:^|;\s*)(camera_access=[^;]+)/)?.[1]
      const upstream = await requestApi(api+'/cameras'+req.url.slice(cameras.length),{
        headers:video?{
          ...headers,
          Accept:'application/json, video/mp4',
          ...(access && {Cookie:access})
        }:headers
      },video)
      if(!upstream.ok){
        const requestId = upstream.headers.get('x-request-id')
        if(requestId)res.setHeader('X-Request-Id',requestId)
        console.error(new Date().toISOString(),'Camera API GET',path,'HTTP',upstream.status,
          video?'camera_access='+(access?'present':'missing'):'',
          requestId?'request_id='+requestId:'')
      }
      if(!video && upstream.status===401)clearSession(res)
      for(const name of ['content-type','retry-after']){
        const value = upstream.headers.get(name)
        if(value)res.setHeader(name,value)
      }
      for(const value of upstream.headers.getSetCookie()){
        if(value.startsWith('camera_access='))res.appendHeader('Set-Cookie',value.replace(/;\s*domain=[^;]*/i,''))
      }
      res.setHeader('X-Accel-Buffering','no')
      res.writeHead(upstream.status)
      if(!upstream.body)return res.end()
      return await pipeline(Readable.fromWeb(upstream.body),res)
    }
    if(vite) return vite.middlewares(req,res,()=>fail(404))
    const file=path==='/'?'/index.html':path
    if(!/^\/(index\.html|assets\/[\w.-]+\.(js|css))$/.test(file))return fail(404)
    res.setHeader('Content-Type',({'html':'text/html','js':'text/javascript','css':'text/css'})[file.split('.').pop()]+'; charset=utf-8')
    res.end(await readFile('dist'+file))
  } catch {
    if(res.headersSent || res.destroyed)return res.destroy()
    fail(502)
  }
})

const vite = dev
  ? await (await import('vite')).createServer({
      server: {middlewareMode:true, hmr:{server}},
      appType:'mpa'
    })
  : null

server.listen(port,'127.0.0.1',()=>console.log('http://'+host))
