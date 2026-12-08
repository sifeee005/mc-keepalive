// Keep-alive bot for saifpvp.battlecore.org
// Connects as a plain offline-mode player, holds the session for RUN_SECONDS,
// then disconnects cleanly so the next scheduled run takes over.
// No chat, no world interaction: it only keeps a player connected.

const mineflayer = require('mineflayer')

const HOST = process.env.MC_HOST || 'saifpvp.battlecore.org'
const PORT = Number(process.env.MC_PORT || 25565)
// This name must be on the server whitelist.
const USERNAME = process.env.MC_USERNAME || 'afk_keepalive'
// Pinned on purpose: the server's status ping advertises the Velocity proxy
// build string ("Velocity 1.7.2-26.3"), not a Minecraft version, so mineflayer
// cannot auto-detect it. The backend is Paper 26.1.2 (protocol 775).
const VERSION = process.env.MC_VERSION || '26.1'
const RUN_SECONDS = Number(process.env.RUN_SECONDS || 280)

let loggedIn = false
let finished = false

function log (...args) {
  console.log(new Date().toISOString(), ...args)
}

function finish (reason, code) {
  if (finished) return
  finished = true
  log('finish:', reason)
  try { bot.quit() } catch (e) { /* already gone */ }
  setTimeout(() => process.exit(code), 1000)
}

const bot = mineflayer.createBot({
  host: HOST,
  port: PORT,
  username: USERNAME,
  version: VERSION,
  auth: 'offline',
  hideErrors: false
})

bot.on('login', () => {
  loggedIn = true
  log('login ok as', bot.username, 'version', bot.version)
})

bot.on('spawn', () => {
  log('spawned at', bot.entity && bot.entity.position && bot.entity.position.toString())
  console.log('::notice title=Bot connected::' + USERNAME + ' is connected to ' + HOST)
  setTimeout(() => finish('run window elapsed', 0), RUN_SECONDS * 1000)
})

bot.on('kicked', (reason) => {
  log('kicked:', typeof reason === 'string' ? reason : JSON.stringify(reason))
  // A kick after a successful login is not a workflow failure: the next
  // scheduled run reconnects. A kick before login (whitelist, server full)
  // is worth failing on so it shows up in the run history.
  finish('kicked', loggedIn ? 0 : 1)
})

bot.on('error', (err) => {
  log('error:', err && err.message)
})

bot.on('end', (reason) => {
  log('connection ended:', reason)
  finish('end', loggedIn ? 0 : 1)
})

// Never logged in within 60s: the server is down, unreachable or refusing us.
setTimeout(() => {
  if (!loggedIn) finish('no login within 60s', 1)
}, 60000)
