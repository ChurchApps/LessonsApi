#!/usr/bin/env bash
# Exercise recovery offline. Never replace a live file or emit private row data.
set -euo pipefail
umask 077
dir=$(mktemp -d)
trap 'rm -r -- "$dir"' EXIT
for slot in '' weekly/;do
  dest="$dir/${slot%/}copy.sqlite"
  sum=$(aws s3api get-object --bucket api-prod-directory-428019619026-us-east-2 \
    --key "production/${slot}lessons.sqlite" --checksum-mode ENABLED "$dest" |
    jq -er 'select(.ServerSideEncryption=="AES256") | .ChecksumSHA256 // empty')
  [[ $(openssl dgst -sha256 -binary "$dest" | openssl base64 -A) == "$sum" ]]
  node deploy/sqlite/manage.mjs upgrade "$dest"
  node deploy/sqlite/manage.mjs verify "$dest"
  node --input-type=module - "$dest" <<'JS'
import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
const db = new DatabaseSync(process.argv[2]);
const count = () => db.prepare("SELECT COUNT(*) n FROM lessons").get().n;
const rows = count();
assert(rows > 0);
db.exec("BEGIN IMMEDIATE; DELETE FROM lessons WHERE id=(SELECT id FROM lessons LIMIT 1)");
assert.equal(count(), rows - 1);
db.exec("ROLLBACK");
assert.equal(count(), rows);
db.close();
JS
  echo "Verified ${slot:-latest} checksum, integrity, upgrade and rolled-back write"
done
