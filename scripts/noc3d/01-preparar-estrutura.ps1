<#
.SYNOPSIS
  Etapa 1 — Prepara a estrutura de pastas do noc3d em grafana/noc/.
  - Cria js/, css/, config/, assets/.
  - Faz backup do estado atual em .backup/noc-<timestamp>/.
  - Detecta onde está o index.html atual e o three.module.min.js.
  - Não move nem apaga arquivos: apenas relata o que encontrou.
#>

$ErrorActionPreference = 'Stop'
$raiz = (Get-Location).Path
$noc  = Join-Path $raiz 'grafana/noc'

if (-not (Test-Path $noc)) {
  throw "Pasta não encontrada: $noc. Execute a partir da raiz do repo."
}

$timestamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$backup = Join-Path $raiz ".backup/noc-$timestamp"

Write-Host "==> Backup do estado atual em $backup"
New-Item -ItemType Directory -Force -Path $backup | Out-Null
Copy-Item -Recurse -Force $noc (Join-Path $backup 'noc')

Write-Host "==> Criando estrutura de pastas"
$pastas = @('js','js/integracao','js/ui','css','config','assets/img','assets/fonts')
foreach ($p in $pastas) {
  $destino = Join-Path $noc $p
  if (-not (Test-Path $destino)) {
    New-Item -ItemType Directory -Force -Path $destino | Out-Null
    Write-Host "    + $p"
  } else {
    Write-Host "    = $p (já existe)"
  }
}

Write-Host "`n==> Diagnóstico do que existe hoje"
$achados = [ordered]@{
  'index.html'                  = Get-ChildItem -Path $noc -Filter 'index.html' -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty FullName
  'noc3d.html'                  = Get-ChildItem -Path $noc -Filter 'noc3d.html' -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty FullName
  'three.module.min.js'         = Get-ChildItem -Path $noc -Filter 'three.module.min.js' -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty FullName
  'OrbitControls.js'            = Get-ChildItem -Path $noc -Filter 'OrbitControls.js' -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty FullName
  'cena.js / Texto colado.txt'  = Get-ChildItem -Path $noc -Include 'cena.js','Texto colado.txt' -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty FullName
}

foreach ($chave in $achados.Keys) {
  $valor = $achados[$chave]
  if ($valor) {
    Write-Host ("    [OK]  {0,-30} -> {1}" -f $chave, ($valor -replace [regex]::Escape($raiz),'.'))
  } else {
    Write-Host ("    [--]  {0,-30} -> não encontrado" -f $chave)
  }
}

Write-Host "`n==> Resumo do que o Script 2 vai precisar"
if (-not $achados['three.module.min.js']) {
  Write-Warning "three.module.min.js não encontrado. O cena.js não vai carregar até você baixá-lo."
  Write-Host    "    Baixe de: https://unpkg.com/three@0.160.0/build/three.module.min.js"
  Write-Host    "    e coloque em: grafana/noc/vendor/three.module.min.js"
}
if (-not $achados['index.html'] -and -not $achados['noc3d.html']) {
  Write-Warning "Nenhum index.html/noc3d.html encontrado. O Script 2 vai gerar um novo."
}

Write-Host "`nEtapa 1 concluída. Backup em: $backup"