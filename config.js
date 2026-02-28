const fs = require("fs")
const path = require("path")
const crypto = require("crypto")

const CONFIG_FILE = path.join(__dirname, "data", "config.json")
const WHITELIST_FILE = path.join(__dirname, "data", "whitelist.json")

// Ensure data dir exists
if (!fs.existsSync(path.join(__dirname, "data"))) {
  fs.mkdirSync(path.join(__dirname, "data"))
}

// Load or generate config
function loadConfig() {
  if (fs.existsSync(CONFIG_FILE)) {
    return JSON.parse(fs.readFileSync(CONFIG_FILE, "utf8"))
  }
  const cfg = {
    apiKey: crypto.randomBytes(32).toString("hex"),
    adminUser: "admin",
    adminPass: crypto.randomBytes(8).toString("hex")
  }
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2))
  console.log("\n[config] Generated new config:")
  console.log(`  API Key   : ${cfg.apiKey}`)
  console.log(`  Admin user: ${cfg.adminUser}`)
  console.log(`  Admin pass: ${cfg.adminPass}`)
  console.log(`  (saved to data/config.json)\n`)
  return cfg
}

// Whitelist helpers
function loadWhitelist() {
  if (!fs.existsSync(WHITELIST_FILE)) {
    fs.writeFileSync(WHITELIST_FILE, JSON.stringify([]))
  }
  return JSON.parse(fs.readFileSync(WHITELIST_FILE, "utf8"))
}

function saveWhitelist(list) {
  fs.writeFileSync(WHITELIST_FILE, JSON.stringify(list, null, 2))
}

function isAllowed(chatId) {
  const list = loadWhitelist()
  return list.includes(String(chatId))
}

function addToWhitelist(chatId) {
  const list = loadWhitelist()
  const id = String(chatId)
  if (!list.includes(id)) {
    list.push(id)
    saveWhitelist(list)
  }
}

function removeFromWhitelist(chatId) {
  const list = loadWhitelist().filter(id => id !== String(chatId))
  saveWhitelist(list)
}

module.exports = {
  loadConfig,
  loadWhitelist,
  isAllowed,
  addToWhitelist,
  removeFromWhitelist
}
