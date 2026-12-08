# mc-keepalive

Keeps the BattleCore Minecraft server `saifpvp.battlecore.org` from going to sleep.

BattleCore's free tier shuts an instance down a couple of minutes after the last
player leaves, and wakes it again when someone joins. A connected player stops the
shutdown, so this repo runs a small [mineflayer](https://github.com/PrismarineJS/mineflayer)
bot on a GitHub Actions schedule.

## How it runs

`.github/workflows/keepalive.yml` starts every 5 minutes (GitHub's shortest cron
interval) and each run keeps one player connected for about 4m40s, so the server
never sits empty long enough to sleep.

The bot does nothing but log in: no chat, no movement, no interaction with the
world, plugins or config. It exits cleanly at the end of its window so the next
scheduled run can reconnect.

## Settings

`bot.js` reads these environment variables (defaults in brackets):

| Variable | Default | Notes |
| --- | --- | --- |
| `MC_HOST` | `saifpvp.battlecore.org` | |
| `MC_PORT` | `25565` | |
| `MC_USERNAME` | `afk_keepalive` | Must be on the server whitelist |
| `MC_VERSION` | `26.1` | Pinned: the status ping reports the Velocity proxy build string, so auto-detect fails |
| `RUN_SECONDS` | `280` | How long one run holds the connection |

## Notes

- The server is in offline mode, so the bot logs in with `auth: 'offline'` and a
  plain username. The username has to be whitelisted, or the server kicks it.
- GitHub disables a scheduled workflow after 60 days without repository activity,
  and scheduled runs can start a few minutes late when GitHub is busy.
- Actions minutes are free for public repositories on standard runners.
