import {createServer} from 'node:http'
import {spawn} from 'node:child_process'
import {readFile} from 'node:fs/promises'
import {loadEnv} from 'vite'

const api=loadEnv(process.argv.includes('--dev')?'development':'production',process.cwd(),'APP_').APP_API_BASEURL?.replace(/\/+$/,'')
if(!api)throw new Error('Не задан APP_API_BASEURL')
const host = '127.0.0.1:5173'
const sessions = new Map()
const requestApi=(path,options)=>fetch(api+path,{
  ...options,headers:{Accept:'application/json',...options.headers},
  redirect:'error',signal:AbortSignal.timeout(10000)
})

function setToken(res,token){
  res.setHeader('Set-Cookie',`site_token=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${token?2592000:0}`)
}
const address = (user,pass,n) =>
  `rtsp://${encodeURIComponent(user)}:${encodeURIComponent(pass)}@10.10.10.51:554/user=${encodeURIComponent(user)}_password=${encodeURIComponent(pass)}_channel=1_stream=${n}.sdp`

function input(url) {
  return ['-hide_banner','-nostdin','-rtsp_transport','tcp','-analyzeduration','1500000','-i',url]
}

function inspect(url) {
  return new Promise(resolve => {
    const proc = spawn('ffmpeg',[...input(url),'-frames:v','1','-f','null','-'],{windowsHide:true})
    const timer = setTimeout(()=>proc.kill(),12000)
    let log = ''
    proc.stderr.on('data',data=>log+=data)
    proc.on('error',()=>resolve({error:'Не удалось запустить FFmpeg'}))
    proc.on('close',code=>{
      clearTimeout(timer)
      const size = log.match(/Video:.*?\b(\d{2,5})x(\d{2,5})\b/)
      if (code !== 0 || !size) return resolve({error:/401 Unauthorized/i.test(log)
        ? 'Камера отклонила логин или пароль' : 'Поток недоступен. Проверьте подключение к камере.'})
      resolve({size:size[1]+' × '+size[2],audio:/Stream #.*Audio:/.test(log)})
    })
  })
}

function broadcast(url,res) {
  const proc = spawn('ffmpeg',[...input(url),'-map','0:v:0','-map','0:a:0?',
    '-c:v','libx264','-preset','ultrafast','-tune','zerolatency','-pix_fmt','yuv420p',
    '-crf','21','-g','20','-c:a','aac','-ar','48000','-b:a','96k',
    '-f','mp4','-movflags','empty_moov+default_base_moof+frag_keyframe','-frag_duration','250000','pipe:1'
  ],{windowsHide:true,stdio:['ignore','pipe','ignore']})
  res.setHeader('Content-Type','video/mp4')
  const timer = setTimeout(()=>proc.kill(),15000)
  proc.stdout.once('data',()=>clearTimeout(timer))
  proc.stdout.pipe(res)
  proc.on('error',()=>res.destroy())
  res.on('close',()=>{clearTimeout(timer);proc.kill()})
}

const server = createServer(async(req,res)=>{
  res.setHeader('Cache-Control','no-store')
  res.setHeader('Cross-Origin-Resource-Policy','same-origin')
  res.setHeader('X-Frame-Options','DENY')
  const fail = status=>{res.writeHead(status);res.end()}
  if(req.headers.host!==host || (req.headers.origin && req.headers.origin!=='http://'+host)) return fail(403)
  const path = req.url.split('?')[0]
  const json = data=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(data))}
  try {
    const saved=decodeURIComponent(req.headers.cookie?.match(/(?:^|;\s*)site_token=([^;]+)/)?.[1]||'')
    const signingIn=path==='/session'&&req.method==='POST'
    const token=signingIn?req.headers.authorization?.match(/^Bearer (\S+)$/)?.[1]:saved
    const clear=()=>{sessions.delete(token);setToken(res,'')}
    if(path==='/logout' && req.method==='POST'){clear();return json({})}
    if(path==='/session'||path==='/camera/login'||/^\/video\/[01]$/.test(path)){
      const unauthorized=()=>path==='/session'&&!signingIn?json({authorized:false}):fail(401)
      if(!token)return unauthorized()
      const check=await requestApi('/app',{headers:{Authorization:'Bearer '+token}})
      if([401,403].includes(check.status)){if(!signingIn)clear();return unauthorized()}
      if(!check.ok||!await check.json())return fail(502)
      if(signingIn){
        sessions.delete(saved)
        setToken(res,token)
        return json({authorized:true})
      }
      const session=sessions.get(token)
      if(path==='/session')return json({authorized:true,streams:session?.streams})
      if(path.startsWith('/video/')){
        const n=Number(path.at(-1))
        if(!session?.streams[n])return fail(401)
        return broadcast(session.urls[n],res)
      }
    }
    if(path==='/camera/login' && req.method==='POST' && req.headers['content-type']?.split(';')[0]==='application/json'){
      let body=''
      req.setEncoding('utf8')
      for await(const part of req){body+=part;if(body.length>2048)return fail(413)}
      let credentials
      try{credentials=JSON.parse(body)}catch{return fail(400)}
      if(!credentials)return fail(400)
      const {user,pass}=credentials
      if(typeof user!=='string'||!user||typeof pass!=='string')return fail(400)
      const urls=[0,1].map(n=>address(user,pass,n))
      const main=await inspect(urls[0])
      if(main.error)return json(main)
      const sub=await inspect(urls[1])
      const streams=sub.error?[main]:[main,sub]
      const session={urls,streams}
      sessions.set(token,session)
      setTimeout(()=>{if(sessions.get(token)===session)sessions.delete(token)},86400000).unref()
      return json({streams})
    }
    if(vite) return vite.middlewares(req,res,()=>fail(404))
    const file=path==='/'?'/index.html':path
    if(!/^\/(index\.html|assets\/[\w.-]+\.(js|css))$/.test(file))return fail(404)
    res.setHeader('Content-Type',({'html':'text/html','js':'text/javascript','css':'text/css'})[file.split('.').pop()]+'; charset=utf-8')
    res.end(await readFile('dist'+file))
  } catch {fail(502)}
})

const vite = process.argv.includes('--dev')
  ? await (await import('vite')).createServer({
      server: {middlewareMode:true, hmr:{server}},
      appType:'mpa'
    })
  : null

server.listen(5173,'127.0.0.1',()=>console.log('http://'+host))
