$ErrorActionPreference = 'Stop'
if ($PSVersionTable.PSVersion.Major -lt 7) {
    $shell = (Get-Command pwsh.exe -ErrorAction SilentlyContinue).Source
    if (!$shell) {
        $shell = Get-AppxPackage '*CodexPrimaryRuntime*' | Sort-Object Version -Descending |
            ForEach-Object { Join-Path $_.InstallLocation 'dependencies\native\powershell\pwsh.exe' } |
            Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
    }
    if (!$shell) { throw 'Для профиля звонков нужен PowerShell 7.' }
    & $shell -NoProfile -File $PSCommandPath
    exit $LASTEXITCODE
}

Set-Location "$PSScriptRoot/.."
$profilePath = "$env:LOCALAPPDATA/Abax/workshop-profile.ps1"
if (Test-Path -LiteralPath $profilePath -PathType Leaf) { & $profilePath *> $null }
if (!$env:LIVEKIT_INTERNAL_URL) { throw 'Настройте локальный профиль LiveKit по инструкции в CONTRIBUTING.md.' }
$mediaServer = [uri]$env:LIVEKIT_INTERNAL_URL
if (!$mediaServer.Host -or !$env:LIVEKIT_API_KEY -or !$env:LIVEKIT_API_SECRET) { throw 'Проверьте профиль звонков.' }
& curl.exe --noproxy '*' -fs --max-time 6 -o NUL $mediaServer.AbsoluteUri
if ($LASTEXITCODE) { throw 'LiveKit недоступен.' }

$nic = Find-NetRoute -RemoteIPAddress $mediaServer.Host | Where-Object IPAddress | Select-Object -First 1
$ip = $nic.IPAddress
if ($ip -notmatch '^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)') { throw 'Нет маршрута через локальную сеть.' }
if (Get-NetTCPConnection -State Listen -LocalPort 5271,5444 -ErrorAction SilentlyContinue) {
    throw 'Порт 5271 или 5444 уже занят. Остановите предыдущий запуск через Ctrl+C.'
}

# У каждой рабочей копии своя база, сертификат и сборка.
$hash = [System.Security.Cryptography.SHA256]::Create()
try {
    $id = [BitConverter]::ToString($hash.ComputeHash([Text.Encoding]::UTF8.GetBytes($PSScriptRoot))).Replace('-', '').Substring(0, 16)
} finally { $hash.Dispose() }
$root = "$env:LOCALAPPDATA/Abax/workshops/$id"
$d = "$root/wifi"
New-Item -ItemType Directory -Force -Path $d | Out-Null
$env:ABAX_PHONE_KEY = "$d/tls.key"
$env:ABAX_PHONE_CERT = "$d/tls.crt"
$env:ABAX_PHONE_DIST = "$d/site-workshop"
$env:VITE_ABAX_PHONE_ORIGIN = "https://$($ip):5444"
$env:LIVEKIT_URL = "wss://$($ip):5444"
$env:DATA_DIR = "$root/data"
$env:PORT = '5271'
$env:DOSKA_API_URL = $env:VITE_ABAX_PHONE_ORIGIN
$env:DOSKA_RELAY_URL = ''
& python scripts/workshop-cert.py $ip
if ($LASTEXITCODE) { throw 'Не удалось подготовить сертификат HTTPS.' }
Write-Host 'Собираю клиент для телефона...'
& node node_modules/vite/bin/vite.js build --outDir $env:ABAX_PHONE_DIST --emptyOutDir --logLevel error
if ($LASTEXITCODE) { throw 'Ошибка сборки клиента.' }
$env:ABAX_DEV_AUTH = $env:ABAX_DEV_SERVER = '1'
$env:NODE_ENV = 'development'
& node scripts/dev-phone.mjs
exit $LASTEXITCODE
