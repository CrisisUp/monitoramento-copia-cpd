#!/usr/bin/env sh
# ==============================================================================
# scripts/gerar_certs.sh — PKI de desenvolvimento para o listener mTLS (8883)
#
# Gera em certs/:
#   ca.crt / ca.key                      Autoridade certificadora local
#   server.crt / server.key              Mosquitto (SAN: localhost, mosquitto,
#                                        cpd-mosquitto, 127.0.0.1)
#   zabbix-client.crt / .key             Cliente do zabbix-server e da suíte E2E
#   client.crt / .key                    Cliente de operação (make mqtt-*)
#   exporter.crt / .key                  mosquitto-exporter (só lê $SYS)
#
# Idempotente: não sobrescreve nada que já exista, a menos que receba --forcar.
# Uso:  make certs            (roda num container, não precisa de openssl local)
#       sh scripts/gerar_certs.sh [--forcar] [diretorio]
#
# ATENÇÃO: é uma PKI de DESENVOLVIMENTO. Em produção, a CA e as chaves devem
# vir de um processo controlado (ver ADR-001) e nunca do repositório.
# ==============================================================================
set -eu

FORCAR=0
if [ "${1:-}" = "--forcar" ]; then FORCAR=1; shift; fi
DIR="${1:-certs}"
DIAS_CA=3650
DIAS_FOLHA=825
CLIENTES="zabbix-client client exporter"

command -v openssl >/dev/null 2>&1 || { echo "❌ openssl não encontrado (use: make certs)"; exit 1; }
mkdir -p "$DIR"
cd "$DIR"

if [ "$FORCAR" -eq 1 ]; then
  rm -f ca.* server.* zabbix-client.* client.* ./*.srl ./*.csr ./*.ext
fi

if [ -f ca.crt ] && [ -f ca.key ]; then
  echo "• CA já existe — mantida"
else
  openssl req -x509 -newkey rsa:3072 -sha256 -nodes -days "$DIAS_CA" \
    -keyout ca.key -out ca.crt -subj "/O=monitoramento-cpd/CN=cpd-dev-ca" \
    -addext "basicConstraints=critical,CA:TRUE" \
    -addext "keyUsage=critical,keyCertSign,cRLSign" 2>/dev/null
  echo "✅ CA criada"
fi

emitir() { # $1=nome  $2=CN  $3=extensões
  if [ -f "$1.crt" ] && [ -f "$1.key" ]; then
    echo "• $1 já existe — mantido"; return
  fi
  openssl req -newkey rsa:2048 -sha256 -nodes -keyout "$1.key" -out "$1.csr" \
    -subj "/O=monitoramento-cpd/CN=$2" 2>/dev/null
  printf '%s\n' "$3" > "$1.ext"
  openssl x509 -req -in "$1.csr" -CA ca.crt -CAkey ca.key -CAcreateserial \
    -days "$DIAS_FOLHA" -sha256 -extfile "$1.ext" -out "$1.crt" 2>/dev/null
  rm -f "$1.csr" "$1.ext"
  echo "✅ $1 emitido (CN=$2)"
}

emitir server cpd-mosquitto "basicConstraints=CA:FALSE
keyUsage=critical,digitalSignature,keyEncipherment
extendedKeyUsage=serverAuth
subjectAltName=DNS:localhost,DNS:mosquitto,DNS:cpd-mosquitto,IP:127.0.0.1"

for c in $CLIENTES; do
  emitir "$c" "$c" "basicConstraints=CA:FALSE
keyUsage=critical,digitalSignature
extendedKeyUsage=clientAuth"
done

# As chaves precisam ser legíveis pelo usuário do container (mosquitto/zabbix)
# no bind mount; o diretório certs/ inteiro está no .gitignore.
chmod 644 ./*.crt ./*.key

for f in server $CLIENTES; do
  openssl verify -CAfile ca.crt "$f.crt" >/dev/null || { echo "❌ $f.crt não valida contra a CA"; exit 1; }
done
echo "✅ Cadeia verificada em $(pwd)"
