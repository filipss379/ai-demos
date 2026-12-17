#!/bin/sh
# One-shot (litellm-setup service), through LiteLLM's management API, as an admin would do it in the UI:
# - the default per-user limits: a budget record with RPM/TPM only (no USD), id per-user-default, which config.yaml
#   applies to every end user (max_end_user_budget_id)
# - the demo tenant's team (Teams → Create New Team): team id = the tenant id the app sends (DEMO_TENANT_ID), with the
#   tenant's USD budget for the period, its RPM/TPM and its models
# Runs on every `make up` but only creates what doesn't exist, so changes made in the admin UI are kept. The tenant's
# service-account key is created by the backend on the tenant's first call.
set -eu

auth="Authorization: Bearer $LITELLM_MASTER_KEY"
json="Content-Type: application/json"

budget=$(curl -s -H "$auth" -H "$json" -d '{"budgets":["per-user-default"]}' "$LITELLM_URL/budget/info")
if echo "$budget" | grep -q '"budget_id":"per-user-default"'; then
  echo "Budget per-user-default exists: nothing to do"
else
  curl -sf -H "$auth" -H "$json" "$LITELLM_URL/budget/new" \
    -d "{\"budget_id\": \"per-user-default\", \"rpm_limit\": $DEMO_USER_RPM, \"tpm_limit\": $DEMO_USER_TPM}" >/dev/null
  echo "Created budget per-user-default: $DEMO_USER_RPM RPM / $DEMO_USER_TPM TPM per user, no USD limit"
fi

status=$(curl -s -o /dev/null -w '%{http_code}' -H "$auth" "$LITELLM_URL/team/info?team_id=$DEMO_TENANT_ID")
if [ "$status" = "200" ]; then
  echo "Team $DEMO_TENANT_ID exists: nothing to do (change it in the admin UI)"
  exit 0
fi

models=$(echo "$DEMO_TEAM_MODELS" | sed 's/[^,][^,]*/"&"/g')
body=$(cat <<JSON
{
  "team_id": "$DEMO_TENANT_ID",
  "team_alias": "$DEMO_TEAM_ALIAS",
  "models": [$models],
  "max_budget": $DEMO_TEAM_BUDGET_USD,
  "budget_duration": "$DEMO_TEAM_BUDGET_DURATION",
  "rpm_limit": $DEMO_TEAM_RPM,
  "tpm_limit": $DEMO_TEAM_TPM,
  "metadata": {"created_by": "litellm-setup"}
}
JSON
)
curl -sf -H "$auth" -H "$json" -d "$body" "$LITELLM_URL/team/new" >/dev/null
echo "Created team $DEMO_TENANT_ID ($DEMO_TEAM_ALIAS): models [$DEMO_TEAM_MODELS], budget \$$DEMO_TEAM_BUDGET_USD / $DEMO_TEAM_BUDGET_DURATION, $DEMO_TEAM_RPM RPM / $DEMO_TEAM_TPM TPM"
