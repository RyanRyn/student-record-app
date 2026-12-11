#!/bin/bash
# =============================================================================
# Creates the CloudWatch dashboard "StudentApp-Operations" used as evidence for
# load balancing, auto scaling and performance testing:
#   ALB requests & response time (p50/p90/p99), 5xx errors, healthy hosts,
#   ASG in-service vs desired instances, web-tier CPU, RDS CPU & connections.
# (Enable "group metrics collection" on the Auto Scaling group first.)
#
# Usage (Cloud9):  bash create-cloudwatch-dashboard.sh
# =============================================================================
set -euo pipefail
cd "$(dirname "$0")"
# shellcheck disable=SC1091
source ./config.env
R=$AWS_DEFAULT_REGION

ALB_ARN=$(aws elbv2 describe-load-balancers --names "$ALB_NAME" --query 'LoadBalancers[0].LoadBalancerArn' --output text)
TG_ARN=$(aws elbv2 describe-target-groups --names "$TG_NAME" --query 'TargetGroups[0].TargetGroupArn' --output text)
LB=${ALB_ARN#*:loadbalancer/}     # app/studentapp-alb/abc123
TG=${TG_ARN##*:}                   # targetgroup/studentapp-tg/def456
echo "ALB dimension: $LB"; echo "TG dimension : $TG"

cat > /tmp/dashboard.json <<EOF
{
  "widgets": [
    {"type":"metric","x":0,"y":0,"width":12,"height":6,"properties":{"title":"ALB requests per minute","region":"$R","stat":"Sum","period":60,
      "metrics":[["AWS/ApplicationELB","RequestCount","LoadBalancer","$LB"]]}},
    {"type":"metric","x":12,"y":0,"width":12,"height":6,"properties":{"title":"Target response time (seconds)","region":"$R","period":60,
      "metrics":[["AWS/ApplicationELB","TargetResponseTime","LoadBalancer","$LB",{"stat":"p50","label":"p50"}],
                 ["...",{"stat":"p90","label":"p90"}],["...",{"stat":"p99","label":"p99"}]]}},
    {"type":"metric","x":0,"y":6,"width":12,"height":6,"properties":{"title":"Auto Scaling group size","region":"$R","stat":"Average","period":60,
      "metrics":[["AWS/AutoScaling","GroupInServiceInstances","AutoScalingGroupName","$ASG_NAME",{"label":"In service"}],
                 [".","GroupDesiredCapacity",".",".",{"label":"Desired"}]]}},
    {"type":"metric","x":12,"y":6,"width":12,"height":6,"properties":{"title":"Web tier CPU utilisation (%) - scaling target 50%","region":"$R","stat":"Average","period":60,
      "metrics":[["AWS/EC2","CPUUtilization","AutoScalingGroupName","$ASG_NAME"]],
      "annotations":{"horizontal":[{"label":"Target 50%","value":50}]}}},
    {"type":"metric","x":0,"y":12,"width":8,"height":6,"properties":{"title":"Healthy / unhealthy targets","region":"$R","stat":"Minimum","period":60,
      "metrics":[["AWS/ApplicationELB","HealthyHostCount","TargetGroup","$TG","LoadBalancer","$LB"],
                 [".","UnHealthyHostCount",".",".",".","."]]}},
    {"type":"metric","x":8,"y":12,"width":8,"height":6,"properties":{"title":"HTTP errors","region":"$R","stat":"Sum","period":60,
      "metrics":[["AWS/ApplicationELB","HTTPCode_Target_5XX_Count","LoadBalancer","$LB"],
                 [".","HTTPCode_ELB_5XX_Count",".","."],[".","HTTPCode_Target_4XX_Count",".","."]]}},
    {"type":"metric","x":16,"y":12,"width":8,"height":6,"properties":{"title":"RDS CPU (%) and connections","region":"$R","stat":"Average","period":60,
      "metrics":[["AWS/RDS","CPUUtilization","DBInstanceIdentifier","$DB_INSTANCE_ID"],
                 [".","DatabaseConnections",".",".",{"yAxis":"right"}]]}}
  ]
}
EOF
aws cloudwatch put-dashboard --dashboard-name "$DASHBOARD_NAME" --dashboard-body file:///tmp/dashboard.json
echo "Open: https://${R}.console.aws.amazon.com/cloudwatch/home?region=${R}#dashboards/dashboard/${DASHBOARD_NAME}"
