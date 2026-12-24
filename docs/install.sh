#!/bin/bash
# Installs or updates Ruthless Cafe. What it does, in order:
#   1. checks that this is a Mac or Linux computer with Node.js and Claude Code
#   2. downloads the latest release from GitHub and checks that it arrived whole
#   3. sets it up in a new folder
#   4. moves an older copy aside (nothing is deleted) and brings your past runs over
#   5. opens the cafe in your browser
# It never asks for a password and changes nothing outside the cafe's folder, apart from the browser
# that Playwright and npm keep in their own cache folders.
#
# To put the cafe somewhere else:  RUTHLESS_HOME=~/somewhere bash install.sh
set -euo pipefail

say() { printf '%s\n' "$*"; }
stop() { printf '\n%s\n' "$*" >&2; exit 1; }

# Everything is in a function, so a download that's cut short runs nothing
main() {
  local release="${RUTHLESS_RELEASE:-https://github.com/amistry30/ruthless-cafe/releases/latest/download}"
  local home="${RUTHLESS_HOME:-$HOME/Ruthless-Cafe}" port="${PORT:-3000}"
  local old want got

  case "$(uname -s)" in Darwin | Linux) ;; *) stop "This works on Mac and Linux. Windows hasn't been tested yet." ;; esac
  case "$home" in /*) ;; *) stop "RUTHLESS_HOME has to be a whole path, starting with /." ;; esac
  if [ -e "$home" ] && ! grep -qs '"name": "ruthless"' "$home/package.json"; then
    stop "There's already something else at $home, so nothing was changed. Move it, or choose another place with RUTHLESS_HOME."
  fi
  command -v node >/dev/null && command -v npm >/dev/null || stop "You need Node.js first. Get the LTS version from https://nodejs.org/en/download, open a new Terminal window and paste the line again."
  node -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit(a > 22 || (a === 22 && b >= 13) ? 0 : 1)' || stop "Your Node.js ($(node --version)) is too old. Get the LTS version from https://nodejs.org/en/download, open a new Terminal window and paste the line again."
  command -v claude >/dev/null || [ -x "$HOME/.local/bin/claude" ] || stop "You need Claude Code first. Follow https://code.claude.com/docs/en/setup, type claude once to sign in, then paste the line again."
  if curl -fs --noproxy '*' --max-time 3 "http://127.0.0.1:$port/api/jobs/current" >/dev/null 2>&1; then
    stop "The cafe is open right now. Close it first: press Control-C in its Terminal window. Then paste the line again."
  fi

  mkdir -p "$(dirname "$home")"
  new="$(mktemp -d "$home.new.XXXXXX")"
  trap 'rm -rf "$new"' EXIT # not a local variable, because this runs after main ends
  say "Downloading Ruthless Cafe..."
  curl -fsSL --retry 2 "$release/ruthless-cafe.tar.gz" -o "$new/cafe.tar.gz" || stop "The download didn't work. Check your internet connection and try again. Nothing was changed."
  want="$(curl -fsSL --retry 2 "$release/ruthless-cafe.tar.gz.sha256" | cut -d' ' -f1)" || stop "The download couldn't be checked. Try again. Nothing was changed."
  if command -v shasum >/dev/null; then got="$(shasum -a 256 "$new/cafe.tar.gz" | cut -d' ' -f1)"; else got="$(sha256sum "$new/cafe.tar.gz" | cut -d' ' -f1)"; fi
  [ -n "$want" ] && [ "$want" = "$got" ] || stop "The download arrived damaged. Try again. Nothing was changed."
  tar -xzf "$new/cafe.tar.gz" -C "$new"
  rm "$new/cafe.tar.gz"

  say "Setting it up. The first time takes a few minutes..."
  if [ -f "$home/.env" ]; then cp "$home/.env" "$new/.env"; fi
  # Lets Claude Code use the cafe's own tools in this folder, for /audit and /idea
  printf '{"enabledMcpjsonServers":["ruthless"]}\n' > "$new/.claude/settings.local.json"
  (cd "$new" && export RUTHLESS_INSTALLER=1 npm_config_update_notifier=false && npm ci --omit=dev --no-audit --no-fund --loglevel=error </dev/null && npm run -s setup </dev/null) || stop "Setting it up didn't work; the reason is above. Nothing was changed."

  # Something to double-click later. It only opens the cafe, from whatever folder it's in.
  printf '%s\n' '#!/bin/bash' 'cd "$(dirname "$0")" || exit 1' 'echo "Opening Ruthless Cafe. Close this window to close the cafe."' 'exec npm run -s cafe' > "$new/Open Ruthless Cafe.command"
  chmod 755 "$new/Open Ruthless Cafe.command"

  if [ -e "$home" ]; then
    old="$home-old-$(date +%Y%m%d%H%M%S)"
    mv "$home" "$old"
    # Moved, not copied, so a run you delete later isn't still in an old folder
    if [ -d "$old/data" ]; then mv "$old/data" "$new/data"; fi
    say "Your past runs came along. The older version is in $old, and you can delete it."
  fi
  chmod 755 "$new"
  mv "$new" "$home"
  trap - EXIT

  say ""
  say "Ruthless Cafe is ready."
  if [ "$(uname -s)" = Darwin ]; then
    say "To open it again later, double-click \"Open Ruthless Cafe\" in $home."
    say "Or paste:"
  else
    say "To open it again later, paste:"
  fi
  say "  cd \"$home\" && npm run cafe"
  say "To close it, press Control-C in this window."
  say ""
  if [ -n "${RUTHLESS_NO_START:-}" ]; then return; fi
  cd "$home"
  exec npm run -s cafe </dev/null
}
main
