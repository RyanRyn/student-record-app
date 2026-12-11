#!/bin/bash
# =============================================================================
# Script-2 (extended): controlled load test at THREE workload levels against
# the Application Load Balancer, saving every result and a summary table.
#
#   Level 1 - normal   :   50 req/s,  10 concurrent users,  2 min
#   Level 2 - busy     :  300 req/s, 100 concurrent users,  5 min
#   Level 3 - peak     : 1000 req/s, 500 concurrent users, 10 min  (course Script-2)
#
# While it runs, watch (and screenshot):
#   EC2 > Auto Scaling groups > studentapp-asg > Activity / Monitoring
#   EC2 > Target groups > studentapp-tg > Targets (new instances become healthy)
#   CloudWatch > Dashboards > StudentApp-Operations (create-cloudwatch-dashboard.sh)
#
# Usage (Cloud9):  bash script2-loadtest.sh <ALB-DNS-name> [path]
#   e.g.          bash script2-loadtest.sh studentapp-alb-123.us-east-1.elb.amazonaws.com /
# Shorter run:    L1_SECONDS=60 L2_SECONDS=120 L3_SECONDS=300 bash script2-loadtest.sh <ALB>
# =============================================================================
set -euo pipefail
ALB=${1:?Usage: bash script2-loadtest.sh <load-balancer-DNS-name> [path]}
URL_PATH=${2:-/}
URL="http://${ALB}${URL_PATH}"
L1_SECONDS=${L1_SECONDS:-120}
L2_SECONDS=${L2_SECONDS:-300}
L3_SECONDS=${L3_SECONDS:-600}
PAUSE=${PAUSE:-60}

command -v loadtest >/dev/null || npm install -g loadtest
OUT="loadtest-$(date +%Y%m%d-%H%M%S)"
mkdir -p "$OUT"
echo "Target: $URL   Results folder: $OUT"
curl -s "http://${ALB}/health"; echo

run_level() {
  local name=$1 seconds=$2 conc=$3 rps=$4
  echo; echo "=== ${name}: ${rps} req/s, ${conc} concurrent, ${seconds}s  (started $(date +%T))"
  loadtest -t "$seconds" -c "$conc" --rps "$rps" -k "$URL" 2>&1 | grep -v -E 'DeprecationWarning|trace-deprecation' | tee "$OUT/${name}.txt"
  echo "    finished $(date +%T)"
}

run_level "level1-normal" "$L1_SECONDS" 10 50
sleep "$PAUSE"
run_level "level2-busy" "$L2_SECONDS" 100 300
sleep "$PAUSE"
run_level "level3-peak" "$L3_SECONDS" 500 1000

# ---- Summary table (paste into the report) ----
val() { grep -m1 "$2" "$1" | sed -E 's/.*:[[:space:]]+//' ; }
pct() { grep -m1 -E "^[[:space:]]+$2%" "$1" | awk '{print $2" "$3}'; }
{
  echo "| Level | Target rps / users | Completed | Errors | Effective rps | Mean latency | p50 | p90 | p99 | Max |"
  echo "|---|---|---|---|---|---|---|---|---|---|"
  for f in level1-normal level2-busy level3-peak; do
    file="$OUT/$f.txt"
    case $f in level1*) t="50 / 10";; level2*) t="300 / 100";; *) t="1000 / 500";; esac
    echo "| $f | $t | $(val "$file" 'Completed requests') | $(val "$file" 'Total errors') | $(val "$file" 'Effective rps') | $(val "$file" 'Mean latency') | $(pct "$file" 50) | $(pct "$file" 90) | $(pct "$file" 99) | $(pct "$file" 100) |"
  done
} | tee "$OUT/summary.md"

echo; echo "Scaling activity during the test:"
aws autoscaling describe-scaling-activities --auto-scaling-group-name "${ASG_NAME:-studentapp-asg}" \
  --max-items 10 --query 'Activities[].[StartTime,StatusCode,Description]' --output table 2>/dev/null | tee "$OUT/scaling-activities.txt" || true
