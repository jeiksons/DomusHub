#!/usr/bin/env bash
set -euo pipefail

export PATH="/usr/sbin:/usr/bin:/sbin:/bin"
umask 022

# DomusHub Local — Helper restrito de gerenciamento de discos
# Permite apenas: mount, format-mount e grant-access com validação estrita.

fail() {
  local msg="$1"
  local code="${2:-1}"
  local escaped
  escaped=$(printf '%s' "$msg" | sed 's/\\/\\\\/g; s/"/\\"/g' | tr '\r\n' '  ')
  printf '{"ok":false,"error":"%s"}\n' "$escaped"
  exit "$code"
}

validate_user() {
  local user="$1"
  if [[ ! "$user" =~ ^[a-z_][a-z0-9_-]{0,31}$ ]]; then
    fail "Usuário inválido." 2
  fi
  if [[ "$user" == "root" ]]; then
    fail "Não é permitido atribuir gravações ao usuário root." 2
  fi
  if ! id "$user" >/dev/null 2>&1; then
    fail "Usuário do sistema não encontrado." 2
  fi
}

validate_block_device() {
  local dev="$1"
  if [[ ! "$dev" =~ ^/dev/(sd[a-z][0-9]*|nvme[0-9]+n[0-9]+(p[0-9]+)?|hd[a-z][0-9]*|vd[a-z][0-9]*|mmcblk[0-9]+p[0-9]+)$ ]]; then
    fail "Dispositivo inválido ou não permitido: $dev" 2
  fi
  if [[ ! -b "$dev" ]]; then
    fail "Dispositivo de bloco não encontrado: $dev" 3
  fi
}

is_system_mountpoint() {
  local mp="$1"
  case "$mp" in
    /|/bin|/boot|/boot/*|/dev|/dev/*|/etc|/etc/*|/home|/lib|/lib64|/proc|/proc/*|/root|/run|/run/*|/sbin|/snap|/snap/*|/sys|/sys/*|/tmp|/usr|/usr/*|/var|/var/*)
      return 0
      ;;
  esac
  return 1
}

ensure_not_mounted_or_parent_of_mounted() {
  local dev="$1"
  local mounted_list
  mounted_list=$(lsblk -nr -o MOUNTPOINT "$dev" 2>/dev/null | sed '/^$/d' || true)
  if [[ -n "$mounted_list" ]]; then
    fail "O dispositivo (ou uma partição dele) está em uso/montado e não pode ser alterado." 4
  fi
}

ensure_not_os_disk() {
  local dev="$1"
  local dev_base
  dev_base=$(basename "$dev")
  local mp src chain parent_dev parent_base dev_pkname
  dev_pkname=$(lsblk -nr -o PKNAME "$dev" 2>/dev/null | head -n1 || true)

  for mp in / /boot /boot/efi /home /usr /var; do
    src=$(findmnt -nr -o SOURCE "$mp" 2>/dev/null || true)
    [[ -z "$src" ]] && continue
    chain=$(lsblk -snr -o PATH "$src" 2>/dev/null || printf '%s\n' "$src")
    while IFS= read -r parent_dev; do
      [[ -z "$parent_dev" ]] && continue
      parent_base=$(basename "$parent_dev")
      if [[ "$dev" == "$parent_dev" ]] || [[ "$dev_base" == "$parent_base" ]] || [[ -n "$dev_pkname" && "$dev_pkname" == "$parent_base" ]]; then
        fail "Este dispositivo pertence ao disco do sistema operacional ($mp) e não pode ser formatado." 4
      fi
    done <<< "$chain"
  done
}

is_posix_fs() {
  case "$1" in
    ext2|ext3|ext4|xfs|btrfs|f2fs)
      return 0
      ;;
  esac
  return 1
}

mount_opts_for_fs() {
  local fstype="$1"
  local owner="$2"
  local owner_uid owner_gid
  owner_uid=$(id -u "$owner")
  owner_gid=$(id -g "$owner")

  case "$fstype" in
    ext2|ext3|ext4|xfs|btrfs|f2fs)
      printf 'defaults,nofail,noatime,x-systemd.device-timeout=5s'
      ;;
    ntfs|ntfs3|fuseblk|ntfs-3g|vfat|exfat)
      printf 'defaults,nofail,noatime,uid=%s,gid=%s,umask=022,x-systemd.device-timeout=5s' "$owner_uid" "$owner_gid"
      ;;
    *)
      printf 'defaults,nofail,noatime,x-systemd.device-timeout=5s'
      ;;
  esac
}

live_mount_opts_for_fs() {
  local fstype="$1"
  local owner="$2"
  local owner_uid owner_gid
  owner_uid=$(id -u "$owner")
  owner_gid=$(id -g "$owner")

  case "$fstype" in
    ntfs|ntfs3|fuseblk|ntfs-3g|vfat|exfat)
      printf 'uid=%s,gid=%s,umask=022' "$owner_uid" "$owner_gid"
      ;;
    *)
      printf ''
      ;;
  esac
}

update_fstab_entry() {
  local dev="$1"
  local mountpoint="$2"
  local fstype="$3"
  local owner="$4"

  local uuid
  uuid=$(blkid -s UUID -o value "$dev" 2>/dev/null || true)
  if [[ -z "$uuid" ]] || [[ ! "$uuid" =~ ^[a-zA-Z0-9-]+$ ]]; then
    return 0
  fi

  local fstab_fs="$fstype"
  case "$fstype" in
    ntfs|ntfs3|fuseblk)
      if command -v mount.ntfs-3g >/dev/null 2>&1; then
        fstab_fs="ntfs-3g"
      else
        fstab_fs="auto"
      fi
      ;;
  esac

  local opts
  opts=$(mount_opts_for_fs "$fstab_fs" "$owner")

  local fstab="/etc/fstab"
  local tmp_fstab
  tmp_fstab=$(mktemp /etc/fstab.domushub.XXXXXX)

  awk -v u="UUID=${uuid}" -v mp="$mountpoint" '
    $0 == "# domushub-managed:" mp { next }
    $0 ~ "^#" { print; next }
    NF >= 2 && ($1 == u || $2 == mp) { next }
    { print }
  ' "$fstab" > "$tmp_fstab"

  printf '# domushub-managed:%s\nUUID=%s %s %s %s 0 2\n' "$mountpoint" "$uuid" "$mountpoint" "$fstab_fs" "$opts" >> "$tmp_fstab"
  chmod 0644 "$tmp_fstab"
  mv "$tmp_fstab" "$fstab"
}

prepare_recordings_dir() {
  local mountpoint="$1"
  local owner="$2"
  local fstype="${3:-}"
  local rec_dir="${mountpoint}/domushub-recordings"
  mkdir -p "$rec_dir"
  if [[ -z "$fstype" ]] || is_posix_fs "$fstype"; then
    chown "${owner}:${owner}" "$rec_dir" 2>/dev/null || true
    chmod 0755 "$rec_dir" 2>/dev/null || true
  fi
  printf '%s' "$rec_dir"
}

safe_mountpoint_for_dev() {
  local dev="$1"
  local base
  base=$(basename "$dev" | tr -cd 'a-zA-Z0-9_-')
  if [[ -z "$base" ]]; then
    fail "Nome de dispositivo inválido." 2
  fi
  printf '/mnt/domushub-%s' "$base"
}

cmd="${1:-}"
case "$cmd" in
  mount)
    [[ $# -eq 3 ]] || fail "Uso: mount <dispositivo> <usuario>" 2
    dev="$2"
    owner="$3"
    validate_block_device "$dev"
    validate_user "$owner"
    ensure_not_mounted_or_parent_of_mounted "$dev"

    fstype=$(blkid -s TYPE -o value "$dev" 2>/dev/null || true)
    if [[ -z "$fstype" ]]; then
      fail "Este disco ainda não está formatado. Use a opção Formatar e Usar." 5
    fi

    mountpoint=$(safe_mountpoint_for_dev "$dev")
    mkdir -p "$mountpoint"
    if findmnt -rn "$mountpoint" >/dev/null 2>&1; then
      fail "O ponto de montagem $mountpoint já está em uso." 4
    fi

    live_opts=$(live_mount_opts_for_fs "$fstype" "$owner")
    mount_err=""
    if [[ -n "$live_opts" ]]; then
      if ! mount_err=$(mount -o "$live_opts" "$dev" "$mountpoint" 2>&1); then
        fail "Não foi possível montar $dev ($fstype): ${mount_err:-verifique se o disco foi desconectado com segurança}" 6
      fi
    else
      if ! mount_err=$(mount "$dev" "$mountpoint" 2>&1); then
        fail "Não foi possível montar $dev ($fstype): ${mount_err:-erro desconhecido}" 6
      fi
    fi

    if is_posix_fs "$fstype"; then
      chown "${owner}:${owner}" "$mountpoint" 2>/dev/null || true
    fi

    rec_dir=$(prepare_recordings_dir "$mountpoint" "$owner" "$fstype")
    update_fstab_entry "$dev" "$mountpoint" "$fstype" "$owner" || true

    printf '{"ok":true,"devicePath":"%s","mountpoint":"%s","recordingsDir":"%s","fstype":"%s","persistent":true}\n' \
      "$dev" "$mountpoint" "$rec_dir" "$fstype"
    ;;

  format-mount)
    [[ $# -eq 5 ]] || fail "Uso: format-mount <dispositivo> <usuario> <rotulo> --confirm-format" 2
    dev="$2"
    owner="$3"
    label="$4"
    confirm="$5"
    [[ "$confirm" == "--confirm-format" ]] || fail "Confirmação obrigatória ausente." 2

    validate_block_device "$dev"
    validate_user "$owner"
    ensure_not_mounted_or_parent_of_mounted "$dev"
    ensure_not_os_disk "$dev"

    if [[ -z "$label" ]]; then
      label="domushub"
    fi
    if [[ ! "$label" =~ ^[a-zA-Z0-9_-]{1,16}$ ]]; then
      fail "Rótulo inválido (use apenas letras, números, - ou _ até 16 caracteres)." 2
    fi

    mountpoint=$(safe_mountpoint_for_dev "$dev")
    if findmnt -rn "$mountpoint" >/dev/null 2>&1; then
      fail "O ponto de montagem $mountpoint já está em uso." 4
    fi

    if ! mkfs_err=$(mkfs.ext4 -F -m 1 -L "$label" "$dev" 2>&1); then
      fail "Falha ao formatar $dev em ext4: ${mkfs_err:-erro desconhecido}" 6
    fi

    if command -v udevadm >/dev/null 2>&1; then
      udevadm settle --timeout=5 >/dev/null 2>&1 || true
    fi

    mkdir -p "$mountpoint"
    if ! mount_err=$(mount "$dev" "$mountpoint" 2>&1); then
      fail "Disco formatado, mas falhou ao montar em $mountpoint: ${mount_err:-erro desconhecido}" 6
    fi

    chown "${owner}:${owner}" "$mountpoint"
    rec_dir=$(prepare_recordings_dir "$mountpoint" "$owner" "ext4")
    update_fstab_entry "$dev" "$mountpoint" "ext4" "$owner" || true

    printf '{"ok":true,"devicePath":"%s","mountpoint":"%s","recordingsDir":"%s","fstype":"ext4","label":"%s","persistent":true}\n' \
      "$dev" "$mountpoint" "$rec_dir" "$label"
    ;;

  grant-access)
    [[ $# -eq 3 ]] || fail "Uso: grant-access <ponto-de-montagem> <usuario>" 2
    mountpoint="$2"
    owner="$3"
    validate_user "$owner"

    if [[ ! "$mountpoint" =~ ^/[a-zA-Z0-9._/-]+$ ]]; then
      fail "Ponto de montagem inválido." 2
    fi
    mountpoint="${mountpoint%/}"
    if [[ -z "$mountpoint" ]] || is_system_mountpoint "$mountpoint"; then
      fail "Não é permitido alterar permissões neste diretório do sistema." 4
    fi
    if ! findmnt -rn "$mountpoint" >/dev/null 2>&1; then
      fail "O diretório informado não é um ponto de montagem ativo." 3
    fi

    fstype=$(findmnt -nr -o FSTYPE "$mountpoint" 2>/dev/null || true)
    rec_dir=$(prepare_recordings_dir "$mountpoint" "$owner" "$fstype")
    printf '{"ok":true,"mountpoint":"%s","recordingsDir":"%s"}\n' "$mountpoint" "$rec_dir"
    ;;

  *)
    fail "Ação inválida." 2
    ;;
esac
