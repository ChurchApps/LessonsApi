#!/usr/bin/env bash
# Executed by the maintenance connection in an ephemeral, private directory.
set -euo pipefail
umask 077
mode=$1
address=$2
[[ $mode == rehearse || $mode == activate || $mode == update ]]
[[ $address =~ ^10\.95\.0\.[0-9]+$ ]]
mountpoint -q /var/lib/directory
systemctl is-active --quiet prod-directory
grep -Fxq DIRECTORY_PREFIX=production /etc/prod-directory
data=/var/lib/directory/lessons
snapshots=/var/lib/directory/lessons-backups
file=$data/lessons.sqlite
prefix=production
if [[ $mode == rehearse ]]; then
  prefix=bootstrap/lessons/test
  test ! -e "$file" || grep -Fxq "BACKUP_PREFIX=$prefix" /etc/lessons
elif [[ $mode == activate ]]; then
  grep -Fxq BACKUP_PREFIX=bootstrap/lessons/test /etc/lessons
else
  grep -Fxq BACKUP_PREFIX=production /etc/lessons
  test -s "$file"
fi
if [[ $mode != update ]];then
  test -s seed.sqlite
  bytes=$(stat -c%s seed.sqlite)
else
  bytes=$(stat -c%s "$file")
fi
free=$(df -B1 --output=avail /var/lib/directory |tail -1)
((free > 4294967296 + 4*bytes))
for user in lessons lessons-backup; do
  id "$user" >/dev/null 2>&1 || useradd --system --user-group --no-create-home --shell /sbin/nologin "$user"
done
install -d -m 0755 /opt/lessons /var/lib/lessons /var/lib/lessons-backups
install -d -o lessons -g lessons -m 0750 "$data"
install -d -o lessons-backup -g lessons-backup -m 0700 "$snapshots"
install -m 0755 /opt/directory/node ./node
/opt/directory/node --input-type=module - "${mode}" "$file" <<'JS'
import {DatabaseSync,backup} from "node:sqlite";
import {upgrade,validate} from "./schema.mjs";
const [mode,path]=process.argv.slice(2);
if(mode==="update"){
  const src=new DatabaseSync(path,{readOnly:true});
  await backup(src,"check.sqlite");
  src.close();
  const copy=new DatabaseSync("check.sqlite");
  upgrade(copy); copy.close();
}else{
  const db=new DatabaseSync("seed.sqlite",{readOnly:true});
  validate(db); db.close();
}
JS
if systemctl is-active --quiet lessons.service;then systemctl stop lessons.service;fi
if systemctl is-active --quiet lessons-backups.service;then systemctl stop lessons-backups.service;fi
if [[ $mode != update ]];then
  # Only a rehearsal file can be replaced. Never re-seed a live worker.
  install -o lessons -g lessons -m 0640 seed.sqlite "$file.next"
  rm -f "$file-wal" "$file-shm" "$snapshots/lessons.weekly.time"
  mv "$file.next" "$file"
  if [[ $mode == rehearse ]];then
    install -d -o root -g lessons -m 0750 /opt/lessons/tls
    install -o root -g lessons -m 0640 tls/{client.pem,server.key,server.pem} /opt/lessons/tls/
  fi
fi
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
