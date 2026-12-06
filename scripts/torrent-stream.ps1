# The `torrent-stream` command of an installed copy on Windows (see
# install.ps1). It ships inside the app, so every update brings the matching
# version; torrent-stream.cmd on PATH only points here.
#
# Usage: torrent-stream [run|start|stop|restart|status|autostart on|off|logs|
#                        update|uninstall [--all]]

$ErrorActionPreference = "Stop"

$Root = if ($env:TORRENT_STREAM_HOME) { $env:TORRENT_STREAM_HOME } else { Join-Path $env:USERPROFILE "torrent-stream" }
$InstallConf = Join-Path $Root "install.json"
$App = Join-Path $Root "app"
$Logs = Join-Path $Root "logs"
$LogFile = Join-Path $Logs "torrent-stream.log"
$PidFile = Join-Path $Root "torrent-stream.pid"
$TaskName = "Torrent Stream"
$Repo = "torrentstream/torrent-stream"

function Say([string]$Text) { Write-Host $Text }
function Fail([string]$Text) {
	Write-Host "torrent-stream: $Text" -ForegroundColor Red
	exit 1
}

if (-not (Test-Path $InstallConf)) { Fail "not installed in $Root." }
# Written by the installer: Channel, ConfigPath, DataPath, NodeDir, BinDir.
$Conf = Get-Content $InstallConf -Raw | ConvertFrom-Json
$Node = Join-Path $Conf.NodeDir "node.exe"

function Load-Env {
	$envFile = Join-Path $Conf.ConfigPath ".env"
	if (Test-Path $envFile) {
		foreach ($line in Get-Content $envFile) {
			if ($line -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$') {
				Set-Item "env:$($Matches[1])" $Matches[2].Trim().Trim('"').Trim("'")
			}
		}
	}
	if (-not $env:PORT) { $env:PORT = "3000" }
	$env:NODE_ENV = "production"
	$env:CONFIG_PATH = $Conf.ConfigPath
	$env:DATA_PATH = $Conf.DataPath
}

function Print-Addresses {
	Load-Env
	Say "  On this device:  http://localhost:$($env:PORT)"
	try {
		# Left out: virtual machine and container networks (Hyper-V and WSL
		# show as vEthernet), and addresses Windows made up without a network.
		Get-NetIPAddress -AddressFamily IPv4 -ErrorAction Stop |
			Where-Object {
				$_.IPAddress -notlike "127.*" -and $_.IPAddress -notlike "169.254.*" -and
				$_.InterfaceAlias -notmatch "^(vEthernet|VirtualBox|VMware|Docker|Loopback)"
			} |
			Sort-Object IPAddress -Unique |
			ForEach-Object { Say "  On the network:  http://$($_.IPAddress):$($env:PORT)" }
	} catch {}
}

function Autostart-Enabled {
	[bool](Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue)
}

function Pid-Running {
	if (-not (Test-Path $PidFile)) { return $false }
	$id = [int](Get-Content $PidFile -Raw)
	[bool](Get-Process -Id $id -ErrorAction SilentlyContinue)
}

function Running { Pid-Running }

function Rotate-Logs {
	New-Item -ItemType Directory -Force -Path $Logs | Out-Null
	if ((Test-Path $LogFile) -and (Get-Item $LogFile).Length -gt 10MB) {
		Move-Item -Force $LogFile "$LogFile.1"
	}
}

# Runs the server until it exits, its output in the log; what the scheduled
# task and `start` run. cmd merges the server's output into one file; its
# process ID, in the PID file, stops the server with it.
function Serve-Logged {
	Load-Env
	Rotate-Logs
	$server = "`"$Node`" --no-deprecation --expose-gc dist/server.js >> `"$LogFile`" 2>&1"
	$process = Start-Process cmd.exe -ArgumentList "/d /c `"$server`"" -WorkingDirectory $App `
		-WindowStyle Hidden -PassThru
	Set-Content -Path $PidFile -Value $process.Id
	$process.WaitForExit()
	exit $process.ExitCode
}

function Cmd-Run {
	if (Running) {
		Say "torrent-stream is already running in the background:"
		Print-Addresses
		Say "Stop it with: torrent-stream stop"
		return
	}
	Load-Env
	Set-Location $App
	& $Node --no-deprecation --expose-gc dist/server.js
	exit $LASTEXITCODE
}

function Cmd-Start {
	if (Running) {
		Say "torrent-stream is already running."
	} elseif (Autostart-Enabled) {
		Start-ScheduledTask -TaskName $TaskName
		Say "torrent-stream started."
	} else {
		Start-Process powershell.exe -WindowStyle Hidden -ArgumentList @(
			"-NoProfile", "-ExecutionPolicy", "Bypass", "-File", "`"$PSCommandPath`"", "serve"
		) | Out-Null
		Say "torrent-stream started."
	}
	Print-Addresses
}

function Cmd-Stop {
	$ErrorActionPreference = "Continue"
	if (Autostart-Enabled) {
		Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
	}
	if (Pid-Running) {
		$id = Get-Content $PidFile -Raw
		& taskkill.exe /PID $id.Trim() /T /F 2>&1 | Out-Null
	}
	Remove-Item -Force $PidFile -ErrorAction SilentlyContinue
	Say "torrent-stream stopped."
}

function Cmd-Status {
	Say ("Autostart: " + $(if (Autostart-Enabled) { "on" } else { "off" }))
	Say "Channel: $($Conf.Channel)"
	Say "Config:  $($Conf.ConfigPath)"
	Say "Data:    $($Conf.DataPath)"
	Say "Logs:    $LogFile"
	Say ""
	if (Running) {
		Say "torrent-stream is running:"
		Print-Addresses
	} else {
		Say "torrent-stream is not running."
	}
}

# A scheduled task at logon, for this user, without admin rights. wscript
# starts it without a window and passes on the exit code, so the task
# restarts it when it fails.
function Autostart-On {
	New-Item -ItemType Directory -Force -Path $Logs | Out-Null
	$vbs = Join-Path $Root "autostart.vbs"
	$command = "powershell.exe -NoProfile -ExecutionPolicy Bypass -File ""$App\scripts\torrent-stream.ps1"" serve"
	# VBScript escapes a quote inside a string by doubling it. Doubled here,
	# not inside the expandable string below, where "" would be read as one ".
	$vbsCommand = $command.Replace('"', '""')
	Set-Content -Path $vbs -Encoding ASCII -Value @(
		"Set shell = CreateObject(""WScript.Shell"")",
		"shell.Environment(""Process"")(""TORRENT_STREAM_HOME"") = ""$Root""",
		"WScript.Quit shell.Run(""$vbsCommand"", 0, True)"
	)
	$action = New-ScheduledTaskAction -Execute "wscript.exe" -Argument "`"$vbs`""
	$trigger = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
	$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
		-ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) `
		-MultipleInstances IgnoreNew
	Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings `
		-Description "Starts Torrent Stream at logon" -Force | Out-Null
	if (Pid-Running) { Cmd-Stop | Out-Null }
	Start-ScheduledTask -TaskName $TaskName
	Say "Autostart is enabled."
}

function Autostart-Off {
	if (Autostart-Enabled) {
		Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
	}
	Remove-Item -Force (Join-Path $Root "autostart.vbs") -ErrorAction SilentlyContinue
	Say "Autostart is disabled."
}

function Cmd-Logs {
	if (-not (Test-Path $LogFile)) { Fail "no logs yet in $Logs" }
	Get-Content $LogFile -Tail 100 -Wait
}

function Cmd-Update {
	$env:TORRENT_STREAM_HOME = $Root
	$script = Invoke-RestMethod "https://github.com/$Repo/releases/download/$($Conf.Channel)/install.ps1"
	Invoke-Expression $script
}

function Cmd-Uninstall([string]$Option) {
	$all = $Option -eq "--all"
	if ($all) {
		Say "This removes torrent-stream with its settings and downloads:"
		Say "  $($Conf.ConfigPath)"
		Say "  $($Conf.DataPath)"
		if ((Read-Host "Type yes to go on") -ne "yes") { Fail "nothing removed." }
	}
	Autostart-Off | Out-Null
	Cmd-Stop | Out-Null
	$path = [Environment]::GetEnvironmentVariable("Path", "User")
	if ($path) {
		$kept = ($path -split ";" | Where-Object { $_ -and $_ -ne $Conf.BinDir }) -join ";"
		[Environment]::SetEnvironmentVariable("Path", $kept, "User")
	}
	if ($all) {
		Remove-Item -Recurse -Force $Conf.ConfigPath, $Conf.DataPath -ErrorAction SilentlyContinue
	}
	Set-Location $env:USERPROFILE
	foreach ($path in @($Conf.NodeDir, $Logs, $PidFile, $InstallConf, $App)) {
		Remove-Item -Recurse -Force $path -ErrorAction SilentlyContinue
	}
	# torrent-stream.cmd is still running this command, and cmd reads it
	# again when this ends: remove it, and the folder if empty, once it has.
	Start-Process -FilePath "cmd.exe" -WindowStyle Hidden -ArgumentList (
		"/c ping -n 4 127.0.0.1 >nul & rmdir /s /q ""$($Conf.BinDir)"" & rmdir ""$Root"" 2>nul"
	)
	if ($all) {
		Say "torrent-stream is removed, with its settings and downloads."
	} else {
		Say "torrent-stream is removed. Your settings and downloads are still in:"
		Say "  $($Conf.ConfigPath)"
		Say "  $($Conf.DataPath)"
	}
}

$command = if ($args.Count -gt 0) { $args[0] } else { "run" }
switch ($command) {
	"run" { Cmd-Run }
	"serve" { Serve-Logged }
	"start" { Cmd-Start }
	"stop" { Cmd-Stop }
	"restart" { Cmd-Stop | Out-Null; Cmd-Start }
	"status" { Cmd-Status }
	"addresses" { Print-Addresses }
	"autostart" {
		switch ($args[1]) {
			"on" { Autostart-On }
			"off" { Autostart-Off }
			$null { Say ("Autostart: " + $(if (Autostart-Enabled) { "on" } else { "off" })) }
			default { Fail "usage: torrent-stream autostart on|off" }
		}
	}
	"logs" { Cmd-Logs }
	"update" { Cmd-Update }
	"uninstall" { Cmd-Uninstall $args[1] }
	{ $_ -in "help", "-h", "--help" } {
		Say "Usage: torrent-stream [command]"
		Say ""
		Say "  run (default)       run the server here, until Ctrl+C"
		Say "  start | stop        run or stop it in the background"
		Say "  restart | status"
		Say "  autostart on|off    start it when you log in"
		Say "  logs                follow the background server's log"
		Say "  update              install the newest $($Conf.Channel) version"
		Say "  uninstall [--all]   remove it; --all also removes settings and downloads"
	}
	default { Fail "unknown command: $command (see torrent-stream help)" }
}
