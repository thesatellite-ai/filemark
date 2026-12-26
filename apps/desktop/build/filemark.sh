#!/bin/sh
# The `filemark` command. Lives in Filemark.app/Contents/Resources/bin and may
# be reached through a symlink.
self=$0
while [ -L "$self" ]; do
  link=$(readlink "$self")
  case $link in
    /*) self=$link ;;
    *) self=$(dirname "$self")/$link ;;
  esac
done
contents=$(cd "$(dirname "$self")/../.." && pwd -P) || exit 1
ELECTRON_RUN_AS_NODE=1 exec "$contents/MacOS/Filemark" "$contents/Resources/cli.cjs" "$@"
