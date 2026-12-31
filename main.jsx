import React,{useEffect,useRef,useState} from 'react'
import {createRoot} from 'react-dom/client'
import {Aperture,Cctv,Clock3,Maximize,Minimize,Volume2,VolumeX,LogOut,RefreshCw,LockKeyhole,ArrowRight,LoaderCircle,SlidersHorizontal} from 'lucide-react'
import './style.css'

const api=import.meta.env.APP_API_BASEURL.replace(/\/+$/,'')

function Clock(){
  const [now,set]=useState(new Date())
  useEffect(()=>{const t=setInterval(()=>set(new Date()),1000);return ()=>clearInterval(t)},[])
  return <aside><span>{now.toLocaleDateString('ru-RU',{day:'numeric',month:'long',year:'numeric'})}</span><Clock3 size={16}/>{now.toLocaleTimeString('ru-RU')}</aside>
}

function App(){
  const [authorized,authorize]=useState(null)
  const [streams,setStreams]=useState(null)
  const [quality,choose]=useState(0)
  const [muted,mute]=useState(true)
  const [error,warn]=useState('')
  const [busy,wait]=useState(true)
  const [live,play]=useState(false)
  const [full,expand]=useState(false)
  const [retry,refresh]=useState(0)
  const player=useRef(null)
  const stream=streams?.[quality]
  useEffect(()=>{
    fetch('/session').then(r=>r.json()).then(data=>{
      if(!data.authorized){authorize(false);return}
      authorize(true)
      if(data.streams)setStreams(data.streams)
      else return connect({user:'admin',pass:''})
    })
      .catch(()=>{authorize(false);warn('Сервер недоступен')}).finally(()=>wait(false))
    const change=()=>expand(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange',change)
    return ()=>document.removeEventListener('fullscreenchange',change)
  },[])
  async function login(e){
    e.preventDefault()
    const credentials=Object.fromEntries(new FormData(e.currentTarget))
    if(authorized)return connect(credentials)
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
      await connect({user:'admin',pass:''})
    }catch{warn('Сервер недоступен')}
    finally{wait(false)}
  }
  async function connect(credentials){
    wait(true);warn('')
    try{
      const response=await fetch('/camera/login',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify(credentials)})
      if(response.status===401){authorize(false);warn('Войдите снова');return}
      const data=await response.json()
      if(data.error)warn(data.error)
      else setStreams(data.streams)
    }catch{warn('Не удалось подключиться к серверу')}
    finally{wait(false)}
  }
  function reconnect(i){
    choose(i);play(false);warn('');refresh(v=>v+1)
    if(!streams?.[i]?.audio)mute(true)
  }
  async function videoError(){
    play(false);warn('Поток недоступен')
    try{
      const response=await fetch('/session')
      if(!response.ok)return
      const data=await response.json()
      if(!data.authorized||!data.streams){
        authorize(data.authorized);setStreams(null);choose(0);mute(true)
        warn(data.authorized?'Подключитесь к камере снова':'Войдите снова')
      }
    }catch{warn('Сервер недоступен')}
  }
  async function logout(){
    try{
      const response=await fetch('/logout',{method:'POST'})
      if(!response.ok)throw new Error()
      authorize(false);setStreams(null);choose(0);play(false);warn('');mute(true)
    }catch{window.alert('Не удалось выйти. Попробуйте ещё раз.')}
  }
  return <>
    <header><nav><strong><Aperture size={29}/>Обзор</strong><Clock/></nav></header>
    {!authorized?<main className="signin">
      {authorized===null?<LoaderCircle className="spin"/>:<form onSubmit={login}>
        <LockKeyhole className="lock" size={26}/>
        <h1>Вход на сайт</h1>
        <label>Логин<input name="login" required autoComplete="username" placeholder="Имя пользователя"/></label>
        <label>Пароль<input name="password" type="password" required autoComplete="current-password" placeholder="Пароль"/></label>
        {error&&<p role="alert">{error}</p>}
        <button disabled={busy}>Войти {busy?<LoaderCircle className="spin"/>:<ArrowRight/>}</button>
      </form>}
    </main>:<main>
      <section><div className="camera"><Cctv size={26}/></div>
        <div><h1>Камера 01</h1><small>10.10.10.51</small></div>
        <div className={'badge '+(live?'green':'')}><i/>{live?'В эфире':error?'Ошибка':busy||stream?'Подключение':'Требуется вход'}</div>
        <button title="Выйти" onClick={logout}><LogOut/></button>
      </section>
      <article ref={player}>
        <div className="screen">
          {!stream&&busy?<div className="overlay"><LoaderCircle className="spin"/>Подключение к камере</div>:!stream?<form onSubmit={login}>
            <LockKeyhole className="lock" size={26}/>
            <h2>Вход в камеру</h2>
            <label>Логин<input name="user" required autoComplete="username" placeholder="Имя пользователя"/></label>
            <label>Пароль<input name="pass" type="password" autoComplete="current-password" placeholder="Пароль камеры"/></label>
            {error&&<p role="alert">{error}</p>}
            <button disabled={busy}>{busy?<>Подключение <LoaderCircle className="spin"/></>:<>Подключиться <ArrowRight/></>}</button>
          </form>:<>
            <video key={retry} src={'/video/'+quality+'?v='+retry} autoPlay playsInline muted={muted}
              onPlaying={()=>{play(true);warn('')}} onWaiting={()=>play(false)}
              onEnded={()=>{play(false);warn('Соединение прервано')}}
              onError={videoError}/>
            {!live&&<div className="overlay">{error?<>{error}<button onClick={()=>reconnect(quality)}><RefreshCw/>Повторить</button></>:<><LoaderCircle className="spin"/>Загрузка видео</>}</div>}
          </>}
        </div>
        <footer>
          <button disabled={!stream?.audio} onClick={()=>mute(!muted)} title={muted?'Включить звук':'Выключить звук'}>
            {muted?<VolumeX/>:<Volume2/>}<span>{stream&&!stream.audio?'Нет аудио':muted?'Звук выключен':'Звук включён'}</span>
          </button>
          <div className="quality"><SlidersHorizontal size={17}/>
            <select aria-label="Качество видео" disabled={!streams||streams.length<2} value={quality} onChange={e=>reconnect(+e.target.value)}>
              {streams?streams.map((s,i)=><option value={i} key={i}>{i?'Дополнительный':'Основной'} · {s.size}</option>):<option>Качество</option>}
            </select>
          </div>
          <button disabled={!stream} title="Во весь экран" onClick={()=>full?document.exitFullscreen():player.current.requestFullscreen()}>{full?<Minimize/>:<Maximize/>}</button>
        </footer>
      </article>
    </main>}
  </>
}
createRoot(document.getElementById('root')).render(<App/>)
