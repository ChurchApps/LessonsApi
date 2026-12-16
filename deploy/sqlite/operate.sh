#!/usr/bin/env bash
# Deploy an independent Lessons unit through temporary private access.
set -euo pipefail
umask 077
[[ ${GITHUB_ACTIONS:-} == true && ${AWS_REGION:-} == us-east-2 ]]
[[ ${GITHUB_REPOSITORY:-} == ChurchApps/LessonsApi && $(git rev-parse HEAD) == "$GITHUB_SHA" ]]
mode=$1
if [[ $mode == release ]]; then
  [[ ${GITHUB_WORKFLOW:-} == "Deploy Prod" ]]
  if [[ ${GITHUB_REF:-} != refs/heads/main ]]; then
    [[ ${GITHUB_EVENT_NAME:-} == release && ${GITHUB_REF:-} == refs/tags/* ]]
    git merge-base --is-ancestor HEAD refs/remotes/origin/main
  fi
else
  [[ ${GITHUB_REF:-} == refs/heads/main ]]
fi
[[ $(aws sts get-caller-identity --query Account --output text) == 428019619026 ]]
if [[ $mode == status ]];then exec bash deploy/sqlite/status.sh;fi
if [[ $mode == role ]];then exec bash deploy/sqlite/role.sh;fi
if [[ $mode == restore-test ]];then exec bash deploy/sqlite/restore-test.sh;fi
[[ $mode == update || $mode == release ]]
dir=$(mktemp -d)
bucket=api-prod-directory-428019619026-us-east-2
functions=(api videoPingback zipBundles mauticSync migrate)
cleanup(){
  local status=$?
  trap - EXIT INT TERM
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
trap 'echo "Worker maintenance stopped at line $LINENO" >&2' ERR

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
  if [[ $mode == release ]]; then
    [[ $(aws lambda get-function-configuration --function-name "$fn" --query Role --output text) == arn:aws:iam::428019619026:role/lessons-api-Prod-sqlite-runtime ]]
  fi
  config=$(aws lambda get-function-configuration --function-name "$fn" --output json \
    --query '{storage:Environment.Variables.LESSONS_STORAGE,guard:Environment.Variables.LESSONS_READ_ONLY,timeout:Timeout}')
  jq -e '.storage=="relay" and .guard==null' <<<"$config" >/dev/null
  reserved=$(aws lambda get-function-concurrency --function-name "$fn" --query ReservedConcurrentExecutions --output text)
  [[ -z $reserved || $reserved == None ]]
done
[[ $(aws s3api get-bucket-versioning --bucket "$bucket" --query Status --output text) == None ]]
mkdir "$dir/bundle"
cp -r "$base"/{gateway.mjs,gateway-host.mjs,worker.mjs,backups.mjs,schema.mjs,migrations,install.sh,lessons*.service} "$dir/bundle/"
aws ec2-instance-connect send-ssh-public-key --instance-id "$instance" --instance-os-user ec2-user \
 --ssh-public-key "file://$dir/key.pub" --query Success --output json |jq -e '.==true' >/dev/null
tar -C "$dir/bundle" -czf - . | ssh -F /dev/null "${pin[@]}" -T -i "$dir/key" -o IdentitiesOnly=yes \
 -o BatchMode=yes -o StrictHostKeyChecking=yes -o "UserKnownHostsFile=$dir/known_hosts" \
 -o GlobalKnownHostsFile=/dev/null -o HostKeyAlgorithms=ssh-ed25519 \
 -o "ProxyCommand=aws ec2-instance-connect open-tunnel --instance-id $instance --instance-connect-endpoint-id $endpoint --max-tunnel-duration 750" \
 -o ConnectTimeout=30 "ec2-user@$instance" \
 "sudo -n bash -euc 'umask 077; temp=\$(mktemp -d /tmp/lessons.XXXXXXXXXX); test -n \"\$temp\"; cd \"\$temp\"; trap \"rm -r -- \$temp\" EXIT; tar -xzf - --no-same-owner; bash install.sh $mode $address'"
bash deploy/sqlite/status.sh
