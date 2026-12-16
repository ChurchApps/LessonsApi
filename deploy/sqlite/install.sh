#!/usr/bin/env bash
# Executed by the maintenance connection in an ephemeral, private directory.
set -euo pipefail
umask 077
mode=$1
address=$2
[[ $mode == update || $mode == release ]]
[[ $address =~ ^10\.95\.0\.[0-9]+$ ]]
mountpoint -q /var/lib/directory
systemctl is-active --quiet prod-directory
grep -Fxq DIRECTORY_PREFIX=production /etc/prod-directory
data=/var/lib/directory/lessons
snapshots=/var/lib/directory/lessons-backups
file=$data/lessons.sqlite
prefix=production
grep -Fxq BACKUP_PREFIX=production /etc/lessons
test -s "$file"
test -s /opt/lessons/tls/server.key
bytes=$(stat -c%s "$file")
free=$(df -B1 --output=avail /var/lib/directory |tail -1)
((free > 4294967296 + 4*bytes))
# Existing steps are append-only, including when a deployment is retried.
for old in /opt/lessons/migrations/*.sql; do
  cmp -s "$old" "migrations/${old##*/}" || { echo "Published migration was modified or removed" >&2; exit 1; }
done
install -m 0755 /opt/directory/node ./node
/opt/directory/node --input-type=module - "${mode}" "$file" <<'JS'
import {DatabaseSync,backup} from "node:sqlite";
import {upgrade} from "./schema.mjs";
const src=new DatabaseSync(process.argv[3],{readOnly:true});
await backup(src,"check.sqlite");
src.close();
const copy=new DatabaseSync("check.sqlite");
const applied=upgrade(copy);
copy.close();
if(applied.length) (await import('node:fs')).writeFileSync("upgrade-needed","1",{flag:"wx"});
JS
if [[ $mode == release && ! -e upgrade-needed ]]; then
  echo "Lessons schema is already current. No restart needed."
  exit 0
fi
for user in lessons lessons-backup; do
  id "$user" >/dev/null 2>&1 || useradd --system --user-group --no-create-home --shell /sbin/nologin "$user"
done
install -d -m 0755 /opt/lessons /var/lib/lessons /var/lib/lessons-backups
install -d -o lessons -g lessons -m 0750 "$data"
install -d -o lessons-backup -g lessons-backup -m 0700 "$snapshots"
if systemctl is-active --quiet lessons.service;then systemctl stop lessons.service;fi
if systemctl is-active --quiet lessons-backups.service;then systemctl stop lessons-backups.service;fi
rm -f "$snapshots/checkpoint.json"
install -m 0755 node /opt/lessons/
install -m 0644 schema.mjs worker.mjs backups.mjs gateway*.mjs /opt/lessons/
install -d -m 0755 /opt/lessons/migrations
install -m 0644 migrations/*.sql /opt/lessons/migrations/
install -m 0644 lessons*.service /etc/systemd/system/
printf 'BUCKET=api-prod-directory-428019619026-us-east-2\nLESSONS_BIND=%s\nBACKUP_PREFIX=%s\n' "$address" "$prefix" >/etc/lessons
systemctl daemon-reload
systemctl enable --now lessons.service
for _ in {1..120};do
  if [[ -s "$snapshots/checkpoint.json" ]];then
    systemctl is-active --quiet lessons.service
    systemctl is-active --quiet lessons-backups.service
    systemctl is-active --quiet prod-directory
    exit 0
  fi
  sleep 2
done
echo "Worker checkpoint overdue" >&2
exit 1
