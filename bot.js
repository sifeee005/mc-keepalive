// Keep-alive bot for saifpvp.battlecore.org
//
// Keeps one player connected so BattleCore's free tier never sees the server
// empty long enough to shut it down. Each scheduled run stays alive for its
// whole window and retries the login if the name is already in use, so a new
// run takes the session over the moment the previous run disconnects.
// No chat, no movement, no interaction with the world, plugins or config.

const mineflayer = require('mineflayer')

const HOST = process.env.MC_HOST || 'saifpvp.battlecore.org'
const PORT = Number(process.env.MC_PORT || 25565)
// Must be on the server whitelist.
const USERNAME = process.env.MC_USERNAME || 'afk_keepalive'
// Pinned on purpose: the status ping advertises the Velocity proxy build
// string ("Velocity 1.7.2-26.3"), not a Minecraft version, so auto-detect
// cannot work. The backend is Paper 26.1.2 (protocol 775).
const VERSION = process.env.MC_VERSION || '26.1'
// Total time this run may hold or wait for the session.
const RUN_SECONDS = Number(process.env.RUN_SECONDS || 1680)
// How often to retry while another run still holds the name.
const RETRY_SECONDS = Number(process.env.RETRY_SECONDS || 20)

const started = Date.now()
let bot = null
let finished = false
let attempts = 0

const log = (...a) => console.log(new Date().toISOString(), ...a)
const elapsed = () => Math.round((Date.now() - started) / 1000)

function finish (reason, code) {
  if (finished) return
  finished = true
  log('finish:', reason, '-', elapsed() + 's elapsed,', attempts, 'attempt(s)')
  try { if (bot) bot.quit() } catch (e) { /* already gone */ }
  setTimeout(() => process.exit(code), 800)
}

function retryLater (why) {
  if (finished) return
  const left = RUN_SECONDS - elapsed()
  if (left <= RETRY_SECONDS + 5) return finish('window elapsed', 0)
  log('retrying in ' + RETRY_SECONDS + 's (' + why + ')')
  setTimeout(connect, RETRY_SECONDS * 1000)
}

function connect () {
  if (finished) return
  if (elapsed() >= RUN_SECONDS) return finish('window elapsed', 0)
  attempts++
  log('connect attempt', attempts)
  bot = mineflayer.createBot({
    host: HOST,
    port: PORT,
    username: USERNAME,
    version: VERSION,
    auth: 'offline',
    hideErrors: false
  })

  bot.on('login', () => log('login ok as', bot.username, 'version', bot.version))

  bot.on('spawn', () => {
    log('spawned at', bot.entity && bot.entity.position && bot.entity.position.toString())
    console.log('::notice title=Bot connected::' + USERNAME + ' is connected to ' + HOST)
  })

  bot.on('kicked', (reason) => {
    log('kicked:', typeof reason === 'string' ? reason : JSON.stringify(reason))
    retryLater('kicked')
  })

  bot.on('error', (err) => log('error:', err && err.message))

  bot.on('end', (reason) => {
    log('connection ended:', reason)
    retryLater('ended')
  })
}

connect()

// Hard stop: a run never outlives its window, even if the connection hangs.
setTimeout(() => finish('window elapsed', 0), RUN_SECONDS * 1000)
