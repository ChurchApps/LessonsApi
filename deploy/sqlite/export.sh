#!/usr/bin/env bash
set -euo pipefail
umask 077
dir=$1
fn=lessons-export-${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}
bucket=api-prod-directory-428019619026-us-east-2
key=bootstrap/lessons/$(openssl rand -hex 24).sqlite
cleanup(){
  aws lambda delete-function --function-name "$fn" || echo "Check exporter cleanup" >&2
  aws s3api delete-object --bucket "$bucket" --key "$key" >/dev/null || echo "Check temporary export cleanup" >&2
}
# Package only the MySQL driver, its dependencies, and the transfer code.
mkdir -p "$dir/export/node_modules"
cp -r deploy/sqlite/{export.mjs,transfer.mjs,schema.mjs,gateway.mjs,migrations} "$dir/export/"
node --input-type=module - "$dir/export/node_modules" <<'JS'
import {readFileSync,cpSync} from "node:fs";
const seen=new Set();
function copy(pkg){
  if(seen.has(pkg))return;
  seen.add(pkg);
  const root=".deploy/runtime/node_modules/"+pkg;
  cpSync(root,process.argv[2]+"/"+pkg,{recursive:true});
  for(const p of Object.keys(JSON.parse(readFileSync(root+"/package.json")).dependencies||{}))copy(p);
}
copy("mysql2");
JS
(cd "$dir/export"; zip -qry "$dir/export.zip" .)
node --input-type=module - "$dir" "$bucket" "$key" <<'JS'
import {createPresignedPost} from "@aws-sdk/s3-presigned-post";
import {S3Client} from "@aws-sdk/client-s3";
import {writeFileSync} from "node:fs";
const [dir,Bucket,Key]=process.argv.slice(2);
const form=await createPresignedPost(new S3Client({region:"us-east-2"}),{
  Bucket,Key,Expires:1800,Fields:{"x-amz-server-side-encryption":"AES256"},
  Conditions:[["content-length-range",1,536870912]]
});
writeFileSync(dir+"/form",JSON.stringify(form));
JS
challenge=$(sha256sum "$dir/form"|cut -d' ' -f1)
vpc=$(jq -c '.Resources.ApiLambdaFunction.Properties.VpcConfig' deploy/template.json)
role=$(jq -r '.Resources.ApiLambdaFunction.Properties.Role' deploy/template.json)
aws lambda create-function --function-name "$fn" --handler export.handler --runtime nodejs24.x --timeout 900 \
 --memory-size 3072 --ephemeral-storage Size=2048 --vpc-config "$vpc" --role "$role" \
 --environment "Variables={CHALLENGE=$challenge}" --zip-file "fileb://$dir/export.zip" >/dev/null
trap cleanup EXIT
aws lambda wait function-active-v2 --function-name "$fn"
aws lambda invoke --function-name "$fn" --cli-read-timeout 930 --payload "fileb://$dir/form" "$dir/result" >/dev/null
jq '{tables,rows,bytes,version,error}' "$dir/result"
digest=$(jq -er 'select(.tables==26 and .rows>0 and .version==2).digest |select(test("^[0-9a-f]{64}$"))' "$dir/result")
aws s3api get-object --bucket "$bucket" --key "$key" "$dir/seed.sqlite" >/dev/null
echo "$digest  $dir/seed.sqlite" | sha256sum --check -
node deploy/sqlite/transfer.mjs verify "$dir/seed.sqlite"
