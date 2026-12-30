# Run as the Windows account that should keep the copies. No elevation or stored login password.
[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][ValidatePattern('^[A-Za-z0-9][A-Za-z0-9.-]{0,200}$')][string]$Server,
    [Parameter(Mandatory=$true)][ValidatePattern('^ssh-ed25519 [A-Za-z0-9+/=]+$')][string]$VerifiedHostKey,
    [switch]$PrepareOnly
)
$ErrorActionPreference = 'Stop'
$root = Join-Path $env:LOCALAPPDATA 'ZhixingBackup'
$node = (Get-Command node.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
$gen = Join-Path $env:SystemRoot 'System32\OpenSSH\ssh-keygen.exe'
if (-not (Test-Path $gen)) { throw 'Windows OpenSSH Client is required.' }
if ([int](& $node -p 'process.versions.node.split(".")[0]') -lt 22) { throw 'Install Node 22 or 24 LTS.' }
New-Item -ItemType Directory -Force -Path $root | Out-Null
$identity = [System.Security.Principal.WindowsIdentity]::GetCurrent()
$sid = $identity.User.Value
& icacls.exe $root /inheritance:r /grant:r ("*" + $sid + ":(OI)(CI)F") '*S-1-5-18:(OI)(CI)F' | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Cannot protect the backup folder.' }
$key = Join-Path $root 'pull_key'
$pin = Join-Path $root 'known_hosts'
$line = "$Server $VerifiedHostKey"
if ((Test-Path $pin) -and ((Get-Content -Raw -LiteralPath $pin).Trim() -cne $line)) { throw 'Pinned host changed. Verify the server identity before proceeding.' }
[IO.File]::WriteAllText($pin, $line + [Environment]::NewLine, [Text.Encoding]::ASCII)
[IO.File]::WriteAllText((Join-Path $root 'host.txt'), $Server, [Text.Encoding]::ASCII)
[IO.File]::WriteAllText((Join-Path $root 'empty_config'), '')
if (-not (Test-Path $key)) {
    $params = '-q -t ed25519 -f "' + $key + '" -N "" -C zhixing-download-only'
    $p = Start-Process -FilePath $gen -ArgumentList $params -Wait -PassThru -NoNewWindow
    if ($p.ExitCode -ne 0) { throw 'Could not create a dedicated download key.' }
}
$client = Join-Path $root 'client.mjs'
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'client.mjs') -Destination $client -Force
if ($PrepareOnly) {
    Write-Output 'Install only this public key on the restricted backup identity. Never share the private file.'
    Get-Content -LiteralPath ($key + '.pub')
    return
}
& $node $client
if ($LASTEXITCODE -ne 0) { throw 'First pull failed. Task not scheduled. Check status.json and the restricted SSH account.' }
$name = 'Zhixing-Encrypted-Pull'
$existing = Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue
if ($existing -and ($existing.Actions.Arguments -cne ('"' + $client + '"'))) { throw 'An unrelated task has this name.' }
$run = New-ScheduledTaskAction -Execute $node -Argument ('"' + $client + '"') -WorkingDirectory $root
$login = New-ScheduledTaskTrigger -AtLogOn -User $identity.Name
$periodic = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(5) -RepetitionInterval (New-TimeSpan -Hours 3)
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Hours 2)
$principal = New-ScheduledTaskPrincipal -UserId $identity.Name -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName $name -Action $run -Trigger @($login,$periodic) -Settings $settings -Principal $principal -Force | Out-Null
Get-ScheduledTask -TaskName $name | Select-Object TaskName,State
Write-Output $root
