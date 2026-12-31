# Видеонаблюдение на главной странице React

Для существующей SPA с Passport используйте `GET /v1/cameras`. Приложение и API должны открываться через один HTTPS-домен. Если API размещён отдельно, проксируйте пути `/v1/cameras` и `/v1/cameras/*` через домен SPA с передачей заголовков Authorization, Cookie и Set-Cookie. Отключите буферизацию и кэширование видео на всех прокси.

## Подключение

1. Получите персональный токен при входе в SPA. В ответе `GET /v1/app` можно проверить, есть ли в массиве `parts` элемент с `key === 'cameras'` и `access === true`. Окончательное решение о доступе принимает API.
2. Запросите список с заголовками `Accept: application/json` и `Authorization: Bearer <token>`. Ответ устанавливает зашифрованную сессионную cookie `camera_access` с атрибутами Secure, HttpOnly, SameSite=Strict и путём `/v1/cameras/`.
3. Передайте полученный относительный URL прямо в `<video src>`. Браузер приложит cookie сам. Токен в URL добавлять нельзя. При каждом новом подключении сервер проверяет срок действия и отзыв токена, клиента Passport, пользователя, право просмотра, камеру и профиль.
4. При выходе размонтируйте сетку и вызовите штатный `DELETE /v1/auth/logout`. При смене пользователя заново загрузите список. Вкладки одного домена используют общую cookie.

Для приложения с существующей сессией Laravel `web` запросите `GET /api/cameras` без Bearer. В этом случае ссылки начинаются с `/api/cameras/`, видео использует ту же сессию. Формат JSON одинаковый.

## Ответ списка

```json
{
  "data": [
    {
      "id": 7,
      "name": "Въезд",
      "streams": {
        "main": { "width": 2880, "height": 1616, "audio": true, "url": "/v1/cameras/7/video/main" },
        "sub": { "width": 800, "height": 448, "audio": false, "url": "/v1/cameras/7/video/sub" }
      }
    }
  ]
}
```

Показывайте камеры в порядке ответа. Сервер сортирует их по `sort_order`, затем по `id`. Пустой список имеет вид `{"data":[]}`. Основной поток `main` обязателен, дополнительный `sub` может отсутствовать. Размеры указаны в пикселях. Флаг `audio` относится к конкретному профилю. Характеристики отражают последнюю проверку, доступность камеры в данный момент они не гарантируют.

## Пример React

Сохраните компонент как `CameraGrid.jsx` и передайте ему токен текущего пользователя через `<CameraGrid token={token} />` после входа. Для сессии Laravel замените путь списка и удалите заголовок Authorization.

```jsx
import React, { useEffect, useState } from 'react'

function Tile({ camera }) {
  const [profile, setProfile] = useState(camera.streams.sub ? 'sub' : 'main')
  const [muted, setMuted] = useState(true)
  const [attempt, setAttempt] = useState(0)
  const [failed, setFailed] = useState(false)
  const stream = camera.streams[profile]

  return <section>
    <h3>{camera.name}</h3>
    <video key={profile + attempt} src={stream.url} autoPlay playsInline
      muted={muted || !stream.audio} controls
      style={{ width: '100%', aspectRatio: '16/9', background: 'black' }}
      onError={() => setFailed(true)} onEnded={() => setFailed(true)} />
    {failed && <button onClick={() => {
      setFailed(false)
      setAttempt(n => n + 1)
    }}>Нет видео · Повторить</button>}
    {camera.streams.sub && <select aria-label="Качество" value={profile}
      onChange={event => {
        setProfile(event.target.value)
        setFailed(false)
        setMuted(true)
      }}>
      {Object.entries(camera.streams).map(([key, s]) =>
        <option key={key} value={key}>{s.width} × {s.height}</option>)}
    </select>}
    <button disabled={!stream.audio} onClick={() => setMuted(value => !value)}>
      {!stream.audio ? 'Нет аудио' : muted ? 'Включить звук' : 'Выключить звук'}
    </button>
  </section>
}

export default function CameraGrid({ token }) {
  const [items, setItems] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    setItems(null)
    setError('')
    fetch('/v1/cameras', {
      headers: { Accept: 'application/json', Authorization: 'Bearer ' + token },
      credentials: 'same-origin', cache: 'no-store', signal: controller.signal,
    }).then(async response => {
      if (response.status === 401) throw new Error('Войдите в приложение')
      if (response.status === 403) throw new Error('Нет доступа к камерам')
      if (!response.ok) throw new Error('Не удалось загрузить камеры')
      const body = await response.json()
      if (!controller.signal.aborted) setItems(body.data)
    }).catch(e => {
      if (!controller.signal.aborted) setError(e.message)
    })
    return () => controller.abort()
  }, [token])

  if (error) return <p role="alert">{error}</p>
  if (!items) return <p>Загрузка камер…</p>
  if (!items.length) return <p>Нет доступных камер</p>
  return <div style={{ display: 'grid', gap: 16,
    gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 360px), 1fr))' }}>
    {items.map(camera => <Tile key={camera.id} camera={camera} />)}
  </div>
}
```

## Ошибки и проверка

| Статус | Действие |
| --- | --- |
| 401 | Повторите запрос списка с действующим токеном. При повторном 401 предложите вход. |
| 403 | Скрывайте сетку, пока нет права просмотра. |
| 404 | Камера скрыта, отключена или профиль недоступен. Обновите список. |
| 429 | Дождитесь времени из Retry-After. Избегайте одновременных автоматических повторов. |
| 502 | Проверьте доступность адаптера, камеры и FFmpeg. Предложите повтор для этой плитки. |

Успешный запрос видео возвращает непрерывный фрагментированный MP4 с H.264 и при наличии звука AAC. Не загружайте его через `response.blob()`. Событие `video.onerror` не сообщает HTTP-статус. Для диагностики откройте вкладку Network и повторно запросите список. Если браузер запретил автозапуск, используйте встроенную кнопку воспроизведения.

Проверьте две камеры одновременно, смену качества только одной плитки, поток без звука и камеру без `sub`. При отключении камеры уже открытый поток может продолжаться до разрыва соединения. Для проверки ограничений создайте новое подключение.

[Настройка Laravel, Filament, Node.js и Nginx](../services/cameras/README.md)
