# Несколько IP-камер на главной странице Laravel + React

Пример для Laravel 12, стандартных сессий web и одного домена. Одна строка в `cameras` описывает один канал. Для второй камеры добавьте строку с другим IP. Для видеорегистратора можно повторить IP и изменить `channel`. Варианты качества одной камеры хранятся в `profiles`.

Laravel хранит настройки, проверяет права и выдаёт React список камер. Node.js с FFmpeg получает параметры по закрытому серверному маршруту и преобразует RTSP в MP4. Браузеру нужны только название, характеристики потоков и относительные URL. Существующий `server.mjs` пока обслуживает одну камеру. Для нескольких камер нужны изменения из раздела 4.

## 1. Миграция

В корне Laravel выполните `php artisan make:model Camera -m`. Замените содержимое созданного `database/migrations/*_create_cameras_table.php` следующим кодом.

```php
<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        Schema::create('cameras', function (Blueprint $table) {
            $table->id();
            $table->string('name', 120);
            $table->string('host', 45);
            $table->unsignedSmallInteger('rtsp_port')->default(554);
            $table->unsignedSmallInteger('channel')->default(1);
            $table->string('driver', 32)->default('xm');
            $table->text('username');
            $table->text('password')->nullable();
            $table->json('profiles');
            $table->boolean('is_enabled')->default(true);
            $table->boolean('show_on_home')->default(true);
            $table->unsignedInteger('sort_order')->default(100);
            $table->timestamps();

            $table->unique(['host', 'rtsp_port', 'channel']);
            $table->index(['is_enabled', 'show_on_home', 'sort_order']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('cameras');
    }
};
```

Проверьте выбранную БД и выполните `php artisan migrate`. [Миграции Laravel](https://laravel.com/docs/12.x/migrations)

## 2. Модель и первая камера

`app/Models/Camera.php`

```php
<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class Camera extends Model
{
    protected $fillable = [
        'name', 'host', 'rtsp_port', 'channel', 'driver', 'username',
        'password', 'profiles', 'is_enabled', 'show_on_home', 'sort_order',
    ];

    protected $hidden = ['host', 'rtsp_port', 'channel', 'driver', 'username', 'password'];

    protected function casts(): array
    {
        return [
            'username' => 'encrypted',
            'password' => 'encrypted',
            'profiles' => 'array',
            'is_enabled' => 'boolean',
            'show_on_home' => 'boolean',
        ];
    }
}
```

Записывайте учётные данные через Eloquent. Сохраните резервную копию `APP_KEY` отдельно от БД. [Шифрование атрибутов Laravel](https://laravel.com/docs/12.x/eloquent-mutators#encrypted-casting)

В `php artisan tinker` выполните один раз. Пример соответствует проверенной камере. `null` означает пустой пароль. При вводе в эксплуатацию создайте на камере пользователя только для просмотра и обновите запись через закрытую форму администратора.

```php
\App\Models\Camera::create([
    'name' => 'Камера 01',
    'host' => '10.10.10.51',
    'rtsp_port' => 554,
    'channel' => 1,
    'driver' => 'xm',
    'username' => 'admin',
    'password' => null,
    'sort_order' => 10,
    'profiles' => [
        'main' => ['index' => 0, 'width' => 2880, 'height' => 1616, 'audio' => true],
        'sub'  => ['index' => 1, 'width' => 800, 'height' => 448, 'audio' => true],
    ],
]);
```

Для новых камер проверяйте профили при добавлении или изменении настроек функцией `inspect()` из `server.mjs`. Сохраняйте только подтверждённые характеристики. Если доступен только основной поток, оставьте один ключ `main`. Не опрашивайте все камеры при каждом открытии главной страницы.

В форме администратора валидируйте IP по списку разрешённых камер или подсетей, порт в пределах 1–65535, канал от 1, драйвер из списка реализованных адаптеров. Для `xm` разрешайте индексы 0 и 1. Не принимайте произвольные RTSP-URL. При редактировании оставляйте пароль без изменений, если поле не передано.

## 3. Список для React и доступ к видео

В примере все операторы видят одну общую сетку. Задайте право в `boot()` класса `AppServiceProvider`. Здесь используется список ID из конфигурации. Если в приложении есть роли, подключите существующее право просмотра. Для разных наборов камер по пользователям дополнительно фильтруйте оба маршрута через связь `camera_user`. [Авторизация Laravel](https://laravel.com/docs/12.x/authorization)

```php
\Illuminate\Support\Facades\Gate::define('view-cameras', fn ($user) =>
    in_array((string) $user->getAuthIdentifier(), config('cameras.viewers', []), true)
);
```

`config/cameras.php`

```php
<?php
return [
    'viewers' => array_filter(array_map('trim', explode(',', env('CAMERA_VIEWERS', '')))),
    'service_token' => env('CAMERA_SERVICE_TOKEN'),
];
```

Задайте в `.env` переменную `CAMERA_VIEWERS` со списком ID операторов через запятую. Установите одинаковый случайный `CAMERA_SERVICE_TOKEN` в окружении Laravel и Node.js. Для генерации выполните `php -r "echo bin2hex(random_bytes(32)), PHP_EOL;"`. Не используйте префикс `VITE_`. Обновите кэш конфигурации после изменения переменных.

Добавьте в `routes/web.php`. Префикс `/api` указан явно. Используется сессия Laravel, поэтому React должен открываться на том же домене.

```php
use App\Models\Camera;
use Illuminate\Support\Facades\Route;

Route::middleware(['auth', 'can:view-cameras'])->group(function () {
    Route::get('/api/cameras', function () {
        $items = Camera::where('is_enabled', true)->where('show_on_home', true)
            ->orderBy('sort_order')->orderBy('id')->get()
            ->map(fn (Camera $camera) => [
                'id' => $camera->id,
                'name' => $camera->name,
                'streams' => collect($camera->profiles)->map(fn ($p, $key) => [
                    'width' => $p['width'],
                    'height' => $p['height'],
                    'audio' => $p['audio'],
                    'url' => "/api/cameras/{$camera->id}/video/{$key}",
                ]),
            ]);
        return response()->json(['data' => $items])->header('Cache-Control', 'no-store');
    });

    Route::get('/api/cameras/{camera}/video/{profile}', function (Camera $camera, string $profile) {
        abort_unless($camera->is_enabled && $camera->show_on_home
            && isset($camera->profiles[$profile]), 404);

        return response('', 200, [
            'X-Accel-Redirect' => "/_camera/{$camera->id}/{$profile}",
            'Cache-Control' => 'no-store',
        ]);
    })->whereNumber('camera')->whereIn('profile', ['main', 'sub']);
});
```

## 4. Передача настроек из Laravel в Node.js

Вариант развёртывания с Nginx и Node.js на одной машине. В секцию `server` сайта добавьте блок ниже. Laravel проверяет каждый запрос видео, затем Nginx передаёт соединение локальному Node.js. Это освобождает PHP-воркер на время просмотра. [Документация Nginx](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_buffering)

```nginx
location ^~ /_camera/ {
    internal;
    proxy_pass http://127.0.0.1:5173/stream/;
    proxy_set_header Host 127.0.0.1:5173;
    proxy_set_header Cookie "";
    proxy_set_header Authorization "";
    proxy_set_header Origin "";
    proxy_buffering off;
    proxy_cache off;
    add_header Cache-Control "no-store" always;
}
```

В `routes/web.php` добавьте отдельно от группы `auth` служебный маршрут. Ограничьте доступ к нему также по сети на веб-сервере. Node.js должен иметь доступ к этому маршруту по HTTPS с проверкой сертификата.

```php
Route::get('/internal/cameras/{cameraId}/{profile}', function (
    \Illuminate\Http\Request $request, string $cameraId, string $profile
) {
    $token = config('cameras.service_token');
    abort_unless(is_string($token) && strlen($token) >= 32
        && hash_equals($token, (string) $request->bearerToken()), 403);

    $camera = Camera::where('is_enabled', true)->where('show_on_home', true)
        ->findOrFail($cameraId);
    $p = $camera->profiles[$profile] ?? null;
    abort_unless($p, 404);

    return response()->json([
        'host' => $camera->host, 'port' => $camera->rtsp_port,
        'driver' => $camera->driver, 'channel' => $camera->channel,
        'user' => $camera->username, 'pass' => $camera->password ?? '',
        'index' => $p['index'],
    ])->header('Cache-Control', 'no-store');
})->whereNumber('cameraId')->whereIn('profile', ['main', 'sub']);
```

В `server.mjs` сохраните `input()` и `broadcast()`. Замените текущие `address()`, `createServer(...)`, хранение сессий и маршруты входа следующим кодом. Сохраните импорт `createServer` и `spawn`. Задайте `LARAVEL_URL` в окружении Node.js, например `https://dashboard.example.org`. Запускайте адаптер командой `node server.mjs`. Сборку React в этой схеме отдаёт сайт Laravel.

```js
function address(c) {
  if (c.driver !== 'xm') throw new Error('Unsupported driver')
  const u = encodeURIComponent(c.user)
  const p = encodeURIComponent(c.pass)
  return `rtsp://${u}:${p}@${c.host}:${c.port}/user=${u}_password=${p}_channel=${c.channel}_stream=${c.index}.sdp`
}

createServer(async (req, res) => {
  const match = /^\/stream\/(\d+)\/(main|sub)$/.exec(req.url)
  if (req.method !== 'GET' || !match) return res.writeHead(404).end()
  const [, id, profile] = match
  try {
    const url = new URL(`/internal/cameras/${id}/${profile}`, process.env.LARAVEL_URL)
    const result = await fetch(url, {
      headers: { Authorization: `Bearer ${process.env.CAMERA_SERVICE_TOKEN}`, Accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    })
    if (!result.ok) return res.writeHead(result.status === 404 ? 404 : 502).end()
    const camera = await result.json()
    if (!res.destroyed) broadcast(address(camera), res)
  } catch {
    res.writeHead(502).end()
  }
}).listen(5173, '127.0.0.1')
```

Не журналируйте тело служебного ответа, команду FFmpeg и RTSP-адрес. Ограничьте доступ к списку процессов сервера, поскольку FFmpeg получает URL через аргументы запуска. Не включайте запись секретов в отладчиках HTTP. Для другой марки камеры добавьте ветку драйвера с её форматом RTSP.

## 5. Сетка React

Вместо входа в камеру из `main.jsx` смонтируйте `CameraGrid` на главной странице. Используйте отдельное состояние для каждой плитки. При старте выбирается экономичный поток и выключается звук.

```jsx
import React, { useEffect, useState } from 'react'

function Tile({ camera }) {
  const [profile, setProfile] = useState(camera.streams.sub ? 'sub' : 'main')
  const [muted, setMuted] = useState(true)
  const [failed, setFailed] = useState(false)
  const [attempt, retry] = useState(0)
  const stream = camera.streams[profile]

  return <section>
    <h3>{camera.name}</h3>
    <video key={profile + attempt} src={stream.url} muted={muted || !stream.audio}
      autoPlay playsInline style={{ width: '100%', aspectRatio: '16/9', background: '#000' }}
      onError={() => setFailed(true)} onEnded={() => setFailed(true)} />
    {failed && <button onClick={() => { setFailed(false); retry(n => n + 1) }}>
      Нет видео · Повторить
    </button>}
    {Object.keys(camera.streams).length > 1 &&
      <select aria-label="Качество" value={profile} onChange={e => {
        setFailed(false); setProfile(e.target.value)
      }}>
        {Object.entries(camera.streams).map(([id, s]) =>
          <option key={id} value={id}>{s.width} × {s.height}</option>)}
      </select>}
    <button disabled={!stream.audio} onClick={() => setMuted(!muted)}>
      {!stream.audio ? 'Нет аудио' : muted ? 'Включить звук' : 'Выключить звук'}
    </button>
  </section>
}

export default function CameraGrid() {
  const [items, setItems] = useState(null)
  const [error, setError] = useState(false)
  useEffect(() => {
    fetch('/api/cameras', { headers: { Accept: 'application/json' } })
      .then(r => { if (!r.ok) throw new Error(); return r.json() })
      .then(body => setItems(body.data))
      .catch(() => setError(true))
  }, [])
  if (error) return <p>Не удалось загрузить список камер</p>
  if (!items) return <p>Загрузка камер…</p>
  if (!items.length) return <p>Нет доступных камер</p>
  return <div style={{ display: 'grid', gap: 16,
    gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 360px), 1fr))' }}>
    {items.map(camera => <Tile key={camera.id} camera={camera} />)}
  </div>
}
```

## 6. Проверка перед запуском

- Выполните `php artisan route:list --path=cameras` и `nginx -t`. Перезагрузите конфигурацию Nginx. Для этой схемы одного `php artisan serve` недостаточно.
- Проверьте под оператором `GET /api/cameras`. В ответе должны быть только разрешённые поля, в порядке `sort_order`, затем `id`. Под пользователем без права оба публичных маршрута должны вернуть 403. Прямой запрос `/_camera/1/main` должен вернуть 404.
- Откройте две камеры одновременно. Переключите качество первой и проверьте, что вторая продолжает работать. Отключите одну камеру и убедитесь, что у другой остаётся видео.
- Скрытие камеры и отзыв доступа действуют на новые запросы. Для немедленного отключения уже открытых потоков потребуется завершать соответствующие соединения в Node.js.
- Текущий `broadcast()` запускает FFmpeg на каждое открытое видео. Четыре камеры у трёх зрителей дадут до 12 процессов. Измерьте загрузку CPU и сети. При росте нагрузки используйте медиасервер с одним источником на пару «камера + профиль» и раздачей нескольким зрителям.
