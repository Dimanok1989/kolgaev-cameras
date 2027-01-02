import React,{useEffect,useEffectEvent,useRef,useState} from 'react'
import {createRoot} from 'react-dom/client'
import {Aperture,Cctv,Clock3,Maximize,Minimize,Volume2,VolumeX,LogOut,RefreshCw,LockKeyhole,ArrowRight,LoaderCircle,Settings} from 'lucide-react'
import './style.css'

const api=import.meta.env.APP_API_BASEURL.replace(/\/+$/,'')

function Clock(){
  const [now,set]=useState(new Date())
  useEffect(()=>{const t=setInterval(()=>set(new Date()),1000);return ()=>clearInterval(t)},[])
  return <aside><span>{now.toLocaleDateString('ru-RU',{day:'numeric',month:'long',year:'numeric'})}</span><Clock3 size={16}/>{now.toLocaleTimeString('ru-RU')}</aside>
}

const listPath=new URL(api+'/cameras').pathname

function streamName(stream,key){
  return stream.name?.trim()||key
}

function StreamPicker({camera,profile,onSelect}){
  const [open,setOpen]=useState(false)
  const picker=useRef(null)
  const trigger=useRef(null)
  useEffect(()=>{
    if(!open)return
    function dismiss(event){
      if(!picker.current?.contains(event.target))setOpen(false)
    }
    document.addEventListener('pointerdown',dismiss)
    document.addEventListener('focusin',dismiss)
    return ()=>{
      document.removeEventListener('pointerdown',dismiss)
      document.removeEventListener('focusin',dismiss)
    }
  },[open])
  function close(){
    setOpen(false)
    trigger.current.focus()
  }
  return <div className="quality" ref={picker} onKeyDown={event=>{
    if(open&&event.key==='Escape'){
      event.preventDefault()
      close()
    }
  }}>
    <button ref={trigger} title="Выбор потока" aria-expanded={open}
      aria-label={camera.name+' · '+streamName(camera.streams[profile],profile)+' · '+camera.streams[profile].height+'p'} onClick={()=>setOpen(!open)}>
      <Settings/><span aria-hidden="true">{camera.streams[profile].height}p</span>
    </button>
    {open&&<div className="streams">
      {Object.entries(camera.streams).map(([key,stream])=>{
        return stream&&<button key={key} aria-pressed={key===profile} onClick={()=>{
          close()
          onSelect(key)
        }}>
          <i/>{streamName(stream,key)}<small>{stream.width} × {stream.height}</small>
        </button>
      })}
    </div>}
  </div>
}

function Camera({camera}){
  const storageKey='camera.stream.'+camera.id
  const [profile,choose]=useState(()=>{
    try{
      const saved=localStorage.getItem(storageKey)
      if(saved&&Object.hasOwn(camera.streams,saved)&&camera.streams[saved])return saved
    }catch{
      // Browser privacy settings can block storage.
    }
    return camera.streams.sub?'sub':'main'
  })
  const [muted,mute]=useState(true)
  const [status,setStatus]=useState('Подключение')
  const [attempt,retry]=useState(0)
  const [profileBeforeFullscreen,saveProfile]=useState(null)
  const full=profileBeforeFullscreen!==null
  const player=useRef(null)
  const stream=camera.streams[profile]
  const change=useEffectEvent(()=>{
    const entering=document.fullscreenElement===player.current
    if(entering===full)return
    const {main,sub}=camera.streams
    const best=sub&&sub.width*sub.height>main.width*main.height?'sub':'main'
    const next=entering?best:profileBeforeFullscreen
    saveProfile(entering?profile:null)
    if(next!==profile)reconnect(next)
  })
  useEffect(()=>{
    document.addEventListener('fullscreenchange',change)
    return ()=>document.removeEventListener('fullscreenchange',change)
  },[])
  function selectStream(next){
    try{
      localStorage.setItem(storageKey,next)
    }catch{
      // Keep switching available even when storage is disabled or full.
    }
    if(full)saveProfile(next)
    if(next!==profile)reconnect(next)
  }
  function reconnect(next){
    choose(next)
    mute(true)
    setStatus('Подключение')
    retry(n=>n+1)
  }
  function toggleFullscreen(){
    if(document.fullscreenElement===player.current)document.exitFullscreen()
    else player.current.requestFullscreen()
  }
  const failed=status==='Нет видео'
  const loading=status==='Подключение'||status==='Загрузка'
  return <article ref={player}>
    <section>
      <Cctv size={22}/>
      <h2>{camera.name}</h2>
      <div className={'badge '+(status==='В эфире'?'green':'')}><i/>{status}</div>
    </section>
    <div className="screen">
      <video key={attempt} src={stream.url} autoPlay playsInline muted={muted||!stream.audio}
        onDoubleClick={toggleFullscreen}
        onVolumeChange={e=>mute(e.currentTarget.muted)}
        onPlaying={()=>setStatus('В эфире')} onWaiting={()=>setStatus('Загрузка')}
        onPause={e=>{if(!e.currentTarget.error&&!e.currentTarget.ended)setStatus('Пауза')}}
        onEnded={()=>setStatus('Нет видео')} onError={()=>setStatus('Нет видео')}/>
      {loading&&<div className="overlay stream-loader" role="status">
        <div className="lens" aria-hidden="true"><Aperture size={28}/></div>
        {status==='Подключение'?'Подключение к камере…':'Загрузка видео…'}
      </div>}
      {failed&&<div className="overlay"><button onClick={()=>reconnect(profile)}><RefreshCw/>Повторить</button></div>}
    </div>
    <footer>
      <button disabled={!stream.audio} onClick={()=>mute(!muted)} title={!stream.audio?'Нет аудио':muted?'Включить звук':'Выключить звук'}>
        {muted||!stream.audio?<VolumeX/>:<Volume2/>}
      </button>
      <StreamPicker camera={camera} profile={profile} onSelect={selectStream}/>
      <button title={full?'Выйти из полноэкранного режима':'Во весь экран'} onClick={toggleFullscreen}>{full?<Minimize/>:<Maximize/>}</button>
    </footer>
  </article>
}

function App(){
  const [authorized,authorize]=useState(true)
  const [items,setItems]=useState(null)
  const [error,warn]=useState('')
  const [busy,wait]=useState(false)
  const [revision,refresh]=useState(0)
  const [delay,setDelay]=useState(0)
  useEffect(()=>{
    if(!delay)return
    const timer=setTimeout(()=>setDelay(delay-1),1000)
    return ()=>clearTimeout(timer)
  },[delay])
  useEffect(()=>{
    if(!authorized||busy)return
    const controller=new AbortController()
    setItems(null)
    warn('')
    async function load(){
      const response=await fetch(listPath,{headers:{Accept:'application/json'},credentials:'same-origin',cache:'no-store',signal:controller.signal})
      if(response.status===401){
        authorize(false)
        if(revision)warn('Войдите снова')
        return
      }
      if(response.status===403)return warn('Нет доступа к камерам')
      if(response.status===429){
        const after=response.headers.get('Retry-After')
        const seconds=Number(after)||Math.ceil((Date.parse(after)-Date.now())/1000)
        setDelay(Math.max(1,seconds||30))
        return warn('Слишком много запросов')
      }
      if(!response.ok)throw new Error()
      const {data}=await response.json()
      if(!Array.isArray(data))throw new Error()
      if(!controller.signal.aborted)setItems(data)
    }
    load().catch(()=>{if(!controller.signal.aborted)warn('Не удалось загрузить камеры')})
    return ()=>controller.abort()
  },[authorized,busy,revision])

  async function login(e){
    e.preventDefault()
    const credentials=Object.fromEntries(new FormData(e.currentTarget))
    wait(true);warn('')
    try{
      const response=await fetch(api+'/auth/login',{method:'POST',headers:{Accept:'application/json','Content-Type':'application/json'},
        body:JSON.stringify(credentials),redirect:'error',signal:AbortSignal.timeout(15000)})
      const data=await response.json().catch(()=>null)
      if(!response.ok){
        warn([401,403,422].includes(response.status)?data?.message||'Неверный логин или пароль':response.status===429?'Слишком много попыток. Попробуйте позже':`Ошибка входа (HTTP ${response.status})`)
        return
      }
      const token=data?.token??data?.data?.token??data?.access_token??data?.data?.access_token
      if(typeof token!=='string'||!token.trim()){warn('API не вернул токен входа');return}
      const session=await fetch('/session',{method:'POST',headers:{Authorization:'Bearer '+token}})
      if(!session.ok){warn(`Не удалось подтвердить сессию (HTTP ${session.status})`);return}
      authorize(true)
      refresh(n=>n+1)
    }catch{warn('Сервер недоступен')}
    finally{wait(false)}
  }
  async function logout(){
    setItems(null)
    warn('')
    wait(true)
    try{
      const response=await fetch('/logout',{method:'POST'})
      if(!response.ok)throw new Error()
      authorize(false)
      warn('')
      setDelay(0)
    }catch{
      window.alert('Не удалось выйти. Попробуйте ещё раз.')
      refresh(n=>n+1)
    }finally{wait(false)}
  }
  return <>
    <header><nav><strong><Aperture size={29}/>Обзор</strong><Clock/></nav></header>
    {!authorized?<main className="signin">
      <form onSubmit={login}>
        <LockKeyhole className="lock" size={26}/>
        <h1>Вход на сайт</h1>
        <label>Логин<input name="login" required autoComplete="username" placeholder="Имя пользователя"/></label>
        <label>Пароль<input name="password" type="password" required autoComplete="current-password" placeholder="Пароль"/></label>
        {error&&<p role="alert">{error}</p>}
        <button disabled={busy}>Войти {busy?<LoaderCircle className="spin"/>:<ArrowRight/>}</button>
      </form>
    </main>:<main>
      <section>
        <div className="camera"><Cctv size={26}/></div>
        <h1>Камеры</h1>
        <button className="refresh" title="Обновить список" disabled={busy||(!items&&!error)||delay>0} onClick={()=>refresh(n=>n+1)}>
          <RefreshCw/>{delay>0?delay+' с':'Обновить'}
        </button>
        <button disabled={busy} title="Выйти" onClick={logout}><LogOut/></button>
      </section>
      {error?<p role="alert">{error}</p>:!items?<div className="loading"><LoaderCircle className="spin"/>{busy?'Выход…':'Загрузка камер…'}</div>
        :!items.length?'Нет доступных камер':<div className="grid">
          {items.map(camera=><Camera key={camera.id} camera={camera}/>)}
        </div>}
    </main>}
  </>
}
createRoot(document.getElementById('root')).render(<App/>)
