#!/usr/bin/env bash
# Deploy an independent Lessons unit through temporary private access.
set -euo pipefail
umask 077
[[ ${GITHUB_ACTIONS:-} == true && ${GITHUB_REF:-} == refs/heads/main && ${AWS_REGION:-} == us-east-2 ]]
[[ ${GITHUB_REPOSITORY:-} == ChurchApps/LessonsApi && $(git rev-parse HEAD) == "$GITHUB_SHA" ]]
[[ $(aws sts get-caller-identity --query Account --output text) == 428019619026 ]]
mode=$1
if [[ $mode == status ]];then exec bash deploy/sqlite/status.sh;fi
[[ $mode == rehearse || $mode == activate || $mode == update ]]
dir=$(mktemp -d)
bucket=api-prod-directory-428019619026-us-east-2
key=/prod/lessonsApi/sqliteSigningKey
functions=(api videoPingback zipBundles mauticSync migrate)
paused=()
switching=false
guarded=false
cleanup(){
  local status=$?
  trap - EXIT INT TERM
  if [[ $switching == false && $guarded == true ]];then
    # A failed copy leaves MySQL authoritative. Remove the temporary guard
    # only if all five functions still point to MySQL.
    LESSONS_CUTOVER=abort node deploy/deploy.mjs deploy --stage Prod || switching=true
  fi
  if [[ $switching == false ]];then
    for f in "${paused[@]}";do
      aws lambda delete-function-concurrency --function-name "lessons-api-Prod-$f" || status=1
    done
  else
    echo "Inspect the stack, public read-only flag and all Lessons functions before resuming background writers." >&2
  fi
  if [[ -s $dir/stack ]];then
    arn=$(cat "$dir/stack")
    if [[ $arn == "arn:aws:cloudformation:us-east-2:428019619026:stack/lessons-maintenance-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT/"* ]];then
      aws cloudformation delete-stack --stack-name "$arn" && aws cloudformation wait stack-delete-complete --stack-name "$arn" || status=1
    else status=1; fi
  fi
  rm -r -- "$dir"
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'echo "Transfer setup stopped at line $LINENO" >&2' ERR

store=api-prod-directory
base=deploy/sqlite
resource(){
  aws cloudformation describe-stack-resource --stack-name "$store" --logical-resource-id "$1" --query StackResourceDetail.PhysicalResourceId --output text
}
instance=$(resource Worker)
subnet=$(resource Subnet)
group=$(resource WorkerGroup)
volume=$(resource Data)
vpc=$(aws ec2 describe-instances --instance-ids "$instance" --query 'Reservations[0].Instances[0]' |
  jq -er --arg group "$group" --arg subnet "$subnet" --arg volume "$volume" '
   select(.SubnetId==$subnet and .PublicIpAddress==null and .State.Name=="running" and [.SecurityGroups[].GroupId]==[$group] and
     any(.BlockDeviceMappings[]; .Ebs.VolumeId==$volume and .Ebs.DeleteOnTermination==false))|.VpcId')
# Use only the boot console for the server key. Never log the console contents.
hostkey(){
  : >"$dir/known_hosts"
  : >"$dir/pins"
  for option in --latest ""; do
    aws ec2 get-console-output --instance-id "$instance" ${option:+"$option"} --query Output --output text >"$dir/boot"
    if ! grep -q 'ssh-ed25519 ' "$dir/boot";then
      if base64 -d <"$dir/boot" >"$dir/raw" 2>/dev/null;then mv "$dir/raw" "$dir/boot";fi
    fi
    sed -nE 's/.*(ssh-ed25519 [a-zA-Z0-9+\/=]{68,80}).*/\1/p' "$dir/boot" | sort -u >"$dir/ed"
    if [[ $(wc -l <"$dir/ed") == 1 ]] && ssh-keygen -l -f "$dir/ed" >/dev/null;then
      echo "$instance $(cat "$dir/ed")" >"$dir/known_hosts"
      echo "Verified the private worker has a boot-pinned host key"
      return
    fi
    # While cloud-init waits for the final seed, ssh-keygen has reported
    # the host key fingerprints but cloud-init has not printed full keys.
    grep -Eo 'SHA256:[A-Za-z0-9+/]{43}' "$dir/boot" >>"$dir/pins" || true
  done
  test -s "$dir/pins"
}

hostkey
cat >"$dir/check-pin" <<'PIN'
#!/usr/bin/env bash
set -eu
[[ $1 == HOSTNAME && $2 =~ ^i-[0-9a-f]+$ && $3 == ssh-ed25519 ]] || exit 0
[[ $4 =~ ^SHA256:[A-Za-z0-9+/]{43}$ ]] || exit 1
grep -Fxq -- "$4" "$(dirname "$0")/pins" || exit 1
printf '%s %s %s\n' "$2" "$3" "$5"
PIN
chmod 700 "$dir/check-pin"
pin=()
if [[ ! -s $dir/known_hosts ]]; then
  pin=(-o "KnownHostsCommand=$dir/check-pin %I %H %t %f %K" -o FingerprintHash=sha256)
fi
ssh-keygen -q -t ed25519 -N '' -f "$dir/key"
stack="lessons-maintenance-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT"
aws cloudformation create-stack --stack-name "$stack" --template-body "file://$base/access.yaml" \
  --parameters "ParameterKey=Network,ParameterValue=$vpc" "ParameterKey=Private,ParameterValue=$subnet" "ParameterKey=Registrations,ParameterValue=$group" \
  --timeout-in-minutes 10 --on-failure DELETE --query StackId --output text >"$dir/stack"


aws cloudformation wait stack-create-complete --stack-name "$stack"
endpoint=$(aws cloudformation describe-stacks --stack-name "$stack" --query 'Stacks[0].Outputs[0].OutputValue' --output text)
[[ $endpoint =~ ^eice-[a-f0-9]+$ ]]

address=$(aws ec2 describe-instances --instance-ids "$instance" --query 'Reservations[0].Instances[0].PrivateIpAddress' --output text)
[[ $address =~ ^10\.95\.0\.[0-9]+$ ]]
for f in "${functions[@]}";do
  fn="lessons-api-Prod-$f"
  config=$(aws lambda get-function-configuration --function-name "$fn" --output json \
    --query '{storage:Environment.Variables.LESSONS_STORAGE,guard:Environment.Variables.LESSONS_READ_ONLY,timeout:Timeout}')
  current=$(jq -er '.storage // "mysql"' <<<"$config")
  if [[ $mode == update ]];then [[ $current == relay ]];else [[ $current == mysql ]];fi
  # Never rely on a drain interval that's shorter than a deployed invocation.
  case "$f" in
    migrate) limit=900 ;;
    zipBundles) limit=300 ;;
    api) limit=30 ;;
    *) limit=60 ;;
  esac
  jq -e --argjson limit "$limit" '.guard==null and .timeout>0 and .timeout<=$limit' <<<"$config" >/dev/null
  reserved=$(aws lambda get-function-concurrency --function-name "$fn" --query ReservedConcurrentExecutions --output text)
  [[ -z $reserved || $reserved == None ]]
done
[[ $(aws s3api get-bucket-versioning --bucket "$bucket" --query Status --output text) == None ]]
# Provision the relay on rehearsal only. Reuse credentials on promotion and update.
if [[ $mode == rehearse ]];then
  mkdir "$dir/tls"
  bash "$base/certs.sh" "$dir/tls"
  aws ssm get-parameters --names "$key" --with-decryption --output json >"$dir/ssm"
  if jq -e '.Parameters|length==0' "$dir/ssm" >/dev/null;then
    openssl rand -hex 32 | tr -d '\n' >"$dir/auth"
    aws ssm put-parameter --name "$key" --type SecureString --value "file://$dir/auth" >/dev/null
  else
    jq -jer '.Parameters[0].Value' "$dir/ssm" >"$dir/auth"
  fi
  grep -Eq '^[a-f0-9]{64}$' "$dir/auth"
  jq -cn --rawfile cert "$dir/tls/client.pem" --rawfile key "$dir/tls/client.key" --rawfile ca "$dir/tls/server.pem" '{cert:$cert,key:$key,ca:$ca}' >"$dir/client"
  python3 - "$dir" "$vpc" "$subnet" "$group" "$(resource WorkerRole)" "$address" <<'PY'
from pathlib import Path
import json,sys
d=Path(sys.argv[1])
b=Path("deploy/sqlite")
p=dict(zip(["Network","Private","HostGroup","HostRole","Address"],sys.argv[2:]))
p.update(Credentials=(d/"client").read_text().strip(),Auth=(d/"auth").read_text())
(d/"parameters.json").write_text(json.dumps([dict(ParameterKey=k,ParameterValue=v) for k,v in p.items()]))
(d/"template.yml").write_text((b/"stack.yml").read_text().replace("          # RELAY","\n".join("          "+line for line in (b/"relay.cjs").read_text().splitlines())))
PY
  aws cloudformation deploy --stack-name lessons-private-sqlite --template-file "$dir/template.yml" \
    --parameter-overrides "file://$dir/parameters.json" --capabilities CAPABILITY_IAM --no-fail-on-empty-changeset
  rm "$dir/tls/client.key"
fi

if [[ $mode == activate ]];then
  # Only a successful rehearsal of this exact commit can be promoted.
  [[ $(aws ssm get-parameter --name /prod/lessonsApi/rehearsal --query Parameter.Value --output text) == "$GITHUB_SHA" ]]
  [[ $CONFIRM == 'keep Lessons reads online and switch to SQLite' ]]
  APP_ENV=prod LESSONS_STORAGE=relay node --input-type=module -e 'import {checkSchema} from "./dist/db/sqlite.js";await checkSchema()'
  # Drain long-running jobs while the API is still serving both reads and writes.
  # Leave the read-only Mautic handler and the web function unthrottled.
  pause_writer(){
    local name=$1
    aws lambda put-function-concurrency --function-name "lessons-api-Prod-$name" --reserved-concurrent-executions 0 >/dev/null
    paused+=("$name")
  }
  pause_writer migrate
  sleep 600
  pause_writer zipBundles
  sleep 240
  pause_writer videoPingback
  sleep 70
  LESSONS_CUTOVER=freeze node deploy/deploy.mjs deploy --stage Prod
  guarded=true
  # An earlier invocation of the web function can run for up to 30 seconds.
  sleep 35
  probe_api(){
    local method=$1 path=$2 check=$3
    aws lambda invoke --function-name lessons-api-Prod-api --cli-binary-format raw-in-base64-out \
      --payload "$(jq -cn --arg m "$method" --arg p "$path" '{httpMethod:$m,path:$p,headers:{host:"localhost"},requestContext:{identity:{sourceIp:"127.0.0.1"}}}')" \
      "$dir/probe" >/dev/null || return 1
    jq -e "$check" "$dir/probe" >/dev/null
  }
  check_reads(){
    probe_api GET /health '.statusCode==200 and (.body|fromjson|.status=="healthy")' || return 1
    probe_api GET /programs/public '.statusCode==200 and (.body|fromjson|type=="array")' || return 1
    probe_api POST /_cutover_probe '.statusCode==503 and (.body|fromjson|.error|contains("read-only"))'
  }
  check_reads
fi
if [[ $mode != update ]];then
  bash "$base/export.sh" "$dir"
fi
mkdir "$dir/bundle"
cp -r "$base"/{gateway.mjs,gateway-host.mjs,worker.mjs,backups.mjs,schema.mjs,migrations,install.sh,lessons*.service} "$dir/bundle/"
if [[ $mode == rehearse ]];then cp -r "$dir/tls" "$dir/bundle/";fi
if [[ $mode != update ]];then cp "$dir/seed.sqlite" "$dir/bundle/";fi
aws ec2-instance-connect send-ssh-public-key --instance-id "$instance" --instance-os-user ec2-user \
 --ssh-public-key "file://$dir/key.pub" --query Success --output json |jq -e '.==true' >/dev/null
tar -C "$dir/bundle" -czf - . | ssh -F /dev/null "${pin[@]}" -T -i "$dir/key" -o IdentitiesOnly=yes \
 -o BatchMode=yes -o StrictHostKeyChecking=yes -o "UserKnownHostsFile=$dir/known_hosts" \
 -o GlobalKnownHostsFile=/dev/null -o HostKeyAlgorithms=ssh-ed25519 \
 -o "ProxyCommand=aws ec2-instance-connect open-tunnel --instance-id $instance --instance-connect-endpoint-id $endpoint --max-tunnel-duration 750" \
 -o ConnectTimeout=30 "ec2-user@$instance" \
 "sudo -n bash -euc 'umask 077; temp=\$(mktemp -d /tmp/lessons.XXXXXXXXXX); test -n \"\$temp\"; cd \"\$temp\"; trap \"rm -r -- \$temp\" EXIT; tar -xzf - --no-same-owner; bash install.sh $mode $address'"
if [[ $mode != update ]];then
  prefix=production
  if [[ $mode == rehearse ]];then prefix=bootstrap/lessons/test;fi
  for slot in '' 'weekly/'; do
    dst="$dir/${slot%/}copy.sqlite"
    aws s3api get-object --bucket "$bucket" --key "$prefix/${slot}lessons.sqlite" --checksum-mode ENABLED "$dst" |
      jq -e '.ServerSideEncryption=="AES256" and .ChecksumSHA256!=null' >/dev/null
  done
  APP_ENV=prod LESSONS_STORAGE=relay node "$base/probe.mjs" "$dir/seed.sqlite" "$dir/copy.sqlite" "$dir/weeklycopy.sqlite"
fi
case "$mode" in
  rehearse)
    aws ssm put-parameter --type String --name /prod/lessonsApi/rehearsal --value "$GITHUB_SHA" --overwrite >/dev/null ;;
  activate)
    switching=true
    LESSONS_CUTOVER=relay node deploy/deploy.mjs deploy --stage Prod
    if ! check_reads; then
      # No writes have been enabled yet. Fail closed if the deployment is mixed.
      LESSONS_CUTOVER=fallback node deploy/deploy.mjs deploy --stage Prod
      check_reads
      switching=false
      echo "SQLite probe failed. Returning to MySQL." >&2
      exit 1
    fi
    LESSONS_CUTOVER=open node deploy/deploy.mjs deploy --stage Prod
    node deploy/deploy.mjs check-env --stage Prod
    guarded=false
    switching=false ;;
  update)
    APP_ENV=prod LESSONS_STORAGE=relay node --input-type=module -e 'import {checkSchema} from "./dist/db/sqlite.js";console.log("Verified Lessons schema",await checkSchema())' ;;
esac
