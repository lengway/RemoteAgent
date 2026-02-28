const path = require("path")
const os = require("os")
const fs = require("fs")
const { exec } = require("child_process")
const express = require("express")
const basicAuth = require("basic-auth")
const si = require("systeminformation")
const screenshot = require("screenshot-desktop")
const { loadConfig, loadWhitelist, addToWhitelist, removeFromWhitelist } = require("./config")

const cfg = loadConfig()

const desktopPath = path.join(os.homedir(), "Desktop")
const publicDesktopPath = "C:\\Users\\Public\\Desktop"
const desktopPaths = [desktopPath, publicDesktopPath]
const PORT = 3000
const FILE_SIZE_LIMIT = 45 * 1024 * 1024 // 45 MB

const app = express()
app.use(express.json())

// ─── Middleware: API key ───────────────────────────────────────────────────────
function requireApiKey(req, res, next) {
  const key = req.headers["x-api-key"]
  if (!key || key !== cfg.apiKey) return res.status(401).json({ ok: false, error: "Unauthorized" })
  next()
}

// ─── Middleware: Basic auth (admin) ───────────────────────────────────────────
function requireAdmin(req, res, next) {
  const creds = basicAuth(req)
  if (!creds || creds.name !== cfg.adminUser || creds.pass !== cfg.adminPass) {
    res.set("WWW-Authenticate", 'Basic realm="RemoteAgent Admin"')
    return res.status(401).send("Unauthorized")
  }
  next()
}

// ─── Shortcut index ───────────────────────────────────────────────────────────
let shortcutIndex = {}

function slugify(name) {
  return name
    .toLowerCase()
    .replace(/\.lnk$/i, "")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9\-]/g, "")
    .replace(/-{2,}/g, "-")
    .replace(/^-+|-+$/g, "")
}

// Resolve all .lnk files on the Desktop via WScript.Shell (PowerShell)
function buildIndex() {
  return new Promise((resolve, reject) => {
    // Read both user desktop and public desktop in parallel
    Promise.all(
      desktopPaths.map(dir =>
        new Promise(res => {
          fs.readdir(dir, (err, files) => {
            if (err) return res([]) // silently skip if dir doesn't exist
            res(files.filter(f => f.endsWith(".lnk")).map(f => ({ dir, f })))
          })
        })
      )
    ).then(results => {
      // Flatten and deduplicate by filename (user desktop wins)
      const seen = new Set()
      const lnkFiles = results.flat().filter(({ f }) => {
        if (seen.has(f)) return false
        seen.add(f)
        return true
      })

      if (lnkFiles.length === 0) {
        shortcutIndex = {}
        return resolve(shortcutIndex)
      }

      // Build a PowerShell script that resolves every shortcut and emits JSON
      const entries = lnkFiles
        .map(({ dir, f }) => {
          const full = path.join(dir, f).replace(/'/g, "''")
          const safe = f.replace(/'/g, "''")
          return (
            `try {\n` +
            `  $lnk = $sh.CreateShortcut('${full}')\n` +
            `  $list += [PSCustomObject]@{ name='${safe}'; lnkPath='${full}'; target=$lnk.TargetPath; args=$lnk.Arguments; desc=$lnk.Description }\n` +
            `} catch {\n` +
            `  $list += [PSCustomObject]@{ name='${safe}'; lnkPath='${full}'; target=''; args=''; desc='' }\n` +
            `}`
          )
        })
        .join("\n")

      const psScript =
        `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8\n` +
        `$OutputEncoding = [System.Text.Encoding]::UTF8\n` +
        `$sh = New-Object -ComObject WScript.Shell\n` +
        `$list = @()\n` +
        entries + "\n" +
        `$list | ConvertTo-Json -Compress`

      // Write with UTF-8 BOM so PowerShell parses Cyrillic filenames correctly
      const bom = Buffer.from([0xEF, 0xBB, 0xBF])
      const scriptBuf = Buffer.concat([bom, Buffer.from(psScript, "utf8")])
      const tmpFile = path.join(os.tmpdir(), "rmagent_shortcuts.ps1")
      fs.writeFile(tmpFile, scriptBuf, writeErr => {
        if (writeErr) return reject(writeErr)

        exec(
          `powershell -ExecutionPolicy Bypass -File "${tmpFile}"`,
          { maxBuffer: 1024 * 1024, encoding: "buffer" },
          (execErr, stdoutBuf) => {
            if (execErr) return reject(execErr)
            const stdout = stdoutBuf.toString("utf8")
            try {
              let parsed = JSON.parse(stdout.trim())
              if (!Array.isArray(parsed)) parsed = [parsed]

              shortcutIndex = {}
              const skipped = []
              let cyrillicCounter = 0
              parsed.forEach(item => {
                const cleanName = item.name.replace(/\.lnk$/i, "")
                let slug = slugify(cleanName)
                if (!slug || slug === "-") {
                  cyrillicCounter++
                  slug = `cyrillic-lnk-${cyrillicCounter}`
                  skipped.push({ file: item.name, slug })
                }
                shortcutIndex[slug] = {
                  name: cleanName,
                  slug,
                  lnkPath: item.lnkPath,
                  target: item.target || "",
                  args: item.args || "",
                  description: item.desc || ""
                }
              })

              console.log(`\n[index] ── Slug map (${Object.keys(shortcutIndex).length} total, ${skipped.length} fallback) ──`)
              Object.values(shortcutIndex).forEach(e =>
                console.log(`  ✓  ${e.slug.padEnd(30)} <- "${e.name}"`)
              )
              if (skipped.length > 0) {
                console.log(`\n  Fallback slugs (Cyrillic/unreadable names):`)
                skipped.forEach(({ file, slug }) => console.log(`  ~  ${slug.padEnd(30)} <- "${file}"`))
              }
              console.log(`[index] ──────────────────────────────────────────\n`)
              resolve(shortcutIndex)
            } catch (parseErr) {
              reject(new Error("Failed to parse PowerShell output: " + parseErr.message))
            }
          })
        })
    }).catch(reject)
  })
}

// ─── Admin panel ──────────────────────────────────────────────────────────────
app.use("/admin", requireAdmin, express.static(path.join(__dirname, "admin")))
app.get("/admin/api/whitelist", requireAdmin, (req, res) => res.json(loadWhitelist()))
app.get("/admin/api/config", requireAdmin, (req, res) => res.json({ apiKey: cfg.apiKey }))
app.post("/admin/api/whitelist", requireAdmin, (req, res) => {
  const { chatId } = req.body
  if (!chatId) return res.status(400).json({ ok: false, error: "chatId required" })
  addToWhitelist(chatId)
  res.json({ ok: true, whitelist: loadWhitelist() })
})
app.delete("/admin/api/whitelist/:chatId", requireAdmin, (req, res) => {
  removeFromWhitelist(req.params.chatId)
  res.json({ ok: true, whitelist: loadWhitelist() })
})

// ─── Shortcut routes ──────────────────────────────────────────────────────────
app.get("/shortcuts", requireApiKey, (req, res) => res.json(Object.values(shortcutIndex)))
app.get("/shortcuts/refresh", requireApiKey, async (req, res) => {
  try { await buildIndex(); res.json({ ok: true, count: Object.keys(shortcutIndex).length }) }
  catch (e) { res.status(500).json({ ok: false, error: e.message }) }
})
app.post("/shortcuts/refresh", requireApiKey, async (req, res) => {
  try { await buildIndex(); res.json({ ok: true, count: Object.keys(shortcutIndex).length }) }
  catch (e) { res.status(500).json({ ok: false, error: e.message }) }
})
app.get("/slugs", requireApiKey, (req, res) =>
  res.json(Object.values(shortcutIndex).map(e => ({ slug: e.slug, name: e.name })))
)
function launchEntry(entry, res) {
  exec(`start "" "${entry.lnkPath}"`, { shell: "cmd.exe" }, err => {
    if (err) return res.status(500).json({ ok: false, error: err.message })
    res.json({ ok: true, launched: entry.name, target: entry.target })
  })
}
function openShortcut(req, res) {
  const entry = shortcutIndex[req.params.slug]
  if (!entry) {
    const match = Object.values(shortcutIndex).find(e => e.name.toLowerCase() === req.params.slug.toLowerCase())
    if (!match) return res.status(404).json({ ok: false, error: `No shortcut: "${req.params.slug}"`, available: Object.keys(shortcutIndex) })
    return launchEntry(match, res)
  }
  launchEntry(entry, res)
}
app.get("/open/:slug", requireApiKey, openShortcut)
app.post("/open/:slug", requireApiKey, openShortcut)

// ─── File system ──────────────────────────────────────────────────────────────
app.get("/fs/list", requireApiKey, (req, res) => {
  const dir = req.query.path || os.homedir()
  fs.readdir(dir, { withFileTypes: true }, (err, entries) => {
    if (err) return res.status(400).json({ ok: false, error: err.message })
    const result = entries.map(e => {
      const fullPath = path.join(dir, e.name)
      let size = null
      if (e.isFile()) { try { size = fs.statSync(fullPath).size } catch {} }
      return { name: e.name, type: e.isDirectory() ? "dir" : "file", size, tooLarge: size !== null && size > FILE_SIZE_LIMIT, path: fullPath }
    })
    result.sort((a, b) => (a.type !== b.type ? (a.type === "dir" ? -1 : 1) : a.name.localeCompare(b.name)))
    res.json({ ok: true, path: dir, parent: path.dirname(dir), entries: result })
  })
})
app.get("/fs/file", requireApiKey, (req, res) => {
  const filePath = req.query.path
  if (!filePath) return res.status(400).json({ ok: false, error: "path required" })
  let stat
  try { stat = fs.statSync(filePath) } catch (e) { return res.status(404).json({ ok: false, error: e.message }) }
  if (!stat.isFile()) return res.status(400).json({ ok: false, error: "Not a file" })
  if (stat.size > FILE_SIZE_LIMIT) return res.status(413).json({ ok: false, error: `Too large: ${(stat.size / 1024 / 1024).toFixed(1)} MB (max 45 MB)` })
  res.setHeader("Content-Disposition", `attachment; filename="${path.basename(filePath)}"`)
  res.setHeader("Content-Length", stat.size)
  fs.createReadStream(filePath).pipe(res)
})

// ─── System stats & processes ─────────────────────────────────────────────────
app.get("/system/stats", requireApiKey, async (req, res) => {
  try {
    const [cpu, mem, disk, net, gpuData, load] = await Promise.all([
      si.cpu(), si.mem(), si.fsSize(), si.networkStats(), si.graphics(), si.currentLoad()
    ])
    res.json({
      ok: true,
      cpu: { model: `${cpu.manufacturer} ${cpu.brand}`, cores: cpu.physicalCores, threads: cpu.cores, load: Math.round(load.currentLoad) },
      ram: { total: mem.total, used: mem.used, free: mem.free, usedPercent: Math.round((mem.used / mem.total) * 100) },
      disk: disk.map(d => ({ fs: d.fs, mount: d.mount, size: d.size, used: d.used, usedPercent: Math.round(d.use) })),
      network: { rx_bytes: net.reduce((s, n) => s + (n.rx_bytes || 0), 0), tx_bytes: net.reduce((s, n) => s + (n.tx_bytes || 0), 0) },
      gpu: gpuData.controllers.map(g => ({ model: g.model, vram: g.vram, vendor: g.vendor }))
    })
  } catch (e) { res.status(500).json({ ok: false, error: e.message }) }
})
app.get("/system/processes", requireApiKey, async (req, res) => {
  try {
    const data = await si.processes()
    const top = data.list.sort((a, b) => b.cpu - a.cpu).slice(0, 40).map(p => ({ pid: p.pid, name: p.name, cpu: p.cpu, mem: p.mem }))
    res.json({ ok: true, count: data.all, top })
  } catch (e) { res.status(500).json({ ok: false, error: e.message }) }
})

// ─── Screenshot ───────────────────────────────────────────────────────────────
app.get("/screenshot", requireApiKey, async (req, res) => {
  try {
    const imgBuf = await screenshot({ format: "png" })
    res.setHeader("Content-Type", "image/png")
    res.send(imgBuf)
  } catch (e) { res.status(500).json({ ok: false, error: e.message }) }
})

// ─── Volume ───────────────────────────────────────────────────────────────────
// Inline C# loaded once per PowerShell call via Add-Type
const VOLUME_TYPE = `
Add-Type -TypeDefinition @"
using System.Runtime.InteropServices;
[Guid("5CDF2C82-841E-4546-9722-0CF74078229A"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioEndpointVolume {
  int _a();int _b();int _c();int _d();
  int SetMasterVolumeLevelScalar(float fLevel, System.Guid pguidEventContext);
  int _e();
  int GetMasterVolumeLevelScalar(out float pfLevel);
  int _f();int _g();int _h();int _i();
  int SetMute([MarshalAs(UnmanagedType.Bool)] bool bMute, System.Guid pguidEventContext);
  int GetMute(out bool pbMute);
}
[Guid("D666063F-1587-4E43-81F1-B948E807363F"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice { int Activate(ref System.Guid id, int clsCtx, int p, out IAudioEndpointVolume aev); }
[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator { int _x(); int GetDefaultAudioEndpoint(int d, int r, out IMMDevice e); }
[ComImport,Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDevEnumCom {}
public class RMAudio {
  static System.Guid IID = typeof(IAudioEndpointVolume).GUID;
  static IAudioEndpointVolume Epv() {
    var en = new MMDevEnumCom() as IMMDeviceEnumerator;
    IMMDevice dev; en.GetDefaultAudioEndpoint(0,1,out dev);
    IAudioEndpointVolume epv; dev.Activate(ref IID,23,0,out epv); return epv;
  }
  public static float Get() { float v; Epv().GetMasterVolumeLevelScalar(out v); return v; }
  public static void Set(float l) { Epv().SetMasterVolumeLevelScalar(l, System.Guid.Empty); }
}
"@ -Language CSharp`

function runVolumePsScript(psCode) {
  return new Promise((resolve, reject) => {
    const script = VOLUME_TYPE + "\n" + psCode
    const bom = Buffer.from([0xEF, 0xBB, 0xBF])
    const tmpFile = path.join(os.tmpdir(), "rmagent_vol.ps1")
    fs.writeFile(tmpFile, Buffer.concat([bom, Buffer.from(script, "utf8")]), () => {
      exec(`powershell -ExecutionPolicy Bypass -File "${tmpFile}"`, { encoding: "utf8" }, (err, stdout, stderr) => {
        if (err) return reject(new Error((stderr || err.message).trim()))
        resolve(stdout.trim())
      })
    })
  })
}
app.get("/volume", requireApiKey, async (req, res) => {
  try {
    const out = await runVolumePsScript("[Math]::Round([RMAudio]::Get() * 100)")
    res.json({ ok: true, volume: parseInt(out) })
  } catch (e) { res.status(500).json({ ok: false, error: e.message }) }
})
app.post("/volume", requireApiKey, async (req, res) => {
  let level
  if (req.body.relative !== undefined) {
    // relative adjustment: first get current volume then add delta
    try {
      const out = await runVolumePsScript("[Math]::Round([RMAudio]::Get() * 100)")
      const current = parseInt(out) || 0
      level = Math.max(0, Math.min(100, current + Number(req.body.relative)))
    } catch (e) { return res.status(500).json({ ok: false, error: e.message }) }
  } else {
    // absolute: accept volume or level field
    const raw = req.body.volume !== undefined ? req.body.volume : req.body.level
    level = Math.max(0, Math.min(100, Number(raw)))
    if (isNaN(level)) return res.status(400).json({ ok: false, error: "volume (0-100) or relative required" })
  }
  try {
    await runVolumePsScript(`[RMAudio]::Set([float]${(level / 100).toFixed(4)})`)
    res.json({ ok: true, volume: level })
  } catch (e) { res.status(500).json({ ok: false, error: e.message }) }
})

// ─── Boot ─────────────────────────────────────────────────────────────────────
buildIndex()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`\nRemoteAgent server → http://localhost:${PORT}`)
      console.log(`Admin panel        → http://localhost:${PORT}/admin`)
      console.log(`  user: ${cfg.adminUser}  pass: ${cfg.adminPass}\n`)
    })
  })
  .catch(err => { console.error("Boot failed:", err.message); process.exit(1) })