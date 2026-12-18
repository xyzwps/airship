#!/bin/sh
# First-launch seed for Fluyt Shop on Linux. The system package carries the built Shop
# directory under /usr/share/fluyt; copy it into this user's ~/.fluyt tree when no Shop
# is installed yet. An existing Shop is kept (it updates itself from the tap).
set -eu

home="${FLUYT_HOME:-$HOME/.fluyt}"
shop_dir="${home}/apps/fluyt-shop"
seed_dir="${FLUYT_SHOP_SEED:-/usr/share/fluyt/fluyt-shop}"
runtime_bin="${FLUYT_RUNTIME:-/usr/bin/fluyt-runtime}"

staged=""
cleanup() {
  if [ -n "${staged}" ] && [ -e "${staged}" ]; then
    rm -rf -- "${staged}"
  fi
}
trap cleanup EXIT

if [ ! -f "${shop_dir}/fluyt.json" ]; then
  mkdir -p "${home}/apps"
  staged="${home}/apps/.fluyt-shop.tmp-$$"
  rm -rf -- "${staged}"
  cp -a -- "${seed_dir}" "${staged}"
  if [ -e "${shop_dir}" ]; then
    rm -rf -- "${shop_dir}"
  fi
  mv -- "${staged}" "${shop_dir}"
  staged=""
  trap - EXIT
fi

exec "${runtime_bin}" "${shop_dir}" "$@"
