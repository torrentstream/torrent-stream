#!/bin/sh
# Installs or updates Torrent Stream without Docker, on Android (Termux),
# Linux and macOS:
#
#   curl -fsSL https://github.com/torrentstream/torrent-stream/releases/download/latest/install.sh | sh
#
# `latest` is built from main, `preview` from develop. The release workflow
# writes the channel and Node version in below; running this file from a
# checkout needs TORRENT_STREAM_CHANNEL and TORRENT_STREAM_NODE_VERSION.
#
# Everything goes in ~/torrent-stream: app/ (replaced by every update),
# config/, data/, logs/ and node/.
#
# Settings for tests and unattended installs:
#   TORRENT_STREAM_HOME       install folder, instead of ~/torrent-stream
#   TORRENT_STREAM_PACKAGE    a local torrent-stream.tar.gz to install
#   TORRENT_STREAM_AUTOSTART  yes or no, instead of asking

set -eu

CHANNEL=__CHANNEL__
NODE_VERSION=__NODE_VERSION__
REPO=torrentstream/torrent-stream
NODE_MAJOR_MIN=22

case $CHANNEL in __*) CHANNEL=${TORRENT_STREAM_CHANNEL:-} ;; esac
case $NODE_VERSION in __*) NODE_VERSION=${TORRENT_STREAM_NODE_VERSION:-} ;; esac

ROOT=${TORRENT_STREAM_HOME:-"$HOME/torrent-stream"}
APP="$ROOT/app"
CONFIG_PATH="$ROOT/config"
DATA_PATH="$ROOT/data"
INSTALL_CONF="$ROOT/install.conf"

say() { printf '%s\n' "$*"; }
step() { printf '\n==> %s\n' "$*"; }
warn() { printf 'Warning: %s\n' "$*" >&2; }
fail() {
	printf '\nError: %s\n' "$*" >&2
	exit 1
}

[ -n "$CHANNEL" ] || fail "no channel set (TORRENT_STREAM_CHANNEL=latest or preview)."

# Asks on the terminal even when this script arrives through a pipe.
# Without a terminal, gives the default.
ask() { # question default
	if (exec </dev/tty) 2>/dev/null; then
		printf '%s ' "$1" >/dev/tty
		read -r answer </dev/tty || answer=
		printf '%s' "${answer:-$2}"
	else
		printf '%s' "$2"
	fi
}

download() { # url file [quiet]
	if command -v curl >/dev/null 2>&1; then
		if [ -n "${3:-}" ]; then
			curl -fsSL --retry 3 -o "$2" "$1"
		else
			curl -fSL --retry 3 --progress-bar -o "$2" "$1"
		fi
	elif command -v wget >/dev/null 2>&1; then
		if [ -n "${3:-}" ]; then
			wget -q -O "$2" "$1"
		else
			wget -q --show-progress -O "$2" "$1"
		fi
	else
		fail "curl or wget is needed to download."
	fi
}

sha256() {
	if command -v sha256sum >/dev/null 2>&1; then
		sha256sum "$1" | cut -d' ' -f1
	else
		shasum -a 256 "$1" | cut -d' ' -f1
	fi
}

node_major() { # node binary
	"$1" -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0
}

# ---------------------------------------------------------------- platform

detect_platform() {
	case ${PREFIX:-} in *com.termux*) TERMUX_VERSION=${TERMUX_VERSION:-1} ;; esac
	if [ -n "${TERMUX_VERSION:-}" ]; then
		PLATFORM=termux
		return
	fi
	case $(uname -s) in
	Linux) PLATFORM=linux ;;
	Darwin) PLATFORM=macos ;;
	*) fail "$(uname -s) is not supported. On Windows, use install.ps1 or Docker." ;;
	esac
	case $(uname -m) in
	x86_64 | amd64) ARCH=x64 ;;
	aarch64 | arm64) ARCH=arm64 ;;
	armv7l) ARCH=armv7l ;;
	*) fail "this processor ($(uname -m)) is not supported." ;;
	esac
	MUSL=
	if [ "$PLATFORM" = linux ] && { ldd --version 2>&1 | grep -qi musl || ls /lib/ld-musl-* >/dev/null 2>&1; }; then
		MUSL=1
	fi
}

# -------------------------------------------------------------------- node

install_termux_packages() {
	# The compilers build uTP, for which there is no Android binary.
	step "Installing Node.js and build tools (pkg)"
	pkg install -y nodejs clang make python binutils ||
		fail "pkg could not install the packages. Run 'pkg upgrade' and try again."
	# node-gyp stops on Android without this variable set.
	if [ ! -f "$HOME/.gyp/include.gypi" ]; then
		mkdir -p "$HOME/.gyp"
		echo "{'variables':{'android_ndk_path':''}}" >"$HOME/.gyp/include.gypi"
	fi
	NODE_DIR=
	[ "$(node_major node)" -ge $NODE_MAJOR_MIN ] ||
		fail "Termux's Node.js is older than $NODE_MAJOR_MIN. Run 'pkg upgrade' and try again."
}

# The official build, in the install folder: no sudo, and the system's
# own Node, if any, stays as it is.
install_node() {
	NODE_DIR="$ROOT/node"
	if [ -n "$MUSL" ]; then
		# Node publishes no official musl builds: use the system's.
		command -v node >/dev/null 2>&1 && [ "$(node_major node)" -ge $NODE_MAJOR_MIN ] ||
			fail "install Node.js $NODE_MAJOR_MIN or newer first (on Alpine: apk add nodejs npm), then run this again."
		command -v npm >/dev/null 2>&1 || fail "install npm first (on Alpine: apk add npm), then run this again."
		NODE_DIR=
		return
	fi
	[ -n "$NODE_VERSION" ] || fail "no Node version set (TORRENT_STREAM_NODE_VERSION)."
	if [ -x "$NODE_DIR/bin/node" ] && [ "$("$NODE_DIR/bin/node" -v 2>/dev/null)" = "v$NODE_VERSION" ]; then
		return
	fi
	step "Downloading Node.js $NODE_VERSION"
	case $PLATFORM in linux) os=linux ;; macos) os=darwin ;; esac
	name="node-v$NODE_VERSION-$os-$ARCH"
	base="https://nodejs.org/dist/v$NODE_VERSION"
	download "$base/$name.tar.gz" "$WORK/node.tar.gz"
	download "$base/SHASUMS256.txt" "$WORK/SHASUMS256.txt" quiet
	expected=$(grep " $name.tar.gz\$" "$WORK/SHASUMS256.txt" | cut -d' ' -f1)
	[ -n "$expected" ] && [ "$(sha256 "$WORK/node.tar.gz")" = "$expected" ] ||
		fail "the Node.js download does not match its checksum."
	mkdir -p "$WORK/node"
	tar -xzf "$WORK/node.tar.gz" -C "$WORK/node" --strip-components=1
	rm -rf "$NODE_DIR.old"
	[ -d "$NODE_DIR" ] && mv "$NODE_DIR" "$NODE_DIR.old"
	mv "$WORK/node" "$NODE_DIR"
	rm -rf "$NODE_DIR.old"
	check_node "$NODE_DIR/bin/node"
}

check_node() { # node binary
	if ! output=$("$1" -v 2>&1); then
		printf '%s\n' "$output" >&2
		case $output in
		*libatomic*) fail "Node.js needs libatomic. Install it (Debian/Ubuntu: sudo apt install libatomic1, Fedora: sudo dnf install libatomic) and run this again." ;;
		*) fail "Node.js does not run on this system." ;;
		esac
	fi
}

# ----------------------------------------------------------------- folders

write_env() {
	mkdir -p "$CONFIG_PATH" "$DATA_PATH"
	[ -f "$CONFIG_PATH/.env" ] && return
	key=$(od -An -tx1 -N32 /dev/urandom | tr -d ' \n')
	cat >"$CONFIG_PATH/.env" <<EOF
# Torrent Stream settings, read at every start. Changes apply after
# torrent-stream restart.

# Encrypts the stream links the add-on gives Stremio and the Trakt login
# saved in this folder. Changing it means logging in to Trakt again.
ENCRYPTION_KEY=$key

# The web interface and add-on.
PORT=3000

# Where other peers connect. Forward it (TCP and UDP) on your router for
# better seeding.
TORRENT_PORT=6881

# LOG_LEVEL=info
EOF
}

# ---------------------------------------------------------------- the app

fetch_app() {
	step "Downloading Torrent Stream ($CHANNEL)"
	if [ -n "${TORRENT_STREAM_PACKAGE:-}" ]; then
		cp "$TORRENT_STREAM_PACKAGE" "$WORK/app.tar.gz"
	else
		download "https://github.com/$REPO/releases/download/$CHANNEL/torrent-stream.tar.gz" "$WORK/app.tar.gz"
	fi
	# Unpacked next to app/, so the swap below is a rename.
	NEW_APP="$ROOT/.app.new"
	rm -rf "$NEW_APP"
	mkdir -p "$NEW_APP"
	tar -xzf "$WORK/app.tar.gz" -C "$NEW_APP"
	[ -f "$NEW_APP/dist/server.js" ] || fail "the download is not a Torrent Stream package."
}

# The native modules come from npm, at the versions the app was built with.
# Installed without their install scripts, which npm versions run
# differently (npm 12 blocks them): the steps are done here instead.
fetch_native() { # name
	version=$(node -p "require('$NEW_APP/native.json')['$1']")
	dir="$WORK/native-$1"
	mkdir -p "$dir"
	printf '{"private":true}\n' >"$dir/package.json"
	(cd "$dir" && npm install --no-package-lock --omit=dev --ignore-scripts "$1@$version") \
		>>"$WORK/native.log" 2>&1 || return 1
	rm -rf "$NEW_APP/node_modules/$1"
	cp -R "$dir/node_modules/$1" "$NEW_APP/node_modules/$1"
	# Their own dependencies the app does not have yet.
	for dep in "$dir"/node_modules/* "$dir"/node_modules/@*/*; do
		[ -d "$dep" ] || continue
		name=${dep#"$dir/node_modules/"}
		[ -e "$NEW_APP/node_modules/$name" ] && continue
		mkdir -p "$(dirname "$NEW_APP/node_modules/$name")"
		cp -R "$dep" "$NEW_APP/node_modules/$name"
	done
}

build_native() {
	step "Preparing native modules (this can take a few minutes)"
	export npm_config_update_notifier=false npm_config_fund=false npm_config_audit=false
	cd "$NEW_APP"
	# uTP: the package's prebuilt binary, or compiled here (small, and the
	# compilers are there on Termux).
	if fetch_native utp-native; then
		node -e "require('utp-native')" 2>/dev/null ||
			(cd node_modules/utp-native && npx --yes node-gyp@11.5.0 rebuild) >>"$WORK/native.log" 2>&1 ||
			true
	fi
	if node -e "require('utp-native')" 2>/dev/null; then
		say "uTP: ready"
	else
		say "uTP: not available here, peers connect over TCP only"
	fi
	# WebRTC: a prebuilt binary where its makers publish one. Compiling it
	# needs a long C++ build that phones are not up to.
	if fetch_native node-datachannel; then
		(cd node_modules/node-datachannel && npx --yes prebuild-install@7.1.3 -r napi) \
			>>"$WORK/native.log" 2>&1 || true
	fi
	if node --input-type=module -e "await import('node-datachannel')" 2>/dev/null; then
		say "WebRTC: ready"
	else
		# Without it, WebTorrent leaves out WebRTC peers (browser seeders)
		# and connects to everyone else as usual.
		cat >node_modules/webrtc-polyfill/index.js <<'EOF2'
// Stands in for webrtc-polyfill where node-datachannel has no build for this
// system (see install.sh): no WebRTC, so WebTorrent skips WebRTC peers.
export const RTCPeerConnection = undefined
export const RTCSessionDescription = undefined
export const RTCIceCandidate = undefined
export default {}
EOF2
		say "WebRTC: not available here, browser peers are left out"
	fi
	node --input-type=module -e "await import('webtorrent')" >"$WORK/check.log" 2>&1 || {
		cat "$WORK/check.log" >&2
		fail "the app's torrent client does not load on this system."
	}
	cd "$ROOT"
}

was_running=
stop_running() {
	if [ -f "$APP/scripts/torrent-stream.sh" ] && [ -f "$INSTALL_CONF" ]; then
		if TORRENT_STREAM_HOME="$ROOT" sh "$APP/scripts/torrent-stream.sh" status 2>/dev/null | grep -q 'is running'; then
			was_running=1
			step "Stopping the running server"
			TORRENT_STREAM_HOME="$ROOT" sh "$APP/scripts/torrent-stream.sh" stop >/dev/null
		fi
	fi
}

swap_app() {
	rm -rf "$ROOT/.app.old"
	[ -d "$APP" ] && mv "$APP" "$ROOT/.app.old"
	mv "$NEW_APP" "$APP"
	rm -rf "$ROOT/.app.old"
}

write_install_conf() {
	cat >"$INSTALL_CONF" <<EOF
# Written by install.sh; read by the torrent-stream command.
PLATFORM='$PLATFORM'
CHANNEL='$CHANNEL'
CONFIG_PATH='$CONFIG_PATH'
DATA_PATH='$DATA_PATH'
NODE_DIR='$NODE_DIR'
COMMAND_LINK='$COMMAND_LINK'
EOF
}

# The `torrent-stream` command on PATH, pointing at the one in the app.
install_command() {
	if [ "$PLATFORM" = termux ]; then
		bin_dir="$PREFIX/bin"
		shell="$PREFIX/bin/sh"
	else
		bin_dir="$HOME/.local/bin"
		shell=/bin/sh
	fi
	mkdir -p "$bin_dir"
	COMMAND_LINK="$bin_dir/torrent-stream"
	cat >"$COMMAND_LINK" <<EOF
#!$shell
TORRENT_STREAM_HOME='$ROOT' exec sh '$APP/scripts/torrent-stream.sh' "\$@"
EOF
	chmod +x "$COMMAND_LINK"
	PATH_NOTE=
	case ":$PATH:" in
	*":$bin_dir:"*) ;;
	*)
		case ${SHELL:-} in
		*/zsh) rc="$HOME/.zshrc" ;;
		*/bash) rc="$HOME/.bashrc" ;;
		*) rc="$HOME/.profile" ;;
		esac
		if ! grep -q '# added by torrent-stream' "$rc" 2>/dev/null; then
			# shellcheck disable=SC2016 # $PATH is for the shell that reads the file
			printf '\nexport PATH="%s:$PATH" # added by torrent-stream\n' "$bin_dir" >>"$rc"
		fi
		PATH_NOTE="Open a new terminal (or run: export PATH=\"$bin_dir:\$PATH\") to use the torrent-stream command."
		;;
	esac
}

autostart_enabled() {
	case $PLATFORM in
	linux) [ -f "${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user/torrent-stream.service" ] ;;
	macos) [ -f "$HOME/Library/LaunchAgents/com.torrentstream.torrent-stream.plist" ] ;;
	termux) [ -f "$HOME/.termux/boot/torrent-stream" ] ;;
	esac
}

offer_autostart() {
	ts() { TORRENT_STREAM_HOME="$ROOT" sh "$APP/scripts/torrent-stream.sh" "$@"; }
	if autostart_enabled; then
		# An update: the service files point at app/, which is in place again.
		ts start >/dev/null
		return
	fi
	case $PLATFORM in
	termux) question="Start Torrent Stream when the phone starts (needs the Termux:Boot app)? [y/N]" ;;
	*) question="Start Torrent Stream automatically when you log in? [y/N]" ;;
	esac
	answer=${TORRENT_STREAM_AUTOSTART:-}
	if [ -z "$answer" ]; then
		# Without a terminal to ask on, it stays off, with nothing to show.
		(exec </dev/tty) 2>/dev/null || return 0
		step "Autostart"
		answer=$(ask "$question" n)
		asked=1
	fi
	case $answer in
	y | Y | yes | YES | Yes)
		[ -z "${TORRENT_STREAM_AUTOSTART:-}" ] || step "Autostart"
		ts autostart on || warn "autostart could not be turned on; start it with: torrent-stream start"
		;;
	*)
		[ -z "${asked:-}" ] || say "Autostart is disabled."
		if [ -n "$was_running" ]; then
			ts start >/dev/null
		fi
		;;
	esac
}

# --------------------------------------------------------------------- run

main() {
	detect_platform
	mkdir -p "$ROOT"
	WORK=$(mktemp -d "${TMPDIR:-/tmp}/torrent-stream.XXXXXX")
	trap 'rm -rf "$WORK" "$ROOT/.app.new"' EXIT INT TERM

	COMMAND_LINK=
	if [ "$PLATFORM" = termux ]; then
		ARCH=$(uname -m)
		install_termux_packages
	else
		install_node
	fi
	if [ -n "$NODE_DIR" ]; then
		PATH="$NODE_DIR/bin:$PATH"
		export PATH
	fi

	fetch_app
	build_native
	stop_running
	write_env
	swap_app
	install_command
	write_install_conf
	mkdir -p "$ROOT/logs"
	offer_autostart

	step "Torrent Stream is installed"
	# Autostart was settled just above.
	TORRENT_STREAM_HOME="$ROOT" sh "$APP/scripts/torrent-stream.sh" status | grep -v '^Autostart:'
	if ! TORRENT_STREAM_HOME="$ROOT" sh "$APP/scripts/torrent-stream.sh" status | grep -q 'is running'; then
		say "Start it with:  torrent-stream         (stops with Ctrl+C)"
		say "           or:  torrent-stream start   (in the background)"
		say "Then open:"
		TORRENT_STREAM_HOME="$ROOT" sh "$APP/scripts/torrent-stream.sh" addresses
	fi
	say ""
	say "All commands:   torrent-stream help"
	if [ -n "${PATH_NOTE:-}" ]; then
		say ""
		say "$PATH_NOTE"
	fi
	if [ "$PLATFORM" = termux ]; then
		say ""
		say "Android may stop Termux in the background: in Android Settings, turn off"
		say "battery optimisation for Termux."
	fi
}

main "$@"
