#!/bin/zsh
# PATH is set here, not from a login shell: nvm loads from ~/.zshrc, which launchd never
# reads, so `node` wasn't found (2026-10-20). The nvm node, then Homebrew (claude, gh,
# wezterm), then the system.
export PATH="$HOME/.nvm/versions/node/v24.19.0/bin:$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
# Mission Control V2 on :3010 as a login service (launchd: com.opsjournal.mc-v2-app).
cd "${0:A:h}/../../v2" || exit 1
exec npx next dev -p 3010
