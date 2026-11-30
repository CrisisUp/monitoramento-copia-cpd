#!/usr/bin/env bash
# Reorganiza grafana/noc/ respeitando a estrutura real (noc3d.html + cena3d.js).
# Uso: ./scripts/reorganizar-noc.sh [--dry-run]
set -euo pipefail

DRY_RUN=0
[[ "${1:-}" == "--dry-run" ]] && DRY_RUN=1

RAIZ="$(pwd)"
NOC="$RAIZ/grafana/noc"
ENTRADA="$NOC/noc3d.html"

if [[ ! -d "$NOC" ]]; then
  echo "ERRO: grafana/noc não encontrado em $RAIZ" >&2
  exit 1
fi
if [[ ! -f "$ENTRADA" ]]; then
  echo "ERRO: $ENTRADA não encontrado. Este script assume noc3d.html como entrada." >&2
  exit 1
fi

log()  { echo -e "$*"; }
ok()   { echo -e "  [ok]  $*"; }
novo() { echo -e "  [+]   $*"; }
dry()  { echo -e "  [dry] $*"; }

pasta() {
  local p="$1"
  if [[ -d "$p" ]]; then ok "pasta já existe: ${p#$RAIZ/}"; return; fi
  if [[ $DRY_RUN -eq 1 ]]; then dry "criaria pasta: ${p#$RAIZ/}"; return; fi
  mkdir -p "$p"; novo "pasta criada: ${p#$RAIZ/}"
}

arquivo() {
  local p="$1"; local conteudo="${2:-}"
  if [[ -f "$p" ]]; then ok "arquivo já existe: ${p#$RAIZ/}"; return; fi
  if [[ $DRY_RUN -eq 1 ]]; then dry "criaria arquivo: ${p#$RAIZ/}"; return; fi
  mkdir -p "$(dirname "$p")"
  printf '%s\n' "$conteudo" > "$p"
  novo "arquivo criado: ${p#$RAIZ/}"
}

log "=== Reorganização do NOC 3D (estrutura real) ==="
log "Raiz:    $RAIZ"
log "NOC:     $NOC"
log "Entrada: $ENTRADA"
[[ $DRY_RUN -eq 1 ]] && log "MODO: DRY-RUN"

# 0. Backup
if [[ $DRY_RUN -eq 0 ]]; then
  ts="$(date +%Y%m%d-%H%M%S)"
  backup="$RAIZ/.backup-noc-$ts"
  log ""
  log "[0] Backup -> ${backup#$RAIZ/}"
  cp -r "$NOC" "$backup"
  novo "backup criado"
else
  log ""
  log "[0] Backup ignorado (dry-run)"
fi

# 1. Estrutura de pastas (sem tocar em vendor/)
log ""
log "[1] Criando estrutura de pastas"
pasta "$NOC/js"
pasta "$NOC/js/integracao"
pasta "$NOC/js/ui"
pasta "$NOC/css"
pasta "$NOC/config"
pasta "$NOC/assets"
pasta "$NOC/assets/img"
pasta "$NOC/assets/fonts"
pasta "$RAIZ/tests/js/unit"
pasta "$RAIZ/tests/js/e2e"
pasta "$RAIZ/docs/adr"

# 2. Preservar noc3d.html (não renomear)
log ""
log "[2] Entrada HTML"
ok "mantendo $ENTRADA como está (não renomeio para index.html)"

# 3. Stubs — respeitando os nomes reais
log ""
log "[3] Criando stubs (não sobrescreve existentes)"

# cena3d.js já existe? Se sim, deixa. Se não, cria stub apontando para o novo.
if [[ -f "$NOC/cena3d.js" ]]; then
  ok "cena3d.js já existe (mantido)"
else
  arquivo "$NOC/cena3d.js" "// Reexporta a fábrica refatorada para manter o import './cena3d.js' do noc3d.html.
export { criarCena } from './js/cena.js';"
fi

# js/constantes.js e js/utils.js: stubs com aviso
arquivo "$NOC/js/constantes.js" "// TODO: substituir pelo conteúdo completo de constantes.js (paletas, RACK, ANIMACAO, VISTA_INICIAL, CENARIOS).
export const COR = Object.freeze({});
export const PALETA = Object.freeze({});
export const RACK = Object.freeze({});
export const ANIMACAO = Object.freeze({});
export const VISTA_INICIAL = Object.freeze({});
export const CENARIOS_MANUTENCAO = Object.freeze({});"

arquivo "$NOC/js/utils.js" "// TODO: substituir pelo conteúdo completo de utils.js.
export function normalizarNumero(v){ return typeof v==='number'&&Number.isFinite(v)?v:null; }"

# js/cena.js: stub. O cena3d.js reexporta daqui.
arquivo "$NOC/js/cena.js" "// TODO: substituir pelo conteúdo completo de cena.js (a fábrica criarCena refatorada).
export function criarCena() { throw new Error('cena.js ainda é stub — cole o conteúdo completo.'); }"

# config
arquivo "$NOC/config/zabbix.example.json" '{
  "api": "/api/datasources/proxy/uid/zabbix/api_jsonrpc.php",
  "usuario": "Admin",
  "senha": "TROCAR",
  "hostname": "esp32-cpd",
  "intervaloMs": 5000,
  "timeoutMs": 8000,
  "schemaUrl": "/public/grafana-custom/firmware/status-schema.json"
}'

arquivo "$NOC/config/cenarios.manutencao.json" '{"preventiva_porta":{"descricao":"Janela preventiva","abrirPortaRack":true,"ambiente":{"online":true,"energia":1,"agua":0,"porta":1,"invasoes":0,"temperatura":22.5,"umidade":47},"servidores":[{"id":"srv1","nome":"SRV-01","estado":"ok","cpu":25}],"silenciarGiroflex":false}}'

# integração — stubs, preenchidos depois
arquivo "$NOC/js/integracao/zabbix.js" "// TODO: cliente Zabbix via proxy do Grafana.
export async function chamarZabbix(_metodo, _params) { throw new Error('stub'); }"

arquivo "$NOC/js/integracao/polling.js" "// TODO: loop de atualização com backoff.
export function iniciarPolling() { throw new Error('stub'); }"

arquivo "$NOC/js/integracao/status.js" "// Gerenciador do badge 'Conectando ao Zabbix...'.
export function atualizarStatus(texto, { erro = false } = {}) {
  const el = document.getElementById('badge');
  if (!el) return;
  el.textContent = texto;
  el.classList.toggle('erro', erro);
}"

# ui
arquivo "$NOC/js/ui/painelManutencao.js" "export function montarPainelManutencao(){ return null; }"
arquivo "$NOC/js/ui/notificacoes.js" "export function toast(m){ console.info('[toast]', m); }"

# css separado (extrai o <style> inline do HTML depois)
arquivo "$NOC/css/noc3d.css" "/* Extraia o <style> inline de noc3d.html para cá quando for conveniente. */
html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: #15181d; }
#three-container { position: absolute; inset: 0; width: 100%; height: 100%; }
.mock-badge { position: absolute; top: 12px; left: 12px; z-index: 100; padding: 6px 12px; border-radius: 3px; font: 11px monospace; color: #8e959e; background: rgba(17,18,23,0.85); border: 1px solid #2c3038; pointer-events: none; }
.mock-badge.erro { color: #f2495c; border-color: #f2495c; }"

# package.json na raiz
arquivo "$RAIZ/package.json" '{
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
}'

# teste unitário placeholder
arquivo "$RAIZ/tests/js/unit/utils.test.js" "import { describe, it, expect } from 'vitest';
import { normalizarNumero } from '../../../grafana/noc/js/utils.js';
describe('normalizarNumero', () => {
  it('aceita número', () => expect(normalizarNumero(1)).toBe(1));
  it('rejeita NaN', () => expect(normalizarNumero(NaN)).toBeNull());
  it('rejeita string vazia', () => expect(normalizarNumero('')).toBeNull());
});"

# 4. .gitignore
log ""
log "[4] Atualizando .gitignore"
if [[ $DRY_RUN -eq 1 ]]; then
  dry "anexaria bloco ao .gitignore"
else
  if ! grep -q "noc3d (reorganizar-noc.sh)" "$RAIZ/.gitignore" 2>/dev/null; then
    cat >> "$RAIZ/.gitignore" <<'EOF'

# --- noc3d (reorganizar-noc.sh) ---
node_modules/
coverage/
playwright-report/
test-results/
.backup-noc-*/
grafana/noc/config/zabbix.local.json
grafana/noc/config/*.local.json
EOF
    novo "bloco anexado ao .gitignore"
  else
    ok "bloco já presente"
  fi
fi

# 5. Verificações
log ""
log "[5] Verificações"
faltando=0
for alvo in \
  "grafana/noc/noc3d.html" \
  "grafana/noc/cena3d.js" \
  "grafana/noc/js/cena.js" \
  "grafana/noc/js/constantes.js" \
  "grafana/noc/js/utils.js" \
  "grafana/noc/css/noc3d.css" \
  "grafana/noc/vendor/three.module.min.js"
do
  if [[ -f "$RAIZ/$alvo" ]]; then ok "$alvo"; else echo -e "  [!!] FALTANDO: $alvo"; faltando=$((faltando+1)); fi
done

if [[ $faltando -gt 0 ]]; then
  log ""
  log "ATENÇÃO: $faltando arquivo(s) faltando."
  log "  Se three.module.min.js não existir em grafana/noc/vendor/, o cena3d.js não carrega."
fi

log ""
log "=== Concluído ==="
log "Próximos passos:"
log "  1. Confirme que grafana/noc/vendor/three.module.min.js existe."
log "  2. Substitua js/constantes.js, js/utils.js e js/cena.js pelos arquivos completos."
log "  3. Coloque um importmap em noc3d.html apontando 'three' e 'three/addons/'."
log "  4. npm install && npm run serve:noc"
log "  5. Abra http://127.0.0.1:5500/noc3d.html com F12 aberto."