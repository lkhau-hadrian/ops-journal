#!/bin/zsh
# PATH is set here, not from a login shell: nvm loads from ~/.zshrc, which launchd never
# reads, so `node` wasn't found (2026-10-20). The nvm node, then Homebrew (claude, gh,
# wezterm), then the system.
export PATH="$HOME/.nvm/versions/node/v24.19.0/bin:$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
# Mission Control's heartbeat as a login service (launchd: com.opsjournal.mc-v2-heartbeat).
# Uses this checkout's heartbeat, which carries the crew cadence.
cd "${0:A:h}/../.." || exit 1
exec node --no-warnings src/cli/heartbeat.ts --interval "${HEARTBEAT_INTERVAL:-600}"
