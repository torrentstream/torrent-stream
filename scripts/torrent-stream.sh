#!/bin/sh
# The `torrent-stream` command of an installed copy (see install.sh). It ships
# inside the app, so every update brings the matching version; the command on
# PATH only points here.
#
# Usage: torrent-stream [run|start|stop|status|autostart on|off|logs|update|
#                        uninstall [--all]]

set -eu

ROOT=${TORRENT_STREAM_HOME:-"$HOME/torrent-stream"}
INSTALL_CONF="$ROOT/install.conf"
APP="$ROOT/app"
LOGS="$ROOT/logs"
LOG_FILE="$LOGS/torrent-stream.log"
PID_FILE="$ROOT/torrent-stream.pid"
LABEL=com.torrentstream.torrent-stream
REPO=torrentstream/torrent-stream

if [ ! -f "$INSTALL_CONF" ]; then
	echo "torrent-stream is not installed in $ROOT." >&2
	exit 1
fi
# Written by the installer: PLATFORM, CHANNEL, CONFIG_PATH, DATA_PATH, NODE_DIR.
# shellcheck source=/dev/null
. "$INSTALL_CONF"

if [ -n "${NODE_DIR:-}" ]; then
	PATH="$NODE_DIR/bin:$PATH"
	export PATH
fi

say() { printf '%s\n' "$*"; }
fail() {
	printf 'torrent-stream: %s\n' "$*" >&2
	exit 1
}

load_env() {
	if [ -f "$CONFIG_PATH/.env" ]; then
		set -a
		# shellcheck source=/dev/null
		. "$CONFIG_PATH/.env"
		set +a
	fi
	PORT=${PORT:-3000}
	NODE_ENV=production
	export PORT NODE_ENV CONFIG_PATH DATA_PATH
}

# The app's addresses: on this device, and for others on the network. Left
# out: container and virtual machine networks, mobile data (which other
# devices cannot reach), and networks' own addresses.
SKIPPED_INTERFACES='^(bridge|docker|br-|veth|virbr|vmnet|vboxnet|cni|flannel|podman|lxc|lxd|utun|tun|tap|rmnet|ccmni|v4-)'

lan_addresses() {
	SKIPPED_INTERFACES=$SKIPPED_INTERFACES node -e '
		const skip = new RegExp(process.env.SKIPPED_INTERFACES);
		const number = (ip) => ip.split(".").reduce((n, part) => n * 256 + Number(part), 0);
		try {
			for (const [name, list] of Object.entries(require("node:os").networkInterfaces())) {
				if (skip.test(name)) continue;
				for (const a of list ?? []) {
					if (a.family !== "IPv4" || a.internal) continue;
					const size = 2 ** 32 - number(a.netmask);
					const host = number(a.address) % size;
					if (size > 2 && (host === 0 || host === size - 1)) continue;
					console.log(a.address);
				}
			}
		} catch { process.exit(1) }
	' 2>/dev/null && return
	# Android may refuse Node the interface list; ifconfig still lists them.
	ifconfig 2>/dev/null | awk -v skip="$SKIPPED_INTERFACES" '
		/^[^ \t]/ { name = $1; sub(":$", "", name) }
		/inet / && name !~ skip && name != "lo" {
			for (i = 1; i <= NF; i++) if ($i == "inet") { ip = $(i + 1); sub("^addr:", "", ip) }
			if (ip !~ /^127\./ && ip !~ /\.(0|255)$/) print ip
		}' || true
}

print_addresses() {
	load_env
	say "  On this device:  http://localhost:$PORT"
	for address in $(lan_addresses | sort -u); do
		say "  On the network:  http://$address:$PORT"
	done
}

has_systemd() {
	command -v systemctl >/dev/null 2>&1 &&
		systemctl --user show-environment >/dev/null 2>&1
}

unit_file() { printf '%s' "${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user/torrent-stream.service"; }
plist_file() { printf '%s' "$HOME/Library/LaunchAgents/$LABEL.plist"; }
boot_file() { printf '%s' "$HOME/.termux/boot/torrent-stream"; }

autostart_enabled() {
	case $PLATFORM in
	linux) [ -f "$(unit_file)" ] ;;
	macos) [ -f "$(plist_file)" ] ;;
	termux) [ -f "$(boot_file)" ] ;;
	*) return 1 ;;
	esac
}

# A service manager runs it on Linux and macOS when autostart is on; Termux
# and everything else run it in the background with a PID file.
managed() {
	case $PLATFORM in
	linux | macos) autostart_enabled ;;
	*) return 1 ;;
	esac
}

pid_running() {
	[ -f "$PID_FILE" ] && kill -0 "$(cat "$PID_FILE")" 2>/dev/null
}

running() {
	if managed; then
		case $PLATFORM in
		linux) systemctl --user is-active --quiet torrent-stream.service ;;
		macos) launchctl print "gui/$(id -u)/$LABEL" 2>/dev/null | grep -q 'state = running' ;;
		esac
	else
		pid_running
	fi
}

# Keeps one older log; done at each start, as the running server holds the
# file open.
rotate_logs() {
	mkdir -p "$LOGS"
	if [ -f "$LOG_FILE" ] && [ "$(wc -c <"$LOG_FILE")" -gt 10485760 ]; then
		mv -f "$LOG_FILE" "$LOG_FILE.1"
	fi
}

wake_lock() {
	if [ "$PLATFORM" = termux ] && command -v termux-wake-lock >/dev/null 2>&1; then
		termux-wake-lock >/dev/null 2>&1 || true
	fi
}

# Runs the server in this process; what services and `start` run.
serve() {
	load_env
	wake_lock
	cd "$APP"
	exec node --no-deprecation --expose-gc dist/server.js
}

cmd_run() {
	if running; then
		say "torrent-stream is already running in the background:"
		print_addresses
		say "Stop it with: torrent-stream stop"
		exit 0
	fi
	serve
}

cmd_start() {
	if running; then
		say "torrent-stream is already running."
	elif managed; then
		case $PLATFORM in
		linux) systemctl --user start torrent-stream.service ;;
		macos) launchctl bootstrap "gui/$(id -u)" "$(plist_file)" 2>/dev/null ||
			launchctl kickstart "gui/$(id -u)/$LABEL" ;;
		esac
		say "torrent-stream started."
	else
		rotate_logs
		nohup sh "$0" serve >>"$LOG_FILE" 2>&1 </dev/null &
		echo $! >"$PID_FILE"
		say "torrent-stream started."
	fi
	print_addresses
}

cmd_stop() {
	if managed; then
		case $PLATFORM in
		linux) systemctl --user stop torrent-stream.service ;;
		# Unloaded rather than killed, which launchd would restart; it loads
		# again at the next login.
		macos) launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true ;;
		esac
	fi
	if pid_running; then
		pid=$(cat "$PID_FILE")
		kill "$pid" 2>/dev/null || true
		i=0
		while kill -0 "$pid" 2>/dev/null && [ $i -lt 20 ]; do
			sleep 0.5
			i=$((i + 1))
		done
		kill -9 "$pid" 2>/dev/null || true
	fi
	rm -f "$PID_FILE"
	if [ "$PLATFORM" = termux ] && command -v termux-wake-unlock >/dev/null 2>&1; then
		termux-wake-unlock >/dev/null 2>&1 || true
	fi
	say "torrent-stream stopped."
}

cmd_status() {
	if autostart_enabled; then
		say "Autostart: on"
	else
		say "Autostart: off"
	fi
	say "Channel: $CHANNEL"
	say "Config:  $CONFIG_PATH"
	say "Data:    $DATA_PATH"
	say "Logs:    $LOG_FILE"
	say ""
	if running; then
		say "torrent-stream is running:"
		print_addresses
	else
		say "torrent-stream is not running."
	fi
}

autostart_on() {
	mkdir -p "$LOGS"
	case $PLATFORM in
	linux)
		has_systemd || fail "autostart needs systemd, which this system does not run. Start it with: torrent-stream start"
		was_running=
		if pid_running; then
			cmd_stop >/dev/null
			was_running=1
		fi
		mkdir -p "$(dirname "$(unit_file)")"
		cat >"$(unit_file)" <<EOF
[Unit]
Description=Torrent Stream
Wants=network-online.target
After=network-online.target

[Service]
Environment=TORRENT_STREAM_HOME=$ROOT
ExecStartPre=/bin/sh $APP/scripts/torrent-stream.sh rotate-logs
ExecStart=/bin/sh $APP/scripts/torrent-stream.sh serve
Restart=on-failure
RestartSec=5
StandardOutput=append:$LOG_FILE
StandardError=append:$LOG_FILE

[Install]
WantedBy=default.target
EOF
		systemctl --user daemon-reload
		systemctl --user enable --now torrent-stream.service
		# Without lingering, user services start at login, not at boot.
		if ! loginctl enable-linger "$(id -un)" 2>/dev/null; then
			say "Note: it will start when you log in, not at boot (loginctl enable-linger was refused)."
		fi
		;;
	macos)
		if pid_running; then
			cmd_stop >/dev/null
		fi
		mkdir -p "$(dirname "$(plist_file)")"
		cat >"$(plist_file)" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>Label</key>
	<string>$LABEL</string>
	<key>ProgramArguments</key>
	<array>
		<string>/bin/sh</string>
		<string>$APP/scripts/torrent-stream.sh</string>
		<string>serve</string>
	</array>
	<key>EnvironmentVariables</key>
	<dict>
		<key>TORRENT_STREAM_HOME</key>
		<string>$ROOT</string>
	</dict>
	<key>RunAtLoad</key>
	<true/>
	<key>KeepAlive</key>
	<dict>
		<key>SuccessfulExit</key>
		<false/>
	</dict>
	<key>StandardOutPath</key>
	<string>$LOG_FILE</string>
	<key>StandardErrorPath</key>
	<string>$LOG_FILE</string>
</dict>
</plist>
EOF
		rotate_logs
		launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
		launchctl bootstrap "gui/$(id -u)" "$(plist_file)"
		;;
	termux)
		mkdir -p "$(dirname "$(boot_file)")"
		cat >"$(boot_file)" <<EOF
#!$PREFIX/bin/sh
termux-wake-lock
TORRENT_STREAM_HOME='$ROOT' exec sh '$APP/scripts/torrent-stream.sh' start
EOF
		chmod +x "$(boot_file)"
		say "torrent-stream will start when the phone starts, through the Termux:Boot app."
		say "Install Termux:Boot from the same place you got Termux (F-Droid or GitHub) and open it once."
		pid_running || cmd_start >/dev/null
		;;
	*) fail "autostart is not supported here." ;;
	esac
	say "Autostart is enabled."
}

autostart_off() {
	case $PLATFORM in
	linux)
		if [ -f "$(unit_file)" ]; then
			systemctl --user disable --now torrent-stream.service 2>/dev/null || true
			rm -f "$(unit_file)"
			systemctl --user daemon-reload 2>/dev/null || true
		fi
		;;
	macos)
		launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
		rm -f "$(plist_file)"
		;;
	termux) rm -f "$(boot_file)" ;;
	esac
	say "Autostart is disabled."
}

cmd_autostart() {
	case ${1:-} in
	on) autostart_on ;;
	off) autostart_off ;;
	"")
		if autostart_enabled; then say "Autostart: on"; else say "Autostart: off"; fi
		;;
	*) fail "usage: torrent-stream autostart on|off" ;;
	esac
}

cmd_logs() {
	[ -f "$LOG_FILE" ] || fail "no logs yet in $LOGS"
	exec tail -n 100 -F "$LOG_FILE"
}

cmd_update() {
	url="https://github.com/$REPO/releases/download/$CHANNEL/install.sh"
	if command -v curl >/dev/null 2>&1; then
		exec sh -c "curl -fsSL '$url' | TORRENT_STREAM_HOME='$ROOT' sh"
	else
		exec sh -c "wget -qO- '$url' | TORRENT_STREAM_HOME='$ROOT' sh"
	fi
}

cmd_uninstall() {
	all=
	[ "${1:-}" = --all ] && all=1
	if [ -n "$all" ]; then
		say "This removes torrent-stream with its settings and downloads:"
		say "  $CONFIG_PATH"
		say "  $DATA_PATH"
		printf 'Type yes to go on: '
		read -r answer </dev/tty || answer=
		[ "$answer" = yes ] || fail "nothing removed."
	fi
	autostart_off >/dev/null
	cmd_stop >/dev/null
	link=${COMMAND_LINK:-}
	if [ -n "$link" ] && [ -f "$link" ] && grep -q TORRENT_STREAM_HOME "$link"; then
		rm -f "$link"
	fi
	for rc in "$HOME/.zshrc" "$HOME/.bashrc" "$HOME/.profile"; do
		if [ -f "$rc" ] && grep -q '# added by torrent-stream' "$rc"; then
			sed -i.torrent-stream-backup '/# added by torrent-stream/d' "$rc" &&
				rm -f "$rc.torrent-stream-backup"
		fi
	done
	if [ -n "$all" ]; then
		rm -rf "$CONFIG_PATH" "$DATA_PATH"
	fi
	# Removed last: this script runs from it. The folder itself stays while
	# config or data are still in it.
	rm -rf "$ROOT/node" "$LOGS" "$PID_FILE" "$INSTALL_CONF" "$APP"
	rmdir "$ROOT" 2>/dev/null || true
	if [ -n "$all" ]; then
		say "torrent-stream is removed, with its settings and downloads."
	else
		say "torrent-stream is removed. Your settings and downloads are still in:"
		say "  $CONFIG_PATH"
		say "  $DATA_PATH"
	fi
}

command=${1:-run}
[ $# -gt 0 ] && shift
case $command in
run) cmd_run ;;
serve) serve ;;
rotate-logs) rotate_logs ;;
start) cmd_start ;;
stop) cmd_stop ;;
restart)
	cmd_stop >/dev/null
	cmd_start
	;;
status) cmd_status ;;
addresses) print_addresses ;;
autostart) cmd_autostart "$@" ;;
logs) cmd_logs ;;
update) cmd_update ;;
uninstall) cmd_uninstall "$@" ;;
-h | --help | help)
	say "Usage: torrent-stream [command]"
	say ""
	say "  run (default)       run the server here, until Ctrl+C"
	say "  start | stop        run or stop it in the background"
	say "  restart | status"
	say "  autostart on|off    start it at login (at boot on Android)"
	say "  logs                follow the background server's log"
	say "  update              install the newest $CHANNEL version"
	say "  uninstall [--all]   remove it; --all also removes settings and downloads"
	;;
*) fail "unknown command: $command (see torrent-stream help)" ;;
esac
