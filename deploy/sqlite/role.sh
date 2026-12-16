#!/usr/bin/env bash
# Called only by the guarded maintenance workflow on main.
set -euo pipefail
umask 077
aws cloudformation deploy --stack-name lessons-api-Prod-runtime --template-file deploy/sqlite/runtime.yml \
  --capabilities CAPABILITY_NAMED_IAM --no-fail-on-empty-changeset
# Exercise the candidate role from the normal VPC using only the read-only
# schema check. It has no API route, event triggers or deployment permissions.
dir=$(mktemp -d)
fn="lessons-api-Prod-runtimeProbe-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT"
role=arn:aws:iam::428019619026:role/lessons-api-Prod-sqlite-runtime
vpc=$(jq -c '.Resources.ApiLambdaFunction.Properties.VpcConfig' deploy/template.json)
env=$(jq -c '.Resources.ApiLambdaFunction.Properties.Environment' deploy/template.json)
sleep 12
aws lambda create-function --function-name "$fn" --handler lambda.migrate --runtime nodejs24.x --timeout 60 \
 --memory-size 1024 --vpc-config "$vpc" --role "$role" --environment "$env" \
 --zip-file fileb://.deploy/lessons-api.zip >/dev/null
cleanup(){
  aws lambda delete-function --function-name "$fn"
  rm -r -- "$dir"
}
trap cleanup EXIT
aws lambda wait function-active-v2 --function-name "$fn"
aws lambda invoke --function-name "$fn" --cli-read-timeout 75 --cli-binary-format raw-in-base64-out --payload '{}' "$dir/probe" >/dev/null
jq -e '.ok == true and .version >= 2 and .pending == []' "$dir/probe" >/dev/null
echo "Dedicated role passed the Lessons schema check"
aws ssm put-parameter --type String --name /prod/lessonsApi/runtimeProbe --value "$GITHUB_SHA" --overwrite >/dev/null
