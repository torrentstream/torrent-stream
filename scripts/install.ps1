# Installs or updates Torrent Stream on Windows, without Docker:
#
#   irm https://github.com/torrentstream/torrent-stream/releases/download/latest/install.ps1 | iex
#
# `latest` is built from main, `preview` from develop. The release workflow
# writes the channel and Node version in below; running this file from a
# checkout needs TORRENT_STREAM_CHANNEL and TORRENT_STREAM_NODE_VERSION.
#
# Everything goes in %USERPROFILE%\torrent-stream: app\ (replaced by every
# update), config\, data\, logs\, node\ and bin\. No admin rights needed.
#
# Settings for tests and unattended installs:
#   TORRENT_STREAM_HOME       install folder, instead of %USERPROFILE%\torrent-stream
#   TORRENT_STREAM_PACKAGE    a local torrent-stream.tar.gz to install
#   TORRENT_STREAM_AUTOSTART  yes or no, instead of asking

& {
	$ErrorActionPreference = "Stop"
	$ProgressPreference = "SilentlyContinue"
	[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

	$Channel = "__CHANNEL__"
	$NodeVersion = "__NODE_VERSION__"
	$Repo = "torrentstream/torrent-stream"
	if ($Channel.StartsWith("__")) { $Channel = $env:TORRENT_STREAM_CHANNEL }
	if ($NodeVersion.StartsWith("__")) { $NodeVersion = $env:TORRENT_STREAM_NODE_VERSION }

	$Root = if ($env:TORRENT_STREAM_HOME) { $env:TORRENT_STREAM_HOME } else { Join-Path $env:USERPROFILE "torrent-stream" }
	$App = Join-Path $Root "app"
	$NodeDir = Join-Path $Root "node"
	$BinDir = Join-Path $Root "bin"
	$ConfigPath = Join-Path $Root "config"
	$DataPath = Join-Path $Root "data"
	$InstallConf = Join-Path $Root "install.json"

	function Step([string]$Text) { Write-Host "`n==> $Text" -ForegroundColor Cyan }
	function Say([string]$Text) { Write-Host $Text }
	function Fail([string]$Text) {
		Write-Host "`nError: $Text" -ForegroundColor Red
		throw "Torrent Stream was not installed."
	}

	if (-not $Channel) { Fail "no channel set (TORRENT_STREAM_CHANNEL=latest or preview)." }
	$Arch = switch ($env:PROCESSOR_ARCHITECTURE) {
		"AMD64" { "x64" }
		"ARM64" { "arm64" }
		default { Fail "this processor ($env:PROCESSOR_ARCHITECTURE) is not supported." }
	}
	if (-not (Get-Command tar.exe -ErrorAction SilentlyContinue)) {
		Fail "tar.exe is missing; it comes with Windows 10 (1803) and newer."
	}

	New-Item -ItemType Directory -Force -Path $Root | Out-Null
	$Work = Join-Path ([IO.Path]::GetTempPath()) ("torrent-stream-" + [Guid]::NewGuid())
	New-Item -ItemType Directory -Force -Path $Work | Out-Null
	$NewApp = Join-Path $Root ".app.new"

	try {
		# --------------------------------------------------------------- node
		# The official build, in the install folder: no admin rights, and the
		# system's own Node, if any, stays as it is.
		$node = Join-Path $NodeDir "node.exe"
		$current = if (Test-Path $node) { & $node -v } else { "" }
		if ($current -ne "v$NodeVersion") {
			if (-not $NodeVersion) { Fail "no Node version set (TORRENT_STREAM_NODE_VERSION)." }
			Step "Downloading Node.js $NodeVersion"
			$name = "node-v$NodeVersion-win-$Arch"
			$base = "https://nodejs.org/dist/v$NodeVersion"
			Invoke-WebRequest "$base/$name.zip" -OutFile "$Work\node.zip" -UseBasicParsing
			$sums = (Invoke-WebRequest "$base/SHASUMS256.txt" -UseBasicParsing).Content
			$expected = ($sums -split "`n" | Where-Object { $_ -match " $name\.zip$" }) -replace " .*", ""
			if (-not $expected -or (Get-FileHash "$Work\node.zip" -Algorithm SHA256).Hash -ne $expected.ToUpper()) {
				Fail "the Node.js download does not match its checksum."
			}
			Expand-Archive "$Work\node.zip" -DestinationPath "$Work\node"
			Remove-Item -Recurse -Force "$NodeDir.old" -ErrorAction SilentlyContinue
			if (Test-Path $NodeDir) { Move-Item $NodeDir "$NodeDir.old" }
			Move-Item "$Work\node\$name" $NodeDir
			Remove-Item -Recurse -Force "$NodeDir.old" -ErrorAction SilentlyContinue
		}
		$env:Path = "$NodeDir;$env:Path"

		# ---------------------------------------------------------------- app
		Step "Downloading Torrent Stream ($Channel)"
		if ($env:TORRENT_STREAM_PACKAGE) {
			Copy-Item $env:TORRENT_STREAM_PACKAGE "$Work\app.tar.gz"
		} else {
			Invoke-WebRequest "https://github.com/$Repo/releases/download/$Channel/torrent-stream.tar.gz" `
				-OutFile "$Work\app.tar.gz" -UseBasicParsing
		}
		# Unpacked next to app\, so the swap below is a rename.
		Remove-Item -Recurse -Force $NewApp -ErrorAction SilentlyContinue
		New-Item -ItemType Directory -Force -Path $NewApp | Out-Null
		& tar.exe -xzf "$Work\app.tar.gz" -C $NewApp
		if ($LASTEXITCODE -ne 0 -or -not (Test-Path "$NewApp\dist\server.js")) {
			Fail "the download is not a Torrent Stream package."
		}

		# The native modules come from npm, at the versions the app was built
		# with, without their install scripts, which npm versions run
		# differently: their prebuilt binaries are fetched here instead.
		Step "Preparing native modules"
		$env:npm_config_update_notifier = "false"
		$env:npm_config_fund = "false"
		$env:npm_config_audit = "false"
		$versions = Get-Content "$NewApp\native.json" -Raw | ConvertFrom-Json
		# Native programs' stderr is an error to Windows PowerShell 5.1 under
		# Stop, even redirected: these functions check exit codes instead.
		function Install-Native([string]$Name) {
			$ErrorActionPreference = "Continue"
			$dir = Join-Path $Work "native-$Name"
			New-Item -ItemType Directory -Force -Path $dir | Out-Null
			Set-Content "$dir\package.json" '{"private":true}'
			Push-Location $dir
			try {
				& "$NodeDir\npm.cmd" install --no-package-lock --omit=dev --ignore-scripts "$Name@$($versions.$Name)" *> "$Work\$Name.log"
				if ($LASTEXITCODE -ne 0) { return $false }
			} finally { Pop-Location }
			Remove-Item -Recurse -Force "$NewApp\node_modules\$Name" -ErrorAction SilentlyContinue
			Copy-Item -Recurse "$dir\node_modules\$Name" "$NewApp\node_modules\$Name"
			foreach ($dep in Get-ChildItem "$dir\node_modules" -Directory) {
				$deps = if ($dep.Name.StartsWith("@")) { Get-ChildItem $dep.FullName -Directory } else { @($dep) }
				foreach ($d in $deps) {
					$rel = $d.FullName.Substring("$dir\node_modules\".Length)
					$target = "$NewApp\node_modules\$rel"
					if (-not (Test-Path $target)) {
						New-Item -ItemType Directory -Force -Path (Split-Path $target) | Out-Null
						Copy-Item -Recurse $d.FullName $target
					}
				}
			}
			return $true
		}
		# Single quotes inside: Windows PowerShell 5.1 drops double quotes from
		# arguments to programs.
		function Test-Node([string[]]$Arguments) {
			$ErrorActionPreference = "Continue"
			& $node @Arguments 2>$null | Out-Null
			$LASTEXITCODE -eq 0
		}
		Push-Location $NewApp
		try {
			if ((Install-Native "utp-native") -and (Test-Node @("-e", "require('utp-native')"))) {
				Say "uTP: ready"
			} else {
				Say "uTP: not available here, peers connect over TCP only"
			}
			if (Install-Native "node-datachannel") {
				Push-Location "$NewApp\node_modules\node-datachannel"
				try {
					$ErrorActionPreference = "Continue"
					& "$NodeDir\npx.cmd" --yes prebuild-install@7.1.3 -r napi *> "$Work\prebuild.log"
					$ErrorActionPreference = "Stop"
				} finally { Pop-Location }
			}
			if (Test-Node @("--input-type=module", "-e", "await import('node-datachannel')")) {
				Say "WebRTC: ready"
			} else {
				# Without it, WebTorrent leaves out WebRTC peers (browser
				# seeders) and connects to everyone else as usual.
				Set-Content "$NewApp\node_modules\webrtc-polyfill\index.js" @(
					"// Stands in for webrtc-polyfill where node-datachannel has no build for this",
					"// system (see install.ps1): no WebRTC, so WebTorrent skips WebRTC peers.",
					"export const RTCPeerConnection = undefined",
					"export const RTCSessionDescription = undefined",
					"export const RTCIceCandidate = undefined",
					"export default {}"
				)
				Say "WebRTC: not available here, browser peers are left out"
			}
			if (-not (Test-Node @("--input-type=module", "-e", "await import('webtorrent')"))) {
				$ErrorActionPreference = "Continue"
				& $node --input-type=module -e "await import('webtorrent')"
				Fail "the app's torrent client does not load on this system."
			}
		} finally { Pop-Location }

		# ------------------------------------------------------------ install
		$command = Join-Path $App "scripts\torrent-stream.ps1"
		$wasRunning = $false
		if ((Test-Path $command) -and (Test-Path $InstallConf)) {
			$env:TORRENT_STREAM_HOME = $Root
			if ((& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $command status) -match "is running") {
				$wasRunning = $true
				Step "Stopping the running server"
				& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $command stop | Out-Null
			}
		}

		New-Item -ItemType Directory -Force -Path $ConfigPath, $DataPath, $BinDir, (Join-Path $Root "logs") | Out-Null
		$envFile = Join-Path $ConfigPath ".env"
		if (-not (Test-Path $envFile)) {
			$bytes = New-Object byte[] 32
			[Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
			$key = -join ($bytes | ForEach-Object { $_.ToString("x2") })
			Set-Content -Path $envFile -Encoding ASCII -Value @(
				"# Torrent Stream settings, read at every start. Changes apply after",
				"# torrent-stream restart.",
				"",
				"# Encrypts the stream links the add-on gives Stremio and the Trakt login",
				"# saved in this folder. Changing it means logging in to Trakt again.",
				"ENCRYPTION_KEY=$key",
				"",
				"# The web interface and add-on.",
				"PORT=3000",
				"",
				"# Where other peers connect. Forward it (TCP and UDP) on your router for",
				"# better seeding.",
				"TORRENT_PORT=6881",
				"",
				"# LOG_LEVEL=info"
			)
		}

		Remove-Item -Recurse -Force "$Root\.app.old" -ErrorAction SilentlyContinue
		if (Test-Path $App) { Move-Item $App "$Root\.app.old" }
		Move-Item $NewApp $App
		Remove-Item -Recurse -Force "$Root\.app.old" -ErrorAction SilentlyContinue

		[ordered]@{
			Channel = $Channel
			ConfigPath = $ConfigPath
			DataPath = $DataPath
			NodeDir = $NodeDir
			BinDir = $BinDir
		} | ConvertTo-Json | Set-Content -Path $InstallConf

		# The `torrent-stream` command on the user's PATH.
		Set-Content -Path (Join-Path $BinDir "torrent-stream.cmd") -Encoding ASCII -Value @(
			"@echo off",
			"set ""TORRENT_STREAM_HOME=$Root""",
			"powershell.exe -NoProfile -ExecutionPolicy Bypass -File ""$App\scripts\torrent-stream.ps1"" %*"
		)
		$userPath = [Environment]::GetEnvironmentVariable("Path", "User")
		$pathNote = $null
		if (-not (($userPath -split ";") -contains $BinDir)) {
			$joined = if ($userPath) { "$userPath;$BinDir" } else { $BinDir }
			[Environment]::SetEnvironmentVariable("Path", $joined, "User")
			$pathNote = "Open a new terminal to use the torrent-stream command."
		}
		$env:Path = "$BinDir;$env:Path"

		# ---------------------------------------------------------- autostart
		$env:TORRENT_STREAM_HOME = $Root
		function Ts { & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $command @args }
		if (Get-ScheduledTask -TaskName "Torrent Stream" -ErrorAction SilentlyContinue) {
			Ts start | Out-Null
		} else {
			$answer = $env:TORRENT_STREAM_AUTOSTART
			$canAsk = [Environment]::UserInteractive -and -not [Console]::IsInputRedirected
			# Without a terminal to ask on, it stays off, with nothing to show.
			if ($canAsk -and -not $answer) { Step "Autostart" }
			elseif ($answer -match "^(y|yes)$") { Step "Autostart" }
			if (-not $answer) {
				$answer = if ($canAsk) {
					Read-Host "Start Torrent Stream automatically when you log in? [y/N]"
				} else { "n" }
			}
			if ($answer -match "^(y|yes)$") {
				Ts autostart on
			} else {
				if ($canAsk -and -not $env:TORRENT_STREAM_AUTOSTART) { Say "Autostart is disabled." }
				if ($wasRunning) { Ts start | Out-Null }
			}
		}

		Step "Torrent Stream is installed"
		# Autostart was settled just above.
		$status = Ts status | Where-Object { $_ -notlike "Autostart:*" }
		$status | ForEach-Object { Say $_ }
		if (-not ($status -match "is running")) {
			Say "Start it with:  torrent-stream         (stops with Ctrl+C)"
			Say "           or:  torrent-stream start   (in the background)"
			Say "Then open:"
			Ts addresses
		}
		Say ""
		Say "All commands:   torrent-stream help"
		Say ""
		Say "The first time it runs, Windows may ask whether Node.js can use the network:"
		Say "allow it on private networks, or other devices cannot reach it."
		if ($pathNote) {
			Say ""
			Say $pathNote
		}
	} finally {
		Remove-Item -Recurse -Force $Work -ErrorAction SilentlyContinue
		Remove-Item -Recurse -Force $NewApp -ErrorAction SilentlyContinue
	}
}
