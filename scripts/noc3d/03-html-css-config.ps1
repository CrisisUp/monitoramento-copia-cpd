$ErrorActionPreference = 'Stop'
$raiz = (Get-Location).Path
$noc  = Join-Path $raiz 'grafana/noc'
$js   = Join-Path $noc 'js'
$css  = Join-Path $noc 'css'
$cfg  = Join-Path $noc 'config'
$int  = Join-Path $js  'integracao'

function Write-Arquivo {
  param([string]$Caminho, [string]$Conteudo)
  if (Test-Path $Caminho) {
    $r = Read-Host "  $Caminho existe. Sobrescrever? (s/N)"
    if ($r -ne 's') { Write-Host "