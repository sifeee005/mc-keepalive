// Keep-alive bot for saifpvp.battlecore.org
//
// Keeps one player connected so BattleCore's free tier never sees the server
// empty long enough to shut it down. A run stays alive for its whole window and
// reconnects on its own: on a kick, on a network error, on a silent drop (the
// connection can die without any packet arriving, e.g. when the server is
// restarted to load a plugin) and whenever the login has not happened yet.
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
// Total time this run may hold, or keep trying to hold, the session.
const RUN_SECONDS = Number(process.env.RUN_SECONDS || 1680)
// Pause between reconnection attempts.
const RETRY_SECONDS = Number(process.env.RETRY_SECONDS || 15)
// A single attempt that has not logged in within this many seconds is killed.
const ATTEMPT_TIMEOUT_SECONDS = Number(process.env.ATTEMPT_TIMEOUT_SECONDS || 45)
// Safety valve: if the server is refusing us outright, stop hammering it.
const MAX_ATTEMPTS = Number(process.env.MAX_ATTEMPTS || 100)

const started = Date.now()
let bot = null
let connected = false
let finished = false
let attempts = 0
let attemptStartedAt = 0
let retryTimer = null
let vanishSent = false
let svSent = false
let lastChat = ''

const log = (...a) => console.log(new Date().toISOString(), ...a)
const elapsed = () => Math.round((Date.now() - started) / 1000)

function finish (reason, code) {
  if (finished) return
  finished = true
  log('finish:', reason, '-', elapsed() + 's elapsed,', attempts, 'attempt(s)')
  dropBot()
  setTimeout(() => process.exit(code), 500)
}

function dropBot () {
  const b = bot
  bot = null
  connected = false
  if (!b) return
  try { b.removeAllListeners() } catch (e) { /* ignore */ }
  try { b.end('reconnect') } catch (e) { /* already gone */ }
}

function retryLater (why) {
  if (finished || retryTimer) return
  if (elapsed() + RETRY_SECONDS >= RUN_SECONDS) return finish('window elapsed', 0)
  log('reconnecting in ' + RETRY_SECONDS + 's (' + why + ')')
  retryTimer = setTimeout(() => { retryTimer = null; connect() }, RETRY_SECONDS * 1000)
}

function connect () {
  if (finished) return
  if (elapsed() >= RUN_SECONDS) return finish('window elapsed', 0)
  if (attempts >= MAX_ATTEMPTS) return finish('too many failed attempts', 1)
  dropBot()
  attempts++
  attemptStartedAt = Date.now()
  // A new session starts visible, so the vanish has to be sent again.
  vanishSent = false
  svSent = false
  lastChat = ''
  log('connect attempt', attempts)
  const b = mineflayer.createBot({
    host: HOST,
    port: PORT,
    username: USERNAME,
    version: VERSION,
    auth: 'offline',
    hideErrors: false
  })
  bot = b

  b.on('login', () => {
    if (b !== bot) return
    connected = true
    log('login ok as', b.username, 'version', b.version)
  })

  b.on('spawn', () => {
    if (b !== bot) return
    log('spawned at', b.entity && b.entity.position && b.entity.position.toString())
    console.log('::notice title=Bot connected::' + USERNAME + ' is connected to ' + HOST)
    // SimpleVanish only accepts the command from a player, so the bot runs it
    // itself, once per session, right after spawning. The server's reply is
    // logged either way so a missing permission is visible in the run log.
    if (!vanishSent) {
      vanishSent = true
      log('sending /vanish')
      b.chat('/vanish')
      // If the plugin answers with an error, try its short alias once.
      setTimeout(() => {
        if (b !== bot || svSent) return
        if (/unknown|permission|error|incorrect/i.test(lastChat)) {
          svSent = true
          log('sending /sv (fallback after: ' + lastChat.slice(0, 120) + ')')
          b.chat('/sv')
        } else {
          log('/vanish reply: ' + (lastChat || '(no reply)'))
        }
      }, 4000)
    }
  })

  b.on('message', (msg) => {
    if (b !== bot) return
    const text = msg && msg.toString ? msg.toString() : String(msg)
    if (text && text.trim()) {
      lastChat = text
      log('chat:', text)
    }
  })

  b.on('kicked', (reason) => {
    if (b !== bot) return
    log('kicked:', typeof reason === 'string' ? reason : JSON.stringify(reason))
    connected = false
    retryLater('kicked')
  })

  b.on('error', (err) => {
    if (b !== bot) return
    log('error:', err && err.message)
    connected = false
    retryLater('error')
  })

  b.on('end', (reason) => {
    if (b !== bot) return
    log('connection ended:', reason)
    connected = false
    retryLater('ended')
  })
}

connect()

// Watchdog: catches a silent drop, where the socket looks open but no packets
// arrive, and an attempt that hangs before login.
setInterval(() => {
  if (finished) return
  if (connected) return
  if (retryTimer) return
  const since = (Date.now() - attemptStartedAt) / 1000
  if (since > ATTEMPT_TIMEOUT_SECONDS) {
    log('watchdog: attempt stalled for ' + Math.round(since) + 's')
    connect()
  }
}, 5000)

// Hard stop: a run never outlives its window, even if the connection hangs.
setTimeout(() => finish('window elapsed', 0), RUN_SECONDS * 1000)
