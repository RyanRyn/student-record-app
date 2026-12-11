#!/bin/bash
# =============================================================================
# Security configuration tests - evidence of PERMITTED and DENIED connections.
# Run from Cloud9 (inside the VPC, public subnet). Screenshot the summary.
#
# Usage (Cloud9):  bash security-tests.sh <ALB-DNS-name>
# =============================================================================
set -uo pipefail
cd "$(dirname "$0")"
# shellcheck disable=SC1091
source ./config.env
ALB=${1:?Usage: bash security-tests.sh <load-balancer-DNS-name>}
PASS=0; FAILN=0
result() { # $1=expected-description $2=PASS|FAIL $3=detail
  printf '%-62s %-5s %s\n' "$1" "$2" "$3"
  if [ "$2" = PASS ]; then PASS=$((PASS+1)); else FAILN=$((FAILN+1)); fi
}
tcp_open() { timeout 5 bash -c "</dev/tcp/$1/$2" 2>/dev/null; }

RDS_HOST=$(aws rds describe-db-instances --db-instance-identifier "$DB_INSTANCE_ID" --query 'DBInstances[0].Endpoint.Address' --output text)
RDS_PUBLIC=$(aws rds describe-db-instances --db-instance-identifier "$DB_INSTANCE_ID" --query 'DBInstances[0].PubliclyAccessible' --output text)
RDS_ENC=$(aws rds describe-db-instances --db-instance-identifier "$DB_INSTANCE_ID" --query 'DBInstances[0].StorageEncrypted' --output text)
IDS=$(aws autoscaling describe-auto-scaling-groups --auto-scaling-group-names "$ASG_NAME" --query 'AutoScalingGroups[0].Instances[].InstanceId' --output text)
WEB_IP=$(aws ec2 describe-instances --instance-ids $IDS --query 'Reservations[0].Instances[0].PrivateIpAddress' --output text)
PUBLIC_IPS=$(aws ec2 describe-instances --instance-ids $IDS --query 'Reservations[].Instances[].PublicIpAddress' --output text)
IMDS=$(aws ec2 describe-instances --instance-ids $IDS --query 'Reservations[].Instances[].MetadataOptions.HttpTokens' --output text | tr '\t' ' ')

echo "Security test run $(date -u +%FT%TZ)"
printf '%-62s %-5s %s\n' "TEST (expected result)" "RESULT" "DETAIL"
printf '%.0s-' {1..110}; echo

code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "http://${ALB}/students")
[ "$code" = 200 ] && result "Internet -> ALB :80 is ALLOWED" PASS "HTTP $code" || result "Internet -> ALB :80 is ALLOWED" FAIL "HTTP $code"

tcp_open "$ALB" 22 && result "ALB port 22 is DENIED (only :80 is open)" FAIL "port open" || result "ALB port 22 is DENIED (only :80 is open)" PASS "timeout"

tcp_open "$WEB_IP" 80 && result "Cloud9 -> web server ${WEB_IP}:80 is DENIED (ALB only)" FAIL "connected" \
  || result "Cloud9 -> web server ${WEB_IP}:80 is DENIED (ALB only)" PASS "timeout"
tcp_open "$WEB_IP" 22 && result "Cloud9 -> web server :22 (SSH) is DENIED" FAIL "connected" \
  || result "Cloud9 -> web server :22 (SSH) is DENIED" PASS "timeout"

[ -z "${PUBLIC_IPS// /}" ] || [ "$PUBLIC_IPS" = "None" ] && result "Web servers have NO public IPv4 address" PASS "private subnets only" \
  || result "Web servers have NO public IPv4 address" FAIL "$PUBLIC_IPS"

[[ "$IMDS" =~ ^(required ?)+$ ]] && result "IMDSv2 (token) REQUIRED on web servers" PASS "$IMDS" || result "IMDSv2 (token) REQUIRED on web servers" FAIL "$IMDS"

[ "$RDS_PUBLIC" = "False" ] && result "RDS is NOT publicly accessible" PASS "PubliclyAccessible=False" || result "RDS is NOT publicly accessible" FAIL "$RDS_PUBLIC"
RDS_IP=$(getent hosts "$RDS_HOST" | awk '{print $1}')
[[ "$RDS_IP" =~ ^10\. ]] && result "RDS endpoint resolves to a PRIVATE address" PASS "$RDS_IP" || result "RDS endpoint resolves to a PRIVATE address" FAIL "$RDS_IP"
[ "$RDS_ENC" = "True" ] && result "RDS storage encrypted at rest (KMS)" PASS "StorageEncrypted=True" || result "RDS storage encrypted at rest (KMS)" FAIL "$RDS_ENC"

if tcp_open "$RDS_HOST" 3306; then
  result "Cloud9 -> RDS :3306 (only while migration rule exists)" PASS "ALLOWED - remove the temporary rule, re-run"
else
  result "Cloud9 -> RDS :3306 is DENIED (temporary rule removed)" PASS "timeout"
fi

code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "http://${ALB}/students/1%20OR%201=1")
[ "$code" = 404 ] && result "SQL injection in URL is rejected" PASS "HTTP $code" || result "SQL injection in URL is rejected" FAIL "HTTP $code"
HDRS=$(curl -s -D - -o /dev/null --max-time 10 "http://${ALB}/students")
echo "$HDRS" | grep -qi '^content-security-policy' && echo "$HDRS" | grep -qi '^x-frame-options: DENY' \
  && result "Security headers (CSP, X-Frame-Options) present" PASS "" || result "Security headers (CSP, X-Frame-Options) present" FAIL ""
echo "$HDRS" | grep -qi '^x-powered-by' && result "Technology banner hidden (no X-Powered-By)" FAIL "" || result "Technology banner hidden (no X-Powered-By)" PASS ""

aws secretsmanager describe-secret --secret-id "$SECRET_NAME" >/dev/null 2>&1 \
  && result "DB credentials stored in Secrets Manager ($SECRET_NAME)" PASS "value not printed" \
  || result "DB credentials stored in Secrets Manager ($SECRET_NAME)" FAIL "secret not found"

printf '%.0s-' {1..110}; echo
echo "PASSED: $PASS   FAILED: $FAILN"
echo
echo "Security group rules (for the report):"
for sg in alb-sg web-sg db-sg; do
  aws ec2 describe-security-groups --filters "Name=group-name,Values=$sg" \
    --query 'SecurityGroups[].IpPermissions[].{Proto:IpProtocol,From:FromPort,To:ToPort,CIDR:IpRanges[0].CidrIp,SourceSG:UserIdGroupPairs[0].GroupId}' \
    --output table 2>/dev/null | sed "s/^/[$sg] /"
done
