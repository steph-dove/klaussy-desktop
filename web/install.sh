#!/bin/sh
# Copyright 2026 Dovatech LLC. SPDX-License-Identifier: LicenseRef-Sustainable-Use-1.0
# Installs Maussian's local helper on macOS or Linux, for using Maussian in a
# browser without the desktop app:
#
#   curl -fsSL https://desktop.maussian.ai/desktop/install.sh | sh
#
# This file is a template. scripts/build-web-ui.js fills in the release below
# from web/helper-release.json (scripts/release-helper.js writes that), so the
# archive's checksum comes from desktop.maussian.ai, not from where it downloads.
#
# It downloads the archive for this computer (scripts/build-helper.js builds
# them), checks it, unpacks it to ~/.maussian, links ~/.local/bin/maussian, asks
# whether to start at login, and starts it, which opens the hosted UI paired.
#
#   MAUSSIAN_HOME=<dir>    install there instead of ~/.maussian
#   MAUSSIAN_AUTOSTART=1|0 answer the start-at-login question up front
#   MAUSSIAN_NO_START=1    install, but don't start it
set -eu

VERSION=
BASE=
SUMS=
# @@RELEASE@@

say() { printf '%s\n' "$*"; }
die() { printf 'Maussian install: %s\n' "$*" >&2; exit 1; }

# darwin-arm64, linux-x64, ... as scripts/build-helper.js names them.
# MAUSSIAN_TEST_OS and MAUSSIAN_TEST_ARCH are for test/util/install.test.js.
platform() {
  os=${MAUSSIAN_TEST_OS:-$(uname -s)}
  arch=${MAUSSIAN_TEST_ARCH:-$(uname -m)}
  case $os in
    Darwin)
      os=darwin
      # A shell under Rosetta says x86_64 on Apple silicon.
      if [ "$arch" = x86_64 ] && [ "$(sysctl -n sysctl.proc_translated 2>/dev/null || echo 0)" = 1 ]; then arch=arm64; fi
      ;;
    Linux) os=linux ;;
    *) die "Maussian's helper runs on macOS and Linux, not $os. On Windows, use the desktop app." ;;
  esac
  case $arch in
    arm64 | aarch64) arch=arm64 ;;
    x86_64 | amd64) arch=x64 ;;
    *) die "there's no build for $arch processors." ;;
  esac
  echo "$os-$arch"
}

# The bundled Node needs glibc 2.28 or newer. When neither ldd nor getconf can
# say (a stripped-down image), it goes ahead; the helper fails to start there.
check_libc() {
  if { ldd --version 2>&1 || true; } | grep -qi musl || ls /lib/ld-musl-* >/dev/null 2>&1; then
    die "this Linux uses musl (Alpine, say); Maussian needs glibc 2.28 or newer."
  fi
  v=$(getconf GNU_LIBC_VERSION 2>/dev/null | awk '{print $2}') || v=
  case $v in
    [0-9]*.[0-9]*)
      major=${v%%.*}
      minor=${v#*.}
      minor=${minor%%.*}
      if [ "$major" -lt 2 ] || { [ "$major" -eq 2 ] && [ "$minor" -lt 28 ]; }; then
        die "Maussian needs glibc 2.28 or newer; this computer has $v."
      fi
      ;;
  esac
}

fetch() {
  if command -v curl >/dev/null 2>&1; then curl -fsSL --retry 3 -o "$2" "$1"
  elif command -v wget >/dev/null 2>&1; then wget -q -O "$2" "$1"
  else die "needs curl or wget."; fi
}

sha256() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | awk '{print $1}'
  elif command -v shasum >/dev/null 2>&1; then shasum -a 256 "$1" | awk '{print $1}'
  else die "needs sha256sum or shasum to check the download."; fi
}

is_install() {
  [ -f "$1/VERSION" ] && [ -x "$1/bin/maussian" ] && [ -x "$1/node/bin/node" ] && [ -f "$1/app/web/helper.js" ]
}

# Whether ~/.local/bin/maussian may be pointed here: it's missing, or a link to
# this install or to a Maussian install that's gone or still there. Anything
# else belongs to someone else.
link_is_ours() {
  [ -e "$1" ] || [ -L "$1" ] || return 0
  [ -L "$1" ] || return 1
  target=$(readlink "$1")
  case $target in
    "$2/bin/maussian") return 0 ;;
    */bin/maussian) is_install "${target%/bin/maussian}" || [ ! -e "$target" ] ;;
    *) return 1 ;;
  esac
}

# Yes unless they say no; no when there's no terminal to ask (a script, CI).
want_autostart() {
  case ${MAUSSIAN_AUTOSTART:-} in
    1 | y | yes) return 0 ;;
    0 | n | no) return 1 ;;
  esac
  if ! (: </dev/tty) 2>/dev/null; then return 1; fi
  printf 'Start Maussian when you log in? [Y/n] ' >/dev/tty
  reply=
  read -r reply </dev/tty || reply=n
  case $reply in [nN]*) return 1 ;; *) return 0 ;; esac
}

main() {
  [ -n "$VERSION" ] || die "this copy has no release in it. Install with: curl -fsSL https://desktop.maussian.ai/desktop/install.sh | sh"
  p=$(platform)
  case $p in linux-*) check_libc ;; esac
  want=$(printf '%s\n' "$SUMS" | awk -v p="$p" '$1 == p { print $2 }')
  [ -n "$want" ] || die "Maussian $VERSION has no build for $p yet."

  dest=${MAUSSIAN_HOME:-$HOME/.maussian}
  case $dest in /*) ;; *) die "MAUSSIAN_HOME must be an absolute path." ;; esac
  dest=${dest%/}
  if [ -e "$dest" ] && ! is_install "$dest"; then
    die "$dest is there and isn't a Maussian install. Move it, or set MAUSSIAN_HOME to another folder."
  fi

  # Unpacked next to the install, so the moves below are renames on one disk.
  parent=$(dirname "$dest")
  mkdir -p "$parent"
  tmp=$(mktemp -d "$parent/.maussian-install.XXXXXX")
  trap 'rm -rf "$tmp"' EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM
  name="maussian-helper-$VERSION-$p.tar.gz"
  say "Downloading Maussian $VERSION for $p..."
  fetch "${MAUSSIAN_INSTALL_BASE:-$BASE}/$name" "$tmp/$name" || die "couldn't download $name."
  [ "$(sha256 "$tmp/$name")" = "$want" ] || die "$name doesn't match its checksum, so nothing was installed."
  mkdir "$tmp/x"
  tar -xzf "$tmp/$name" -C "$tmp/x" || die "couldn't unpack $name."
  is_install "$tmp/x/maussian" || die "$name isn't a Maussian install."

  # An installed helper runs from the folder being replaced. If it won't stop,
  # it may still be running from there, so nothing is touched.
  upgrade=
  if [ -e "$dest" ]; then
    upgrade=1
    say "Stopping the Maussian that's installed..."
    "$dest/bin/maussian" stop >/dev/null ||
      die "couldn't stop the Maussian in $dest, so nothing was changed. Stop it ($dest/bin/maussian stop, or end its process) and run this again."
  fi
  if [ -n "$upgrade" ]; then mv "$dest" "$tmp/old" || die "couldn't move $dest aside, so nothing was changed."; fi
  if ! mv "$tmp/x/maussian" "$dest"; then
    if [ -n "$upgrade" ]; then
      if mv "$tmp/old" "$dest"; then
        "$dest/bin/maussian" start >/dev/null 2>&1 || true
        die "couldn't put the new install in $dest; the old one is back."
      fi
      trap - EXIT
      die "couldn't put the new install in $dest, or the old one back. It's in $tmp/old; move it to $dest."
    fi
    die "couldn't put the new install in $dest."
  fi

  bin="$HOME/.local/bin"
  cmd=maussian
  mkdir -p "$bin"
  if link_is_ours "$bin/maussian" "$dest"; then
    ln -sfn "$dest/bin/maussian" "$bin/maussian"
    case ":$PATH:" in
      *":$bin:"*) ;;
      *) say "$bin isn't on your PATH. Add it to run maussian by name: export PATH=\"$bin:\$PATH\"" ;;
    esac
  else
    cmd="$dest/bin/maussian"
    say "$bin/maussian is something else, so it was left alone. Run Maussian as $cmd."
  fi
  say "Installed Maussian $VERSION in $dest."

  if want_autostart; then
    "$dest/bin/maussian" autostart on || say "Couldn't set it to start at login. Try later with: $cmd autostart on"
  else
    say "It won't start at login. Turn that on with: $cmd autostart on"
  fi

  rm -rf "$tmp"
  trap - EXIT
  if [ -n "${MAUSSIAN_NO_START:-}" ]; then
    say "Start it with: $cmd start"
    return 0
  fi
  exec "$dest/bin/maussian" start
}

# Last, so a download cut short runs nothing.
main "$@"
