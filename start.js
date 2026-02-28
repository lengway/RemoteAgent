const { spawn } = require("child_process")

function run(label, file) {
  const proc = spawn("node", [file], { stdio: "pipe" })

  proc.stdout.on("data", buf =>
    buf.toString().split("\n").filter(l => l.trim()).forEach(l =>
      console.log(`[${label}] ${l}`)
    )
  )

  proc.stderr.on("data", buf =>
    buf.toString().split("\n").filter(l => l.trim()).forEach(l =>
      console.error(`[${label}] ${l}`)
    )
  )

  proc.on("exit", code => {
    console.error(`[${label}] process exited with code ${code}. Restarting in 3s…`)
    setTimeout(() => run(label, file), 3000)
  })

  return proc
}

console.log("Starting RemoteAgent…")
run("server", "server.js")

// Give the server 1.5s to boot before starting the bot
setTimeout(() => run("bot", "bot.js"), 1500)
