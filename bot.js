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
// The hidden bedrock box the bot must sit in. It must never stand at a spawn
// point or anywhere a player walks.
const BOX_X = Number(process.env.BOX_X || 4810.5)
const BOX_Y = Number(process.env.BOX_Y || 121)
const BOX_Z = Number(process.env.BOX_Z || 4835.5)
const BOX_TOLERANCE = Number(process.env.BOX_TOLERANCE || 2)
// Vanish hides the bot from the tab list, but BattleCore's idle timer counts
// the server's player count: a vanished bot shows as 0 players and the
// instance sleeps anyway (proved on 2026-12-08, 19:36-19:50Z). So it is off
// by default; the bot hides in the sealed box instead of vanishing.
const VANISH = (process.env.VANISH || 'false').toLowerCase() === 'true'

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
let effectSent = false
let lastEffectAt = 0
let effectFailures = 0
let effectBlocked = false
let lastTpAt = 0
let tpAttempts = 0
let tpFailures = 0
let tpBlocked = false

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

function inBox (pos) {
  if (!pos) return false
  return Math.abs(pos.x - BOX_X) <= BOX_TOLERANCE &&
    Math.abs(pos.y - BOX_Y) <= BOX_TOLERANCE + 1 &&
    Math.abs(pos.z - BOX_Z) <= BOX_TOLERANCE
}

function positionOf (b) {
  const p = b && b.entity && b.entity.position
  return p ? p.toString() : 'unknown'
}

// Sends the bot to its box, then reads the position back so the run log shows
// whether it actually landed there.
function goToBox (b, why) {
  if (!b || b !== bot) return
  const pos = b.entity && b.entity.position
  if (inBox(pos)) return
  if (tpBlocked) return
  if (Date.now() - lastTpAt < 8000) return
  if (tpAttempts >= 5) {
    if (tpAttempts === 5) { tpAttempts++; log('giving up on /tp for this session') }
    return
  }
  lastTpAt = Date.now()
  tpAttempts++
  log('not in the box (' + positionOf(b) + ', ' + why + '), sending /tp ' + BOX_X + ' ' + BOX_Y + ' ' + BOX_Z)
  b.chat('/tp ' + BOX_X + ' ' + BOX_Y + ' ' + BOX_Z)
  setTimeout(() => {
    if (b !== bot) return
    const p = b.entity && b.entity.position
    log('position check: ' + positionOf(b) + (inBox(p) ? ' - IN BOX' : ' - NOT IN BOX'))
    if (inBox(p)) {
      console.log('::notice title=Bot in box::' + USERNAME + ' is at ' + positionOf(b))
    } else {
      tpFailures++
      if (tpFailures >= 2) {
        tpBlocked = true
        log('teleport is not working (last reply: ' + lastChat.slice(0, 160) + '), staying put and not retrying this session')
      }
    }
  }, 3000)
}

// Invisibility keeps the bot out of sight while it still counts as a player.
// Vanish is not an option: it drops the server's player count to 0 and the
// instance then goes to sleep.
function rawEffects (b) {
  const effects = b && b.entity && b.entity.effects
  try { return JSON.stringify(effects || {}) } catch (e) { return '?' }
}

// In this version the effect registry is 0-based and invisibility is id 13
// (minecraft-data 26.1 effects.json). Match the name too, in case a future
// version renumbers it.
function hasInvisibility (b) {
  const effects = b && b.entity && b.entity.effects
  if (!effects) return false
  const keys = Object.keys(effects)
  if (keys.indexOf('13') !== -1 || keys.indexOf('14') !== -1) return true
  return rawEffects(b).toLowerCase().indexOf('invisib') !== -1
}

function applyInvisibility (b, why) {
  if (!b || b !== bot) return
  if (effectBlocked) return
  if (Date.now() - lastEffectAt < 15000) return
  if (effectFailures >= 3) {
    effectBlocked = true
    log('invisibility is not working (last reply: ' + lastChat.slice(0, 160) + '), not retrying this session')
    return
  }
  lastEffectAt = Date.now()
  // The server answers a selector (@s) with "Selector not allowed", so the
  // command names the bot's own account instead.
  log('sending invisibility (' + why + ')')
  b.chat('/effect give ' + USERNAME + ' minecraft:invisibility infinite 0 true')
  setTimeout(() => {
    if (b !== bot) return
    const active = hasInvisibility(b)
    log('effects the client sees: ' + rawEffects(b).slice(0, 220))
    log('invisibility check: ' + (active ? 'EFFECT ACTIVE' : 'NOT ACTIVE') +
      (lastChat ? ' (last reply: ' + lastChat.slice(0, 120) + ')' : ''))
    if (active) {
      effectFailures = 0
      console.log('::notice title=Bot invisible::invisibility active on ' + USERNAME)
    } else {
      effectFailures++
    }
  }, 2500)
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
  effectSent = false
  lastEffectAt = 0
  effectFailures = 0
  effectBlocked = false
  lastTpAt = 0
  tpAttempts = 0
  tpFailures = 0
  tpBlocked = false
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
    if (VANISH && !vanishSent) {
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
    // Get out of the open and into the box, then go invisible.
    setTimeout(() => goToBox(b, 'after spawn'), 1500)
    if (!effectSent) {
      effectSent = true
      setTimeout(() => applyInvisibility(b, 'after spawn'), 2200)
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
  if (connected && bot) {
    // Stay in the box: a respawn, a world change or a fall can move the bot.
    goToBox(bot, 'periodic check')
    if (!hasInvisibility(bot)) applyInvisibility(bot, 'periodic check')
    return
  }
  if (retryTimer) return
  const since = (Date.now() - attemptStartedAt) / 1000
  if (since > ATTEMPT_TIMEOUT_SECONDS) {
    log('watchdog: attempt stalled for ' + Math.round(since) + 's')
    connect()
  }
}, 5000)

// Hard stop: a run never outlives its window, even if the connection hangs.
setTimeout(() => finish('window elapsed', 0), RUN_SECONDS * 1000)
