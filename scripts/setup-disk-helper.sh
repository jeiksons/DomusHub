#!/usr/bin/env bash
set -euo pipefail

if [[ "$EUID" -ne 0 ]]; then
  echo "Execute com sudo: sudo bash scripts/setup-disk-helper.sh"
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SRC_HELPER="${SCRIPT_DIR}/domushub-disk-helper.sh"
DST_HELPER="/usr/local/sbin/domushub-disk-helper"
SUDOERS_FILE="/etc/sudoers.d/domushub-disk-helper"

if [[ ! -f "$SRC_HELPER" ]]; then
  echo "Arquivo não encontrado: $SRC_HELPER"
  exit 1
fi

# Descobre o usuário que executa o DomusHub (prioriza SUDO_USER, depois dono do diretório)
APP_USER="${1:-${SUDO_USER:-}}"
if [[ -z "$APP_USER" || "$APP_USER" == "root" ]]; then
  APP_USER=$(stat -c '%U' "${SCRIPT_DIR}/.." 2>/dev/null || true)
fi
if [[ -z "$APP_USER" || "$APP_USER" == "root" ]]; then
  echo "Informe o usuário do DomusHub: sudo bash scripts/setup-disk-helper.sh <usuario>"
  exit 1
fi
if [[ ! "$APP_USER" =~ ^[a-z_][a-z0-9_-]{0,31}$ ]] || ! id "$APP_USER" >/dev/null 2>&1; then
  echo "Usuário inválido: $APP_USER"
  exit 1
fi

install -o root -g root -m 0755 "$SRC_HELPER" "$DST_HELPER"

TMP_SUDOERS=$(mktemp /tmp/domushub-sudoers.XXXXXX)
trap 'rm -f "$TMP_SUDOERS"' EXIT
printf '%s ALL=(root) NOPASSWD: %s\n' "$APP_USER" "$DST_HELPER" > "$TMP_SUDOERS"
chmod 0440 "$TMP_SUDOERS"

visudo -cf "$TMP_SUDOERS"
install -o root -g root -m 0440 "$TMP_SUDOERS" "$SUDOERS_FILE"

echo "OK! Liberacao unica concluida para o usuario '$APP_USER'."
echo "Agora voce pode montar, formatar e ativar novos HDs direto pela aba Armazenamento do DomusHub (sem precisar abrir SSH)."
