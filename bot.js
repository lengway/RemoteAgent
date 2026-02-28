require("dotenv").config()
const TelegramBot = require("node-telegram-bot-api")
const axios = require("axios")
const { loadConfig, isAllowed } = require("./config")

const cfg = loadConfig()
const BOT_TOKEN = process.env.BOT_TOKEN || cfg.botToken || "YOUR_BOT_TOKEN_HERE"
const SERVER = process.env.SERVER_URL || "http://localhost:3000"

const bot = new TelegramBot(BOT_TOKEN, { polling: true })

// ─── Axios instance with API key ─────────────────────────────────────────────
const api = axios.create({
  baseURL: SERVER,
  headers: { "x-api-key": cfg.apiKey },
  timeout: 30000
})

// ─── Main reply keyboard ──────────────────────────────────────────────────────
// Button labels (unicode escapes to avoid encoding issues in transit):
// 🖥 Ярлыки | 📁 Файлы
// 📊 Система | 📸 Скриншот
// 🔊 Громкость | 🔄 Обновить
const MAIN_KB = {
  keyboard: [
    [{ text: "\uD83D\uDDA5 \u042F\u0440\u043B\u044B\u043A\u0438" }, { text: "\uD83D\uDCC1 \u0424\u0430\u0439\u043B\u044B" }],
    [{ text: "\uD83D\uDCCA \u0421\u0438\u0441\u0442\u0435\u043C\u0430" }, { text: "\uD83D\uDCF8 \u0421\u043A\u0440\u0438\u043D\u0448\u043E\u0442" }],
    [{ text: "\uD83D\uDD0A \u0413\u0440\u043E\u043C\u043A\u043E\u0441\u0442\u044C" }, { text: "\uD83D\uDD04 \u041E\u0431\u043D\u043E\u0432\u0438\u0442\u044C" }]
  ],
  resize_keyboard: true
}

// ─── Guard helpers ────────────────────────────────────────────────────────────
function guard(handler) {
  return (msg, match) => {
    if (!isAllowed(msg.chat.id)) {
      return bot.sendMessage(
        msg.chat.id,
        "\u26D4 \u0414\u043E\u0441\u0442\u0443\u043F \u0437\u0430\u043F\u0440\u0435\u0449\u0451\u043D.\n\u0412\u0430\u0448 Chat ID: <code>" + msg.chat.id + "</code>",
        { parse_mode: "HTML" }
      )
    }
    return handler(msg, match)
  }
}

function guardCQ(handler) {
  return (cq) => {
    if (!isAllowed(cq.message.chat.id)) {
      return bot.answerCallbackQuery(cq.id, { text: "\u26D4 \u041D\u0435\u0442 \u0434\u043E\u0441\u0442\u0443\u043F\u0430" })
    }
    return handler(cq)
  }
}

// ─── Path registry (short numeric IDs to stay within Telegram's 64-byte callback_data limit) ───
const _pathMap = new Map()   // id -> path
const _idMap = new Map()     // path -> id
let _pathSeq = 0

function registerPath(p) {
  if (_idMap.has(p)) return String(_idMap.get(p))
  const id = _pathSeq++
  _pathMap.set(id, p)
  _idMap.set(p, id)
  return String(id)
}

function resolvePath(id) {
  return _pathMap.get(Number(id))
}

// ─── HTML escape ──────────────────────────────────────────────────────────────
function escHtml(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
}

// ─── Size/speed formatters ────────────────────────────────────────────────────
function formatSize(bytes) {
  if (!bytes || bytes < 0) return "0 B"
  const units = ["B", "KB", "MB", "GB", "TB"]
  let i = 0
  let val = bytes
  while (val >= 1024 && i < units.length - 1) { val /= 1024; i++ }
  return val.toFixed(i === 0 ? 0 : 1) + " " + units[i]
}

function formatSpeed(bps) {
  if (!bps || bps < 0) return "0 B/s"
  return formatSize(bps) + "/s"
}

// ─── Shortcut menu ────────────────────────────────────────────────────────────
async function sendShortcutMenu(chatId) {
  let data
  try {
    const r = await api.get("/slugs")
    data = r.data
  } catch (e) {
    return bot.sendMessage(chatId, "\u274C \u041E\u0448\u0438\u0431\u043A\u0430 \u043F\u043E\u043B\u0443\u0447\u0435\u043D\u0438\u044F \u044F\u0440\u043B\u044B\u043A\u043E\u0432: " + e.message)
  }
  const slugs = Array.isArray(data) ? data : (data.slugs || [])
  if (!slugs.length) {
    return bot.sendMessage(chatId, "\uD83D\uDCC2 \u042F\u0440\u043B\u044B\u043A\u0438 \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D\u044B")
  }
  const buttons = []
  for (let i = 0; i < slugs.length; i += 2) {
    const row = [{ text: slugs[i].name, callback_data: "open:" + slugs[i].slug }]
    if (slugs[i + 1]) row.push({ text: slugs[i + 1].name, callback_data: "open:" + slugs[i + 1].slug })
    buttons.push(row)
  }
  buttons.push([{ text: "\uD83D\uDD04 \u041E\u0431\u043D\u043E\u0432\u0438\u0442\u044C", callback_data: "sys:refresh" }])
  return bot.sendMessage(chatId, "\uD83D\uDDA5 \u0412\u044B\u0431\u0435\u0440\u0438\u0442\u0435 \u044F\u0440\u043B\u044B\u043A:", {
    reply_markup: { inline_keyboard: buttons }
  })
}

// ─── Refresh ──────────────────────────────────────────────────────────────────
async function doRefresh(chatId) {
  const msg = await bot.sendMessage(chatId, "\u23F3 \u041E\u0431\u043D\u043E\u0432\u043B\u044F\u044E...")
  try {
    await api.get("/shortcuts/refresh")
    await bot.editMessageText("\u2705 \u042F\u0440\u043B\u044B\u043A\u0438 \u043E\u0431\u043D\u043E\u0432\u043B\u0435\u043D\u044B", {
      chat_id: chatId,
      message_id: msg.message_id
    })
  } catch (e) {
    await bot.editMessageText("\u274C \u041E\u0448\u0438\u0431\u043A\u0430: " + e.message, {
      chat_id: chatId,
      message_id: msg.message_id
    })
  }
}

// ─── File system browser ──────────────────────────────────────────────────────
async function sendFsListing(chatId, dirPath, msgId) {
  let data
  try {
    const r = await api.get("/fs/list", { params: { path: dirPath } })
    data = r.data
  } catch (e) {
    const text = "\u274C " + (e.response && e.response.data && e.response.data.error ? e.response.data.error : e.message)
    if (msgId) return bot.editMessageText(text, { chat_id: chatId, message_id: msgId })
    return bot.sendMessage(chatId, text)
  }

  const current = data.current || dirPath
  const parent = data.parent || null
  const entries = data.entries || []
  const buttons = []

  if (parent) {
    buttons.push([{ text: "\u2B06\uFE0F ..", callback_data: "fb:d:" + registerPath(parent) }])
  }

  const dirs = entries.filter(e => e.type === "dir")
  const files = entries.filter(e => e.type === "file")

  for (const d of dirs) {
    buttons.push([{ text: "\uD83D\uDCC2 " + d.name, callback_data: "fb:d:" + registerPath(d.path) }])
  }
  for (const f of files) {
    const sizeLabel = f.size ? " (" + formatSize(f.size) + ")" : ""
    const label = "\uD83D\uDCC4 " + f.name + sizeLabel
    if (f.size && f.size > 45 * 1024 * 1024) {
      buttons.push([{ text: label + " [\u0441\u043B\u0438\u0448\u043A\u043E\u043C \u0431\u043E\u043B\u044C\u0448\u043E\u0439]", callback_data: "fb:big:" + registerPath(f.path) }])
    } else {
      buttons.push([{ text: label, callback_data: "fb:f:" + registerPath(f.path) }])
    }
  }

  const header = "\uD83D\uDCC1 <code>" + escHtml(current) + "</code>\n" +
    dirs.length + " \u043F\u0430\u043F\u043E\u043A, " + files.length + " \u0444\u0430\u0439\u043B\u043E\u0432"

  const opts = { parse_mode: "HTML", reply_markup: { inline_keyboard: buttons } }
  if (msgId) return bot.editMessageText(header, { chat_id: chatId, message_id: msgId, ...opts })
  return bot.sendMessage(chatId, header, opts)
}

// ─── System stats ─────────────────────────────────────────────────────────────
async function sendSystemStats(chatId) {
  try {
    const r = await api.get("/system/stats")
    const d = r.data
    const bar = (pct) => {
      const n = Math.max(0, Math.min(10, Math.round(pct / 10)))
      return "\u2588".repeat(n) + "\u2591".repeat(10 - n) + " " + Number(pct).toFixed(1) + "%"
    }
    let text = "\uD83D\uDCCA <b>\u0421\u0438\u0441\u0442\u0435\u043C\u043D\u0430\u044F \u0438\u043D\u0444\u043E\u0440\u043C\u0430\u0446\u0438\u044F</b>\n\n"
    if (d.cpu) {
      text += "\uD83D\uDDA5 <b>CPU:</b> " + escHtml(d.cpu.brand || "") + "\n"
      text += "   \u0417\u0430\u0433\u0440\u0443\u0437\u043A\u0430: " + bar(d.cpu.load || 0) + "\n\n"
    }
    if (d.mem) {
      text += "\uD83D\uDCBE <b>RAM:</b> " + formatSize(d.mem.used) + " / " + formatSize(d.mem.total) + "\n"
      text += "   " + bar(d.mem.usedPercent || 0) + "\n\n"
    }
    if (d.gpu && d.gpu.length) {
      text += "\uD83C\uDFAE <b>GPU:</b> " + escHtml(d.gpu[0].model || "") + "\n"
      if (d.gpu[0].utilizationGpu != null) {
        text += "   \u0417\u0430\u0433\u0440\u0443\u0437\u043A\u0430: " + bar(d.gpu[0].utilizationGpu) + "\n"
      }
      text += "\n"
    }
    if (d.disk && d.disk.length) {
      text += "\uD83D\uDCBF <b>\u0414\u0438\u0441\u043A\u0438:</b>\n"
      for (const disk of d.disk) {
        const pct = disk.size ? (disk.used / disk.size) * 100 : 0
        text += "   " + escHtml(disk.fs || disk.mount || "") + ": " +
          formatSize(disk.used) + "/" + formatSize(disk.size) + " " + bar(pct) + "\n"
      }
      text += "\n"
    }
    if (d.net && d.net.length) {
      const iface = d.net[0]
      text += "\uD83C\uDF10 <b>\u0421\u0435\u0442\u044C:</b> " + escHtml(iface.iface || "") + "\n"
      text += "   \u2B07 " + formatSpeed(iface.rx_sec) + "  \u2B06 " + formatSpeed(iface.tx_sec) + "\n"
    }
    return bot.sendMessage(chatId, text, {
      parse_mode: "HTML",
      reply_markup: {
        inline_keyboard: [[
          { text: "\uD83D\uDD04 \u041E\u0431\u043D\u043E\u0432\u0438\u0442\u044C", callback_data: "sys:stats" },
          { text: "\uD83D\uDCCB \u041F\u0440\u043E\u0446\u0435\u0441\u0441\u044B", callback_data: "sys:procs" }
        ]]
      }
    })
  } catch (e) {
    return bot.sendMessage(chatId, "\u274C " + e.message)
  }
}

// ─── Process list ─────────────────────────────────────────────────────────────
async function sendProcesses(chatId) {
  try {
    const r = await api.get("/system/processes")
    const procs = r.data.processes || []
    let text = "\uD83D\uDCCB <b>\u0422\u043E\u043F-20 \u043F\u0440\u043E\u0446\u0435\u0441\u0441\u043E\u0432 (\u043F\u043E CPU)</b>\n\n<code>"
    text += " PID   CPU%  RAM%  \u041D\u0430\u0437\u0432\u0430\u043D\u0438\u0435\n"
    for (const p of procs.slice(0, 20)) {
      const pid = String(p.pid).padStart(5)
      const cpu = Number(p.pcpu).toFixed(1).padStart(5)
      const mem = Number(p.pmem).toFixed(1).padStart(5)
      const name = escHtml(String(p.name).substring(0, 24))
      text += pid + " " + cpu + " " + mem + "  " + name + "\n"
    }
    text += "</code>"
    return bot.sendMessage(chatId, text, {
      parse_mode: "HTML",
      reply_markup: {
        inline_keyboard: [[
          { text: "\uD83D\uDD04 \u041E\u0431\u043D\u043E\u0432\u0438\u0442\u044C", callback_data: "sys:procs" },
          { text: "\uD83D\uDCCA \u0421\u0442\u0430\u0442\u0438\u0441\u0442\u0438\u043A\u0430", callback_data: "sys:stats" }
        ]]
      }
    })
  } catch (e) {
    return bot.sendMessage(chatId, "\u274C " + e.message)
  }
}

// ─── Screenshot ───────────────────────────────────────────────────────────────
async function sendScreenshot(chatId) {
  const msg = await bot.sendMessage(chatId, "\uD83D\uDCF8 \u0414\u0435\u043B\u0430\u044E \u0441\u043D\u0438\u043C\u043E\u043A...")
  try {
    const r = await api.get("/screenshot", { responseType: "arraybuffer" })
    const buf = Buffer.from(r.data)
    await bot.deleteMessage(chatId, msg.message_id)
    return bot.sendPhoto(chatId, buf, {
      caption: "\uD83D\uDCF8 \u0421\u043A\u0440\u0438\u043D\u0448\u043E\u0442 " + new Date().toLocaleTimeString("ru-RU"),
      reply_markup: {
        inline_keyboard: [[
          { text: "\uD83D\uDD04 \u041E\u0431\u043D\u043E\u0432\u0438\u0442\u044C", callback_data: "sys:screenshot" }
        ]]
      }
    }, { filename: "screenshot.png", contentType: "image/png" })
  } catch (e) {
    return bot.editMessageText("\u274C " + e.message, { chat_id: chatId, message_id: msg.message_id })
  }
}

// ─── Volume ───────────────────────────────────────────────────────────────────
async function sendVolumeMenu(chatId, msgId) {
  let vol = null
  try {
    const r = await api.get("/volume")
    vol = r.data.volume
  } catch (e) { /* ignore */ }

  const volStr = vol != null ? ": <b>" + vol + "%</b>" : ""
  const text = "\uD83D\uDD0A <b>\u0413\u0440\u043E\u043C\u043A\u043E\u0441\u0442\u044C</b>" + volStr +
    "\n\n\u0418\u0437\u043C\u0435\u043D\u0438\u0442\u044C \u043D\u0430:"

  const buttons = [
    [
      { text: "-20%", callback_data: "vol:rel:-20" },
      { text: "-10%", callback_data: "vol:rel:-10" },
      { text: "-5%", callback_data: "vol:rel:-5" }
    ],
    [
      { text: "+5%", callback_data: "vol:rel:+5" },
      { text: "+10%", callback_data: "vol:rel:+10" },
      { text: "+20%", callback_data: "vol:rel:+20" }
    ],
    [
      { text: "0%", callback_data: "vol:abs:0" },
      { text: "25%", callback_data: "vol:abs:25" },
      { text: "50%", callback_data: "vol:abs:50" },
      { text: "75%", callback_data: "vol:abs:75" },
      { text: "100%", callback_data: "vol:abs:100" }
    ],
    [
      { text: "\uD83D\uDD07 \u0411\u0435\u0437 \u0437\u0432\u0443\u043A\u0430", callback_data: "vol:abs:0" },
      { text: "\uD83D\uDD04 \u041E\u0431\u043D\u043E\u0432\u0438\u0442\u044C", callback_data: "vol:menu" }
    ]
  ]

  const opts = { parse_mode: "HTML", reply_markup: { inline_keyboard: buttons } }
  if (msgId) return bot.editMessageText(text, { chat_id: chatId, message_id: msgId, ...opts })
  return bot.sendMessage(chatId, text, opts)
}

// ─── Commands ─────────────────────────────────────────────────────────────────
bot.onText(/\/start/, guard((msg) => {
  bot.sendMessage(
    msg.chat.id,
    "\uD83D\uDDA5 <b>RemoteAgent</b>\n\u0423\u043F\u0440\u0430\u0432\u043B\u0435\u043D\u0438\u0435 \u043A\u043E\u043C\u043F\u044C\u044E\u0442\u0435\u0440\u043E\u043C \u0447\u0435\u0440\u0435\u0437 Telegram.\n\n" +
    "Chat ID: <code>" + msg.chat.id + "</code>",
    { parse_mode: "HTML", reply_markup: MAIN_KB }
  )
}))

bot.onText(/\/menu/, guard((msg) => {
  bot.sendMessage(msg.chat.id, "\uD83D\uDD39 \u0413\u043B\u0430\u0432\u043D\u043E\u0435 \u043C\u0435\u043D\u044E:", { reply_markup: MAIN_KB })
}))

bot.onText(/\/refresh/, guard((msg) => {
  doRefresh(msg.chat.id)
}))

// ─── Reply keyboard text handlers ────────────────────────────────────────────
bot.on("message", guard((msg) => {
  const text = msg.text || ""
  const chatId = msg.chat.id

  // ignore commands (handled by onText)
  if (text.startsWith("/")) return

  if (text === "\uD83D\uDDA5 \u042F\u0440\u043B\u044B\u043A\u0438") return sendShortcutMenu(chatId)
  if (text === "\uD83D\uDCC1 \u0424\u0430\u0439\u043B\u044B") {
    const home = process.env.USERPROFILE || require("os").homedir()
    return sendFsListing(chatId, home, null)
  }
  if (text === "\uD83D\uDCCA \u0421\u0438\u0441\u0442\u0435\u043C\u0430") return sendSystemStats(chatId)
  if (text === "\uD83D\uDCF8 \u0421\u043A\u0440\u0438\u043D\u0448\u043E\u0442") return sendScreenshot(chatId)
  if (text === "\uD83D\uDD0A \u0413\u0440\u043E\u043C\u043A\u043E\u0441\u0442\u044C") return sendVolumeMenu(chatId, null)
  if (text === "\uD83D\uDD04 \u041E\u0431\u043D\u043E\u0432\u0438\u0442\u044C") return doRefresh(chatId)
}))

// ─── Callback query handler ───────────────────────────────────────────────────
bot.on("callback_query", guardCQ(async (cq) => {
  const chatId = cq.message.chat.id
  const msgId = cq.message.message_id
  const data = cq.data || ""

  // Acknowledge quickly to remove spinner
  await bot.answerCallbackQuery(cq.id).catch(() => {})

  // open:<slug>
  if (data.startsWith("open:")) {
    const slug = data.slice(5)
    try {
      await api.get("/open/" + encodeURIComponent(slug))
      await bot.answerCallbackQuery(cq.id, { text: "\u2705 \u0417\u0430\u043F\u0443\u0449\u0435\u043D\u043E!" }).catch(() => {})
    } catch (e) {
      const errText = e.response && e.response.data && e.response.data.error
        ? e.response.data.error : e.message
      await bot.sendMessage(chatId, "\u274C " + errText)
    }
    return
  }

  // fb:d:<id>  — browse directory
  if (data.startsWith("fb:d:")) {
    const dirPath = resolvePath(data.slice(5))
    if (!dirPath) return bot.sendMessage(chatId, "\u274C \u041F\u0443\u0442\u044C \u0443\u0441\u0442\u0430\u0440\u0435\u043B (\u043F\u0435\u0440\u0435\u0437\u0430\u043F\u0443\u0441\u0442\u0438\u0442\u0435 \u0431\u043E\u0442)")
    return sendFsListing(chatId, dirPath, msgId)
  }

  // fb:f:<id>  — download file
  if (data.startsWith("fb:f:")) {
    const filePath = resolvePath(data.slice(5))
    if (!filePath) return bot.sendMessage(chatId, "\u274C \u041F\u0443\u0442\u044C \u0443\u0441\u0442\u0430\u0440\u0435\u043B (\u043F\u0435\u0440\u0435\u0437\u0430\u043F\u0443\u0441\u0442\u0438\u0442\u0435 \u0431\u043E\u0442)")
    const waitMsg = await bot.sendMessage(chatId, "\u23F3 \u041E\u0442\u043F\u0440\u0430\u0432\u043B\u044F\u044E...")
    try {
      const r = await api.get("/fs/file", {
        params: { path: filePath },
        responseType: "arraybuffer"
      })
      const buf = Buffer.from(r.data)
      const name = filePath.split(/[\\/]/).pop()
      await bot.deleteMessage(chatId, waitMsg.message_id)
      return bot.sendDocument(chatId, buf, {}, { filename: name })
    } catch (e) {
      const errText = e.response && e.response.data && e.response.data.error
        ? e.response.data.error : e.message
      return bot.editMessageText("\u274C " + errText, {
        chat_id: chatId,
        message_id: waitMsg.message_id
      })
    }
  }

  // fb:big:<id>  — file too large
  if (data.startsWith("fb:big:")) {
    return bot.sendMessage(chatId, "\u274C \u0424\u0430\u0439\u043B \u0441\u043B\u0438\u0448\u043A\u043E\u043C \u0431\u043E\u043B\u044C\u0448\u043E\u0439 \u0434\u043B\u044F \u043E\u0442\u043F\u0440\u0430\u0432\u043A\u0438 \u0447\u0435\u0440\u0435\u0437 Telegram (> 45 MB)")
  }

  // sys:*
  if (data === "sys:stats") return sendSystemStats(chatId)
  if (data === "sys:procs") return sendProcesses(chatId)
  if (data === "sys:screenshot") return sendScreenshot(chatId)
  if (data === "sys:refresh") return doRefresh(chatId)

  // vol:rel:<delta>
  if (data.startsWith("vol:rel:")) {
    const delta = parseInt(data.slice(8), 10)
    try {
      await api.post("/volume", { relative: delta })
    } catch (e) {
      await bot.sendMessage(chatId, "\u274C " + e.message)
      return
    }
    return sendVolumeMenu(chatId, msgId)
  }

  // vol:abs:<value>
  if (data.startsWith("vol:abs:")) {
    const val = parseInt(data.slice(8), 10)
    try {
      await api.post("/volume", { volume: val })
    } catch (e) {
      await bot.sendMessage(chatId, "\u274C " + e.message)
      return
    }
    return sendVolumeMenu(chatId, msgId)
  }

  // vol:menu
  if (data === "vol:menu") return sendVolumeMenu(chatId, msgId)
}))

bot.on("polling_error", err => console.error("[bot] polling error:", err.message))
