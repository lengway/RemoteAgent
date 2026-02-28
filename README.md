# RemoteAgent

Удалённое управление Windows-компьютером через Telegram-бота. Запускает ярлыки с рабочего стола, бродит по файловой системе, показывает системную статистику, делает скриншоты и управляет громкостью — всё через кнопки прямо в чате.

## Возможности

| Функция | Описание |
|---|---|
| 🖥 Ярлыки | Список всех `.lnk` с рабочего стола (пользователь + Public), запуск одним нажатием |
| 📁 Файлы | Навигация по всей файловой системе, скачивание файлов до 45 МБ |
| 📊 Система | CPU / RAM / GPU / диски / сеть в реальном времени + топ-20 процессов |
| 📸 Скриншот | Снимок экрана прямо в чат |
| 🔊 Громкость | Относительная (±5/10/20%) и абсолютная (0–100%) регулировка |
| 🔐 Whitelist | Доступ только для разрешённых Chat ID; веб-панель администратора |

## Требования

- Windows 10/11
- [Node.js](https://nodejs.org/) 18+
- Telegram-бот (создать через [@BotFather](https://t.me/BotFather))

## Установка

```bash
git clone https://github.com/YOUR_USERNAME/RemoteAgent.git
cd RemoteAgent
npm install
```

## Настройка

1. Создайте файл `.env` в корне проекта:

```env
BOT_TOKEN=ВАШ_ТОКЕН_ОТ_BOTFATHER
```

2. Запустите сервер — `data/config.json` сгенерируется автоматически:

```bash
npm start
```

3. В консоли появится:

```
[config] Generated new config:
  API Key   : <ключ>
  Admin user: admin
  Admin pass: <пароль>

RemoteAgent server → http://localhost:3000
Admin panel        → http://localhost:3000/admin
```

4. Откройте [http://localhost:3000/admin](http://localhost:3000/admin), войдите с указанными кредами и добавьте свой Telegram Chat ID в whitelist.
   > Свой Chat ID покажет бот при команде `/start` до добавления в whitelist.

## Запуск

```bash
npm start          # запускает server.js + bot.js вместе, авторестарт при сбое
npm run server     # только HTTP-сервер
npm run bot        # только бот
```

## Структура проекта

```
RemoteAgent/
├── server.js          # Express-сервер, все API-эндпоинты
├── bot.js             # Telegram-бот
├── config.js          # Управление конфигом и whitelist
├── start.js           # Лаунчер (запускает сервер + бота вместе)
├── admin/
│   └── index.html     # Веб-панель администратора
├── data/              # Автогенерируется при первом запуске
│   ├── config.json    # API-ключ, логин/пароль от админки
│   └── whitelist.json # Разрешённые Chat ID
└── .env               # BOT_TOKEN (не коммитить!)
```

## API-эндпоинты

Все эндпоинты требуют заголовок `x-api-key: <ключ из data/config.json>`.

| Метод | Путь | Описание |
|---|---|---|
| GET | `/shortcuts` | Список всех ярлыков |
| GET | `/slugs` | Список `{slug, name}` |
| GET | `/shortcuts/refresh` | Переиндексировать ярлыки |
| GET | `/open/:slug` | Запустить ярлык |
| GET | `/fs/list?path=...` | Содержимое директории |
| GET | `/fs/file?path=...` | Скачать файл |
| GET | `/system/stats` | CPU / RAM / GPU / диски / сеть |
| GET | `/system/processes` | Список процессов |
| GET | `/screenshot` | PNG-скриншот |
| GET | `/volume` | Текущая громкость |
| POST | `/volume` | Установить громкость (`{volume: N}` или `{relative: ±N}`) |
| GET | `/admin` | Веб-панель (Basic Auth) |
| GET | `/admin/api/whitelist` | Список whitelist |
| POST | `/admin/api/whitelist` | Добавить `{chatId}` |
| DELETE | `/admin/api/whitelist/:id` | Удалить из whitelist |

## Безопасность

- Все API-запросы проверяют `x-api-key`
- Бот отвечает только Chat ID из `data/whitelist.json`
- Админ-панель защищена HTTP Basic Auth
- `data/config.json` и `.env` в `.gitignore` — ключи не утекут в репозиторий

## Зависимости

| Пакет | Назначение |
|---|---|
| express | HTTP-сервер |
| node-telegram-bot-api | Telegram-бот |
| axios | HTTP-клиент (бот → сервер) |
| systeminformation | Системная статистика |
| screenshot-desktop | Захват экрана |
| basic-auth | Basic Auth для админки |
| dotenv | Переменные окружения |

## Лицензия

ISC
