#!/bin/bash
# Installs or updates Ruthless Cafe. What it does, in order:
#   1. checks that this is a Mac or Linux computer with Claude Code. If Claude Code is missing, it asks
#      whether to run Anthropic's own installer for it, and then to sign you in
#   2. downloads the latest release from GitHub and checks that it arrived whole
#   3. sets it up in a new folder. If you don't have Node.js 22.13 or newer, a copy from nodejs.org goes
#      inside that folder, for the cafe only
#   4. moves an older copy aside (nothing is deleted) and brings your past runs over
#   5. opens the cafe in your browser
# It never asks for a password and changes nothing outside the cafe's folder, apart from Claude Code if
# you say yes to it, and the browser that Playwright and npm keep in their own cache folders.
#
# To put the cafe somewhere else:  RUTHLESS_HOME=~/somewhere bash install.sh
set -euo pipefail

say() { printf '%s\n' "$*"; }
stop() { printf '\n%s\n' "$*" >&2; exit 1; }

# The answer comes from the keyboard, because this script itself may be arriving on standard input
agrees() {
  local answer=""
  { printf '\n%s [y/N] ' "$1" > /dev/tty && read -r answer < /dev/tty; } 2>/dev/null || return 1
  case "$answer" in [Yy]*) ;; *) return 1 ;; esac
}
checksum() { if command -v shasum >/dev/null; then shasum -a 256 "$1" | cut -d' ' -f1; else sha256sum "$1" | cut -d' ' -f1; fi; }
node_ok() { "$1" -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit(a > 22 || (a === 22 && b >= 13) ? 0 : 1)' >/dev/null 2>&1; }
claude_here() { command -v claude >/dev/null || [ -x "$HOME/.local/bin/claude" ]; }

# Only for people without a recent Node.js. These are the checksums nodejs.org publishes for this version.
NODE_VERSION=v22.24.0
own_node() {
  local kind sum
  case "$(uname -s)-$(uname -m)" in
    Darwin-arm64) kind=darwin-arm64 sum=3c50870c74752340f1413be9b5005f1b1d71dbbe8e1a890a9425568614a75b5b ;;
    Darwin-x86_64) kind=darwin-x64 sum=c31d8e8e0312aa534472f9bbc08745cc00df11ec32038a29a52c34a486478741 ;;
    Linux-aarch64 | Linux-arm64) kind=linux-arm64 sum=c43161714546e5d65752727747aa2cec49248b03429bc26d406a8c1b097cee85 ;;
    Linux-x86_64) kind=linux-x64 sum=041b90ba23e6cdf953295aa9eb437e4eba1e161eb492d52b63c1860ae428a463 ;;
    *) return 1 ;;
  esac
  curl -fsSL --retry 2 "${RUTHLESS_NODE:-https://nodejs.org/dist}/$NODE_VERSION/node-$NODE_VERSION-$kind.tar.gz" -o "$1/node.tar.gz" || return 1
  [ "$(checksum "$1/node.tar.gz")" = "$sum" ] || return 1
  mkdir "$1/.node" && tar -xzf "$1/node.tar.gz" -C "$1/.node" --strip-components 1 && rm "$1/node.tar.gz" && node_ok "$1/.node/bin/node"
}

# Everything is in a function, so a download that's cut short runs nothing
main() {
  local release="${RUTHLESS_RELEASE:-https://github.com/amistry30/ruthless-cafe/releases/latest/download}"
  local home="${RUTHLESS_HOME:-$HOME/Ruthless-Cafe}" port="${PORT:-3000}"
  local old want got theirs

  case "$(uname -s)" in Darwin | Linux) ;; *) stop "This works on Mac and Linux. Windows hasn't been tested yet." ;; esac
  case "$home" in /*) ;; *) stop "RUTHLESS_HOME has to be a whole path, starting with /." ;; esac
  if [ -e "$home" ] && ! grep -qs '"name": "ruthless"' "$home/package.json"; then
    stop "There's already something else at $home, so nothing was changed. Move it, or choose another place with RUTHLESS_HOME."
  fi
  if curl -fs --noproxy '*' --max-time 3 "http://127.0.0.1:$port/api/jobs/current" >/dev/null 2>&1; then
    stop "The cafe is open right now. Close it first: press Control-C in its Terminal window. Then paste the line again."
  fi
  if ! claude_here; then
    say "The visitors are played by Claude Code, a program from Anthropic, and you don't have it yet."
    if agrees "Install it now, with Anthropic's own installer (https://claude.ai/install.sh)?"; then
      theirs="$(mktemp)"
      curl -fsSL https://claude.ai/install.sh -o "$theirs" && bash "$theirs" </dev/null || true
      rm -f "$theirs"
      claude_here || stop "Claude Code didn't install; the reason is above. Follow https://code.claude.com/docs/en/setup, then paste the line again."
      if agrees "Sign in to Claude now? It opens your browser, and you need a paid Claude plan."; then
        PATH="$PATH:$HOME/.local/bin" claude auth login < /dev/tty || say "Signing in didn't work. You can do it later: type claude in a new Terminal window."
      else
        say "Before your first run, open a new Terminal window, type claude and sign in."
      fi
    else
      stop "You need Claude Code first. Follow https://code.claude.com/docs/en/setup, type claude once to sign in, then paste the line again."
    fi
  fi

  export PATH="$PATH:$HOME/.local/bin" # where Anthropic's installer puts it, which this window may not know yet

  mkdir -p "$(dirname "$home")"
  new="$(mktemp -d "$home.new.XXXXXX")"
  trap 'rm -rf "$new"' EXIT # not a local variable, because this runs after main ends
  say "Downloading Ruthless Cafe..."
  curl -fsSL --retry 2 "$release/ruthless-cafe.tar.gz" -o "$new/cafe.tar.gz" || stop "The download didn't work. Check your internet connection and try again. Nothing was changed."
  want="$(curl -fsSL --retry 2 "$release/ruthless-cafe.tar.gz.sha256" | cut -d' ' -f1)" || stop "The download couldn't be checked. Try again. Nothing was changed."
  got="$(checksum "$new/cafe.tar.gz")"
  [ -n "$want" ] && [ "$want" = "$got" ] || stop "The download arrived damaged. Try again. Nothing was changed."
  tar -xzf "$new/cafe.tar.gz" -C "$new"
  rm "$new/cafe.tar.gz"

  if ! { command -v npm >/dev/null && node_ok node; }; then
    if [ -x "$home/.node/bin/npm" ] && node_ok "$home/.node/bin/node"; then
      cp -R "$home/.node" "$new/.node"
    else
      say "Downloading Node.js for the cafe. It stays inside the cafe's folder..."
      own_node "$new" || stop "Node.js couldn't be downloaded or doesn't run here. Get the LTS version from https://nodejs.org/en/download, open a new Terminal window and paste the line again. The cafe wasn't installed."
    fi
    export PATH="$new/.node/bin:$PATH"
  fi

  say "Setting it up. The first time takes a few minutes..."
  if [ -f "$home/.env" ]; then cp "$home/.env" "$new/.env"; fi
  # Lets Claude Code use the cafe's own tools in this folder, for /audit and /idea
  printf '{"enabledMcpjsonServers":["ruthless"]}\n' > "$new/.claude/settings.local.json"
  (cd "$new" && export RUTHLESS_INSTALLER=1 npm_config_update_notifier=false && npm ci --omit=dev --no-audit --no-fund --loglevel=error </dev/null && npm run -s setup </dev/null) || stop "Setting it up didn't work; the reason is above. Nothing was changed."

  # Something to double-click later. It only opens the cafe, from whatever folder it's in.
  printf '%s\n' '#!/bin/bash' 'cd "$(dirname "$0")" || exit 1' 'if [ -x .node/bin/node ]; then export PATH="$PWD/.node/bin:$PATH"; fi' 'echo "Opening Ruthless Cafe. Close this window to close the cafe."' 'exec npm run -s cafe' > "$new/Open Ruthless Cafe.command"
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
  if [ -d "$home/.node" ]; then say "  \"$home/Open Ruthless Cafe.command\""; else say "  cd \"$home\" && npm run cafe"; fi
  say "To close it, press Control-C in this window."
  say ""
  if [ -n "${RUTHLESS_NO_START:-}" ]; then return; fi
  cd "$home"
  exec "./Open Ruthless Cafe.command" </dev/null
}
main
