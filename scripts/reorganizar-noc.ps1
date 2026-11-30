<#
.SYNOPSIS
    Reorganiza grafana/noc/ de forma incremental e não destrutiva.
.DESCRIPTION
    - Cria a árvore js/, css/, config/, assets/, tests/js/.
    - Move index.html (se existir solto) para grafana/noc/index.html.
    - NÃO apaga nada. Se um arquivo já existe, avisa e pula.
    - Gera stubs vazios só onde falta.
    - Faz backup da árvore atual em .backup-noc-<timestamp>\ antes de tocar.
.EXAMPLE
    PS> .\scripts\reorganizar-noc.ps1
    PS> .\scripts\reorganizar-noc.ps1 -DryRun
#>
[CmdletBinding()]
param(
    [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
$raiz = Get-Location
$noc  = Join-Path $raiz 'grafana\noc'

if (-not (Test-Path $noc)) {
    Write-Error "Pasta grafana/noc não encontrada em $raiz. Rode a partir da raiz do repo."
}

function Garantir-Pasta([string]$caminho) {
    if (Test-Path $caminho) {
        Write-Host "  [ok] pasta já existe: $caminho" -ForegroundColor DarkGray
        return
    }
    if ($DryRun) { Write-Host "  [dry] criaria pasta: $caminho" -ForegroundColor Yellow; return }
    New-Item -ItemType Directory -Path $caminho -Force | Out-Null
    Write-Host "  [+] pasta criada: $caminho" -ForegroundColor Green
}

function Garantir-Arquivo([string]$caminho, [string]$conteudo = '') {
    if (Test-Path $caminho) {
        Write-Host "  [ok] arquivo já existe: $caminho" -ForegroundColor DarkGray
        return
    }
    if ($DryRun) { Write-Host "  [dry] criaria arquivo: $caminho" -ForegroundColor Yellow; return }
    $dir = Split-Path $caminho -Parent
    if ($dir -and -not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
    Set-Content -Path $caminho -Value $conteudo -Encoding UTF8
    Write-Host "  [+] arquivo criado: $caminho" -ForegroundColor Green
}

function Mover-Se-Existir([string]$origem, [string]$destino) {
    if (-not (Test-Path $origem)) { return $false }
    if (Test-Path $destino) {
        Write-Host "  [!] destino já existe, não sobrescrevo: $destino" -ForegroundColor Yellow
        return $false
    }
    if ($DryRun) {
        Write-Host "  [dry] moveria $origem -> $destino" -ForegroundColor Yellow
        return $true
    }
    $dir = Split-Path $destino -Parent
    if ($dir -and -not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
    Move-Item -Path $origem -Destination $destino
    Write-Host "  [>] movido: $origem -> $destino" -ForegroundColor Cyan
    return $true
}

Write-Host "`n=== Reorganização do NOC 3D ===" -ForegroundColor Magenta
Write-Host "Raiz: $raiz"
Write-Host "NOC : $noc"
if ($DryRun) { Write-Host "MODO: DRY-RUN (nada será alterado)`n" -ForegroundColor Yellow }

# ---------------------------------------------------------------------------
# 0. Backup não destrutivo da árvore noc/ atual
# ---------------------------------------------------------------------------
if (-not $DryRun) {
    $timestamp = Get-Date -Format 'yyyyMMdd-HHmmss'
    $backup = Join-Path $raiz ".backup-noc-$timestamp"
    Write-Host "`n[0] Backup da árvore atual -> $backup" -ForegroundColor Cyan
    Copy-Item -Path $noc -Destination $backup -Recurse -Force
    Write-Host "  [+] backup criado" -ForegroundColor Green
} else {
    Write-Host "`n[0] Backup ignorado (dry-run)" -ForegroundColor Yellow
}

# ---------------------------------------------------------------------------
# 1. Criar árvore de pastas
# ---------------------------------------------------------------------------
Write-Host "`n[1] Criando estrutura de pastas" -ForegroundColor Cyan
Garantir-Pasta (Join-Path $noc 'js')
Garantir-Pasta (Join-Path $noc 'js\integracao')
Garantir-Pasta (Join-Path $noc 'js\ui')
Garantir-Pasta (Join-Path $noc 'css')
Garantir-Pasta (Join-Path $noc 'config')
Garantir-Pasta (Join-Path $noc 'assets')
Garantir-Pasta (Join-Path $noc 'assets\img')
Garantir-Pasta (Join-Path $noc 'assets\fonts')

# Tests na raiz (ao lado dos Python)
Garantir-Pasta (Join-Path $raiz 'tests\js\unit')
Garantir-Pasta (Join-Path $raiz 'tests\js\e2e')

# Docs
Garantir-Pasta (Join-Path $raiz 'docs')

# ---------------------------------------------------------------------------
# 2. Mover index.html/noc3d.html soltos, se existirem
# ---------------------------------------------------------------------------
Write-Host "`n[2] Localizando HTML de entrada" -ForegroundColor Cyan
$candidatos = @('index.html', 'noc3d.html', 'noc.html')
foreach ($nome in $candidatos) {
    $origem = Join-Path $noc $nome
    if (Test-Path $origem) {
        if ($nome -eq 'index.html') {
            Write-Host "  [ok] index.html já está no lugar: $origem" -ForegroundColor DarkGray
        } else {
            Mover-Se-Existir $origem (Join-Path $noc 'index.html') | Out-Null
        }
    }
}
# Também procura HTML solto em grafana/ (caso alguém tenha colocado lá)
Get-ChildItem -Path (Join-Path $raiz 'grafana') -Filter '*.html' -File -ErrorAction SilentlyContinue |
    Where-Object { $_.DirectoryName -ne $noc } |
    ForEach-Object {
        Write-Host "  [!] HTML encontrado fora de noc/: $($_.FullName) (não movo automaticamente)" -ForegroundColor Yellow
    }

# ---------------------------------------------------------------------------
# 3. Criar stubs (só onde falta)
# ---------------------------------------------------------------------------
Write-Host "`n[3] Criando stubs de arquivos" -ForegroundColor Cyan

$stubMain = @'
/**
 * Bootstrap da página do NOC.
 * Preencha conforme a integração com Zabbix for definida.
 */
import { criarCena } from './cena.js';

const caixa = document.getElementById('caixa');
if (!caixa) {
  console.error('Contêiner #caixa não encontrado.');
} else {
  try {
    const cena = criarCena(caixa);
    // window.cena = cena; // expõe para debug
    console.info('[noc3d] cena inicializada');
  } catch (erro) {
    console.error('[noc3d] falha ao inicializar:', erro);
  }
}
'@

$stubCena = @'
/**
 * Placeholder — substitua pelo conteúdo completo de cena.js.
 * Este arquivo só existe para a página não quebrar o import.
 */
export function criarCena(caixa) {
  throw new Error('cena.js ainda não foi preenchido. Copie o arquivo completo.');
}
'@

$stubConstantes = @'
/**
 * Placeholder — substitua pelo conteúdo completo de constantes.js.
 */
export const COR = Object.freeze({});
export const PALETA = Object.freeze({});
export const RACK = Object.freeze({});
export const ANIMACAO = Object.freeze({});
export const VISTA_INICIAL = Object.freeze({});
export const CENARIOS_MANUTENCAO = Object.freeze({});
'@

$stubUtils = @'
/**
 * Placeholder — substitua pelo conteúdo completo de utils.js.
 */
export function normalizarNumero(v) { return typeof v === 'number' && Number.isFinite(v) ? v : null; }
'@

$stubCss = @'
/* Estilos base da página do NOC 3D */
html, body { margin: 0; padding: 0; height: 100%; background: #15181d; color: #d7dbe0; font-family: system-ui, sans-serif; }
#status { padding: 8px 16px; font-size: 13px; color: #8b949e; }
#caixa { width: 100%; height: calc(100vh - 40px); display: block; }
'@

$stubConfigCenarios = @'
{
  "preventiva_porta": {
    "descricao": "Janela preventiva com porta aberta",
    "abrirPortaRack": true,
    "ambiente": { "online": true, "energia": 1, "agua": 0, "porta": 1, "invasoes": 0, "temperatura": 22.5, "umidade": 47 },
    "servidores": [
      { "id": "srv1", "nome": "SRV-01", "estado": "ok", "cpu": 25 },
      { "id": "srv2", "nome": "SRV-02", "estado": "atencao", "cpu": 55 },
      { "id": "srv3", "nome": "SRV-03", "estado": "ok", "cpu": 28 }
    ],
    "silenciarGiroflex": false
  }
}
'@

$stubConfigZabbix = @'
{
  "url": "http://zabbix.local/api_jsonrpc.php",
  "token": "SEU_TOKEN_AQUI",
  "hostids": ["10084"],
  "intervaloMs": 5000,
  "timeoutMs": 8000
}
'@

$stubIndex = @'
<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>NOC / CPD — Visão 3D</title>
  <link rel="stylesheet" href="./css/noc3d.css" />
  <script type="importmap">
  {
    "imports": {
      "three": "./vendor/three.module.min.js",
      "three/addons/": "./vendor/jsm/"
    }
  }
  </script>
</head>
<body>
  <header><span id="status" role="status" aria-live="polite">Conectando ao Zabbix...</span></header>
  <main><div id="caixa" aria-label="Sala do CPD em 3D"></div></main>
  <script type="module" src="./js/main.js"></script>
</body>
</html>
'@

$stubPackage = @'
{
  "name": "monitoramento-cpd",
  "private": true,
  "type": "module",
  "scripts": {
    "serve:noc": "http-server grafana/noc -p 5500 -c-1",
    "test:js": "vitest run --dir tests/js/unit"
  },
  "devDependencies": {
    "vitest": "^2.0.0",
    "jsdom": "^24.0.0",
    "http-server": "^14.1.1"
  }
}
'@

$stubEditorconfig = @'
root = true

[*]
charset = utf-8
end_of_line = lf
insert_final_newline = true
trim_trailing_whitespace = true
indent_style = space
indent_size = 2

[*.py]
indent_size = 4

[*.{yml,yaml}]
indent_size = 2
'@

Garantir-Arquivo (Join-Path $noc 'js\main.js')         $stubMain
Garantir-Arquivo (Join-Path $noc 'js\cena.js')         $stubCena
Garantir-Arquivo (Join-Path $noc 'js\constantes.js')   $stubConstantes
Garantir-Arquivo (Join-Path $noc 'js\utils.js')        $stubUtils
Garantir-Arquivo (Join-Path $noc 'css\noc3d.css')      $stubCss
Garantir-Arquivo (Join-Path $noc 'config\cenarios.manutencao.json') $stubConfigCenarios
Garantir-Arquivo (Join-Path $noc 'config\zabbix.example.json')      $stubConfigZabbix
Garantir-Arquivo (Join-Path $noc 'index.html')         $stubIndex
Garantir-Arquivo (Join-Path $raiz 'package.json')      $stubPackage
Garantir-Arquivo (Join-Path $raiz '.editorconfig')     $stubEditorconfig

# Stubs de integração e UI
Garantir-Arquivo (Join-Path $noc 'js\integracao\zabbix.js')  "export function conectarZabbix() { throw new Error('stub'); }`n"
Garantir-Arquivo (Join-Path $noc 'js\integracao\polling.js') "export function iniciarPolling() { throw new Error('stub'); }`n"
Garantir-Arquivo (Join-Path $noc 'js\integracao\status.js')  "export function atualizarStatus(texto) { const el = document.getElementById('status'); if (el) el.textContent = texto; }`n"
Garantir-Arquivo (Join-Path $noc 'js\ui\painelManutencao.js') "export function montarPainelManutencao() { return null; }`n"
Garantir-Arquivo (Join-Path $noc 'js\ui\notificacoes.js')     "export function toast(msg) { console.info('[toast]', msg); }`n"

# Teste unitário placeholder
Garantir-Arquivo (Join-Path $raiz 'tests\js\unit\utils.test.js') @'
import { describe, it, expect } from 'vitest';
import { normalizarNumero } from '../../../grafana/noc/js/utils.js';

describe('normalizarNumero', () => {
  it('aceita número finito', () => expect(normalizarNumero(42)).toBe(42));
  it('rejeita NaN', () => expect(normalizarNumero(NaN)).toBeNull());
  it('rejeita string vazia', () => expect(normalizarNumero('')).toBeNull());
});
'@

# ---------------------------------------------------------------------------
# 4. .gitignore (append idempotente)
# ---------------------------------------------------------------------------
Write-Host "`n[4] Atualizando .gitignore" -ForegroundColor Cyan
$gitignore = Join-Path $raiz '.gitignore'
$bloco = @'

# --- noc3d (adicionado por reorganizar-noc.ps1) ---
node_modules/
coverage/
playwright-report/
test-results/
.backup-noc-*/
grafana/noc/config/zabbix.local.json
grafana/noc/config/*.local.json

# --- Python (se ainda não estiver) ---
__pycache__/
*.py[cod]
.pytest_cache/
'@
if ($DryRun) {
    Write-Host "  [dry] anexaria bloco ao .gitignore" -ForegroundColor Yellow
} else {
    if (-not (Test-Path $gitignore)) { New-Item -ItemType File -Path $gitignore | Out-Null }
    $atual = Get-Content $gitignore -Raw -ErrorAction SilentlyContinue
    if ($atual -notmatch 'noc3d \(adicionado') {
        Add-Content -Path $gitignore -Value $bloco
        Write-Host "  [+] bloco anexado ao .gitignore" -ForegroundColor Green
    } else {
        Write-Host "  [ok] bloco já presente no .gitignore" -ForegroundColor DarkGray
    }
}

# ---------------------------------------------------------------------------
# 5. Verificações pós-execução
# ---------------------------------------------------------------------------
Write-Host "`n[5] Verificações" -ForegroundColor Cyan
$faltando = @()
foreach ($alvo in @(
    'grafana\noc\index.html',
    'grafana\noc\js\main.js',
    'grafana\noc\js\cena.js',
    'grafana\noc\js\constantes.js',
    'grafana\noc\js\utils.js',
    'grafana\noc\css\noc3d.css',
    'grafana\noc\vendor\three.module.min.js'
)) {
    $p = Join-Path $raiz $alvo
    if (Test-Path $p) { Write-Host "  [ok] $alvo" -ForegroundColor DarkGray }
    else { Write-Host "  [!!] FALTANDO: $alvo" -ForegroundColor Red; $faltando += $alvo }
}

if ($faltando.Count -gt 0) {
    Write-Host "`nATENÇÃO: arquivos essenciais faltando:" -ForegroundColor Red
    $faltando | ForEach-Object { Write-Host "   - $_" }
    Write-Host "  O three.module.min.js precisa existir em grafana/noc/vendor/." -ForegroundColor Yellow
    Write-Host "  Se não existir, baixe a versão correspondente ao OrbitControls.js." -ForegroundColor Yellow
}

Write-Host "`n=== Concluído ===" -ForegroundColor Magenta
Write-Host "Próximos passos:"
Write-Host "  1. Substitua os stubs de js/cena.js, js/constantes.js e js/utils.js pelos arquivos completos."
Write-Host "  2. Rode: npm install"
Write-Host "  3. Rode: npm run serve:noc  e abra http://127.0.0.1:5500"
Write-Host "  4. Abra o Console (F12) e verifique o erro exato do 'Conectando ao Zabbix...'"
Write-Host ""