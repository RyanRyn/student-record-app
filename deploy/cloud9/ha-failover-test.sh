#!/bin/bash
# =============================================================================
# High-availability test: simulate a web-server failure and prove that
#   (1) the ALB keeps serving users from the healthy instance in the other AZ,
#   (2) the Auto Scaling group automatically launches a replacement, and
#   (3) the replacement passes health checks and receives traffic.
#
# A background probe requests /health once per second and records the HTTP
# status and the Availability Zone that answered (failover-probe.log).
#
# Usage (Cloud9):  bash ha-failover-test.sh <ALB-DNS-name>
# =============================================================================
set -euo pipefail
cd "$(dirname "$0")"
# shellcheck disable=SC1091
source ./config.env
ALB=${1:?Usage: bash ha-failover-test.sh <load-balancer-DNS-name>}

TG_ARN=$(aws elbv2 describe-target-groups --names "$TG_NAME" --query 'TargetGroups[0].TargetGroupArn' --output text)

show_targets() {
  local ids
  ids=$(aws elbv2 describe-target-health --target-group-arn "$TG_ARN" --query 'TargetHealthDescriptions[].Target.Id' --output text)
  aws elbv2 describe-target-health --target-group-arn "$TG_ARN" \
    --query 'TargetHealthDescriptions[].[Target.Id,TargetHealth.State,TargetHealth.Reason]' --output table
  [ -n "$ids" ] && aws ec2 describe-instances --instance-ids $ids \
    --query 'Reservations[].Instances[].[InstanceId,Placement.AvailabilityZone,PrivateIpAddress,State.Name]' --output table
}

echo "== Targets BEFORE the test"; show_targets

VICTIM=$(aws autoscaling describe-auto-scaling-groups --auto-scaling-group-names "$ASG_NAME" \
  --query 'AutoScalingGroups[0].Instances[?LifecycleState==`InService`]|[0].InstanceId' --output text)
VICTIM_AZ=$(aws ec2 describe-instances --instance-ids "$VICTIM" --query 'Reservations[0].Instances[0].Placement.AvailabilityZone' --output text)
read -rp "Terminate ${VICTIM} (${VICTIM_AZ}) to simulate a server failure? [y/N] " ok
[[ "$ok" =~ ^[Yy] ]] || { echo "Cancelled."; exit 0; }

LOG=failover-probe.log; : > "$LOG"
TMP=$(mktemp)
(
  while true; do
    code=$(curl -s -o "$TMP" -w '%{http_code}' --max-time 3 "http://${ALB}/health" || echo 000)
    az=$(grep -o '"availabilityZone":"[^"]*"' "$TMP" 2>/dev/null | cut -d'"' -f4)
    echo "$(date +%T) ${code} ${az:-n/a}" >> "$LOG"
    sleep 1
  done
) &
PROBE=$!
trap 'kill $PROBE 2>/dev/null || true; rm -f "$TMP"' EXIT

START=$(date +%s)
echo "$(date +%T) Terminating ${VICTIM}..."
aws ec2 terminate-instances --instance-ids "$VICTIM" --query 'TerminatingInstances[0].CurrentState.Name' --output text

# Wait until the ASG is back to its desired number of HEALTHY targets (max 10 min)
DESIRED=$(aws autoscaling describe-auto-scaling-groups --auto-scaling-group-names "$ASG_NAME" --query 'AutoScalingGroups[0].DesiredCapacity' --output text)
while true; do
  sleep 15
  HEALTHY=$(aws elbv2 describe-target-health --target-group-arn "$TG_ARN" --query 'length(TargetHealthDescriptions[?TargetHealth.State==`healthy`])' --output text)
  echo "$(date +%T)  healthy targets: ${HEALTHY}/${DESIRED}   last probes: $(tail -3 "$LOG" | awk '{print $2"("$3")"}' | xargs)"
  if [ "$HEALTHY" -ge "$DESIRED" ] && [ $(( $(date +%s) - START )) -gt 90 ]; then break; fi
  if [ $(( $(date +%s) - START )) -gt 600 ]; then echo "Timed out waiting for recovery"; break; fi
done
RECOVERY=$(( $(date +%s) - START ))

echo; echo "== Targets AFTER recovery"; show_targets
echo; echo "== Auto Scaling activity (replacement launch)"
aws autoscaling describe-scaling-activities --auto-scaling-group-name "$ASG_NAME" --max-items 4 \
  --query 'Activities[].[StartTime,StatusCode,Description]' --output table

TOTAL=$(wc -l < "$LOG"); OK=$(awk '$2==200' "$LOG" | wc -l); FAIL=$(( TOTAL - OK ))
echo; echo "== RESULT"
echo "Requests during the test : $TOTAL (one per second)"
echo "Successful (HTTP 200)    : $OK"
echo "Failed / timed out       : $FAIL"
echo "Answered per AZ          :"; awk '$2==200 {print "   " $3}' "$LOG" | sort | uniq -c
echo "Time to full recovery    : ${RECOVERY}s (replacement launched, healthy and serving)"
echo "Probe log                : $(pwd)/$LOG"
