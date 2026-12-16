#!/usr/bin/env bash
# Read-only post-cutover checks. Do not print configuration values or S3 URLs.
set -euo pipefail
failed=0
for suffix in api videoPingback zipBundles mauticSync migrate; do
  fn=lessons-api-Prod-$suffix
  aws lambda get-function --function-name "$fn" --output json |
    jq -e --arg name "$suffix" '
      .Configuration as $c | ($c.Environment.Variables // {}) as $env |
      {handler:$name, dedicated:($c.Role=="arn:aws:iam::428019619026:role/lessons-api-Prod-sqlite-runtime"), sqlite:($env.LESSONS_STORAGE=="relay"), guarded:($env.LESSONS_READ_ONLY!=null),
       ready:($c.State=="Active" and $c.LastUpdateStatus=="Successful"),
       mysql:(any($env[];test("^mysql:|\\.rds\\.amazonaws\\.com";"i")) or ($env|has("CONNECTION_STRING"))),
       reservation:.Concurrency.ReservedConcurrentExecutions} |
      ., (.sqlite and .ready and (.guarded|not) and (.mysql|not) and .reservation==null)' || failed=1
done
APP_ENV=prod LESSONS_STORAGE=relay node --input-type=module -e '
  import { checkSchema, sqliteDb } from "./dist/db/sqlite.js";
  const db=sqliteDb();
  console.log("Lessons schema",await checkSchema());
  const {n}=await db.selectFrom("lessons").select(eb=>eb.fn.countAll().as("n")).executeTakeFirstOrThrow();
  console.log("Lessons count",n);
  await db.destroy();
  if (!(n>0)) process.exitCode=1;
' || failed=1
for slot in '' weekly/;do
  aws s3api head-object --bucket api-prod-directory-428019619026-us-east-2 \
    --key "production/${slot}lessons.sqlite" --checksum-mode ENABLED |
    jq -e --arg slot "${slot:-latest}" '
      {slot:$slot, bytes:.ContentLength, modified:.LastModified,
       encrypted:(.ServerSideEncryption=="AES256"), checksum:(.ChecksumSHA256!=null)} |
      ., (.encrypted and .checksum and .bytes>0)' || failed=1
done
exit "$failed"
