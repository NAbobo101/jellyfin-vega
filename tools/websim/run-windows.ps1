# Roda o simulador no Windows, a partir do codigo do conteiner ubuntu-dev.
#
# O codigo vive so no conteiner, e o conteiner nao publica portas: o simulador
# (Vite + react-native-web) precisa rodar onde o Chrome esta. Este script copia
# src/ e tools/websim/ para uma pasta de trabalho, instala as dependencias do
# simulador e sobe o servidor em http://127.0.0.1:5173.
#
# Uso (PowerShell):  docker exec ... e desnecessario, basta:
#   docker cp ubuntu-dev:/home/dev/work/tools/websim/run-windows.ps1 $env:TEMP\; & $env:TEMP\run-windows.ps1
param(
  [string]$Dest = "$env:LOCALAPPDATA\jellyfin-websim"
)
$ErrorActionPreference = 'Stop'

New-Item -ItemType Directory -Force $Dest | Out-Null
foreach ($d in 'src', 'websim') {
  if (Test-Path "$Dest\$d") { Remove-Item -Recurse -Force "$Dest\$d" }
}
docker cp ubuntu-dev:/home/dev/work/src "$Dest\src"
docker cp ubuntu-dev:/home/dev/work/tools/websim "$Dest\websim"
Copy-Item "$Dest\websim\package.json" "$Dest\package.json" -Force

Push-Location $Dest
try {
  npm install --no-audit --no-fund
  Start-Process 'http://127.0.0.1:5173/'
  npx vite --config websim/vite.config.ts --host 127.0.0.1
} finally {
  Pop-Location
}
