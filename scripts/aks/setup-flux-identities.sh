#!/usr/bin/env bash
# One-time Azure and Azure DevOps setup for Flux on AKS (flux/flux2). Safe to rerun: everything that
# already exists is reused.
#
#   1. Activates the hub (and members) for Flux: OIDC issuer + workload identity, ACR attached.
#   2. Creates four SPNs, none with a secret; each signs in only with a federated credential:
#        sp-flux-deploy-hub      Azure DevOps service connection sc-aks-hub-platform (platform team);
#                                cluster admin on the hub only
#        sp-flux-runtime-hub     the hub's Flux controllers; AcrPull, reads the platform project
#        sp-flux-deploy-member   Azure DevOps service connection sc-aks-member-apps (application
#                                team); cluster admin on the members only
#        sp-flux-runtime-member  the members' Flux controllers; AcrPull, reads the apps project
#   3. Prints the two runtime client IDs to put in flux/flux2/{hub,member}/kustomization.yaml.
#
# Needs: az (logged in as someone who can create app registrations, assign roles on the clusters and
# ACR, and administer the Azure DevOps organization), the azure-devops extension, jq.
#
#   HUB=rg-ocm-hub/aks-ocm-hub MEMBERS="rg-m1/aks-ocm-member1 rg-m2/aks-ocm-member2" \
#   ACR_NAME=myacr ADO_ORG=contoso ADO_PLATFORM_PROJECT=platform ADO_APPS_PROJECT=apps \
#     ./scripts/aks/setup-flux-identities.sh

set -euo pipefail

: "${HUB:?resource-group/cluster of the hub AKS}"
: "${MEMBERS:?space-separated resource-group/cluster of the member AKS clusters}"
: "${ACR_NAME:?ACR the Flux images and charts come from}"
: "${ADO_ORG:?Azure DevOps organization name}"
: "${ADO_PLATFORM_PROJECT:?Azure DevOps project of the platform team}"
: "${ADO_APPS_PROJECT:?Azure DevOps project of the application team}"

SUBSCRIPTION_ID="${SUBSCRIPTION_ID:-$(az account show --query id -o tsv)}"
SUBSCRIPTION_NAME="$(az account show -s "$SUBSCRIPTION_ID" --query name -o tsv)"
TENANT_ID="$(az account show -s "$SUBSCRIPTION_ID" --query tenantId -o tsv)"
ADO_URL="https://dev.azure.com/$ADO_ORG"
ADO_RESOURCE=499b84ac-1321-427f-aa17-267ca6975798   # Azure DevOps' Entra application ID
FLUX_AZURE_SAS=(source-controller image-reflector-controller image-automation-controller)

log() { printf '\n\033[1;34m==> %s\033[0m\n' "$*"; }
warn() { printf '\033[1;33mWARNING: %s\033[0m\n' "$*" >&2; }

az extension add --name azure-devops --only-show-errors >/dev/null

# ── AKS ─────────────────────────────────────────────────────────────────────────────────────────

# activate_aks <rg>/<cluster>: enable what Flux on AKS needs, warn about what it can't change safely.
activate_aks() {
  local rg=${1%/*} name=${1#*/}
  log "Activating $name: OIDC issuer, workload identity, ACR $ACR_NAME"
  az aks update -g "$rg" -n "$name" --enable-oidc-issuer --enable-workload-identity \
    --attach-acr "$ACR_NAME" --only-show-errors -o none

  if [ "$(az aks show -g "$rg" -n "$name" --query 'aadProfile.enableAzureRbac' -o tsv)" != true ]; then
    warn "$name does not use Azure RBAC for Kubernetes authorization: the AKS RBAC Cluster Admin role" \
      "below has no effect there; bind the deploy SPN in Kubernetes RBAC instead."
  fi
  # Flux runs only on the system pool (flux/flux2/base). Tainting an existing pool evicts nothing
  # but stops new user pods landing there, so this only reports it.
  local untainted
  untainted=$(az aks nodepool list -g "$rg" --cluster-name "$name" --query \
    "[?mode=='System' && !(nodeTaints && contains(join(',', nodeTaints), 'CriticalAddonsOnly'))].name" -o tsv)
  [ -z "$untainted" ] || warn "$name: system pool(s) $untainted have no CriticalAddonsOnly=true:NoSchedule" \
    "taint, so user workloads can share them with Flux. To reserve them:" \
    "az aks nodepool update -g $rg --cluster-name $name -n <pool> --node-taints CriticalAddonsOnly=true:NoSchedule"
}

cluster_id() { az aks show -g "${1%/*}" -n "${1#*/}" --query id -o tsv; }
oidc_issuer() { az aks show -g "${1%/*}" -n "${1#*/}" --query oidcIssuerProfile.issuerUrl -o tsv; }

# ── Entra ID ────────────────────────────────────────────────────────────────────────────────────

# ensure_spn <display-name>: prints the appId, creating the app registration and its SPN if needed.
ensure_spn() {
  local app_id
  app_id=$(az ad app list --display-name "$1" --query '[0].appId' -o tsv)
  if [ -z "$app_id" ]; then
    app_id=$(az ad app create --display-name "$1" --sign-in-audience AzureADMyOrg --query appId -o tsv)
  fi
  az ad sp show --id "$app_id" -o none 2>/dev/null || az ad sp create --id "$app_id" -o none
  echo "$app_id"
}

sp_object_id() { az ad sp show --id "$1" --query id -o tsv; }

# federate <appId> <credential-name> <issuer> <subject>
federate() {
  if [ -n "$(az ad app federated-credential list --id "$1" --query "[?name=='$2'].name" -o tsv)" ]; then
    return
  fi
  az ad app federated-credential create --id "$1" -o none --parameters "$(jq -n \
    --arg n "$2" --arg i "$3" --arg s "$4" \
    '{name: $n, issuer: $i, subject: $s, audiences: ["api://AzureADTokenExchange"]}')"
}

# assign <appId> <role> <scope>
assign() {
  az role assignment create --assignee-object-id "$(sp_object_id "$1")" \
    --assignee-principal-type ServicePrincipal --role "$2" --scope "$3" --only-show-errors -o none
}

# ── Azure DevOps ────────────────────────────────────────────────────────────────────────────────

# service_connection <name> <project> <appId>: an Azure Resource Manager service connection using
# workload identity federation with that SPN, then the SPN's federated credential for it. Azure
# DevOps decides the issuer and subject, so they are read back from the connection.
service_connection() {
  local name=$1 project=$2 app_id=$3 project_id id endpoint
  project_id=$(az devops project show --org "$ADO_URL" --project "$project" --query id -o tsv)
  id=$(az devops service-endpoint list --org "$ADO_URL" --project "$project" \
    --query "[?name=='$name'].id" -o tsv)
  if [ -z "$id" ]; then
    local config
    config=$(mktemp)
    jq -n --arg name "$name" --arg tenant "$TENANT_ID" --arg app "$app_id" \
      --arg sub "$SUBSCRIPTION_ID" --arg subname "$SUBSCRIPTION_NAME" \
      --arg pid "$project_id" --arg project "$project" '{
        name: $name, type: "azurerm", url: "https://management.azure.com/", isShared: false,
        authorization: {scheme: "WorkloadIdentityFederation",
                        parameters: {tenantid: $tenant, serviceprincipalid: $app}},
        data: {subscriptionId: $sub, subscriptionName: $subname, environment: "AzureCloud",
               scopeLevel: "Subscription", creationMode: "Manual"},
        serviceEndpointProjectReferences: [{name: $name,
                                            projectReference: {id: $pid, name: $project}}]
      }' > "$config"
    id=$(az devops service-endpoint create --org "$ADO_URL" --project "$project" \
      --service-endpoint-configuration "$config" --query id -o tsv)
    rm -f "$config"
  fi
  endpoint=$(az devops service-endpoint show --org "$ADO_URL" --project "$project" --id "$id" -o json)
  federate "$app_id" "ado-$name" \
    "$(jq -r .authorization.parameters.workloadIdentityFederationIssuer <<<"$endpoint")" \
    "$(jq -r .authorization.parameters.workloadIdentityFederationSubject <<<"$endpoint")"
}

# ado_reader <appId> <project>: adds the SPN to the organization (Basic access) as a Reader of the
# project, so Flux can clone its repositories with an Entra token (GitRepository provider: azure).
ado_reader() {
  local project_id
  project_id=$(az devops project show --org "$ADO_URL" --project "$2" --query id -o tsv)
  az rest --method post --resource "$ADO_RESOURCE" \
    --url "https://vsaex.dev.azure.com/$ADO_ORG/_apis/serviceprincipalentitlements?api-version=7.1-preview.1" \
    --body "$(jq -n --arg oid "$(sp_object_id "$1")" --arg pid "$project_id" '{
      accessLevel: {accountLicenseType: "express"},
      servicePrincipal: {origin: "aad", originId: $oid, subjectKind: "servicePrincipal"},
      projectEntitlements: [{group: {groupType: "projectReader"}, projectRef: {id: $pid}}]
    }')" -o none
}

# runtime_identity <appId> <cluster>...: federated credentials for the Azure-facing Flux
# ServiceAccounts on each cluster (flux/flux2/base, change 3). 20 credentials per app at most, so
# 6 clusters per runtime SPN.
runtime_identity() {
  local app_id=$1 cluster sa issuer
  shift
  for cluster in "$@"; do
    issuer=$(oidc_issuer "$cluster")
    for sa in "${FLUX_AZURE_SAS[@]}"; do
      federate "$app_id" "${cluster#*/}-$sa" "$issuer" "system:serviceaccount:flux-system:$sa"
    done
  done
}

# ── Run ─────────────────────────────────────────────────────────────────────────────────────────

read -r -a member_list <<<"$MEMBERS"
acr_id=$(az acr show -n "$ACR_NAME" --query id -o tsv)

for cluster in "$HUB" "${member_list[@]}"; do activate_aks "$cluster"; done

log "Hub (platform team)"
deploy_hub=$(ensure_spn sp-flux-deploy-hub)
runtime_hub=$(ensure_spn sp-flux-runtime-hub)
for role in "Azure Kubernetes Service Cluster User Role" "Azure Kubernetes Service RBAC Cluster Admin"; do
  assign "$deploy_hub" "$role" "$(cluster_id "$HUB")"
done
service_connection sc-aks-hub-platform "$ADO_PLATFORM_PROJECT" "$deploy_hub"
runtime_identity "$runtime_hub" "$HUB"
assign "$runtime_hub" AcrPull "$acr_id"
ado_reader "$runtime_hub" "$ADO_PLATFORM_PROJECT"

log "Members (application team)"
deploy_member=$(ensure_spn sp-flux-deploy-member)
runtime_member=$(ensure_spn sp-flux-runtime-member)
for cluster in "${member_list[@]}"; do
  for role in "Azure Kubernetes Service Cluster User Role" "Azure Kubernetes Service RBAC Cluster Admin"; do
    assign "$deploy_member" "$role" "$(cluster_id "$cluster")"
  done
done
service_connection sc-aks-member-apps "$ADO_APPS_PROJECT" "$deploy_member"
runtime_identity "$runtime_member" "${member_list[@]}"
assign "$runtime_member" AcrPull "$acr_id"
ado_reader "$runtime_member" "$ADO_APPS_PROJECT"

log "Done. Put these client IDs in the azure.workload.identity/client-id patches:"
echo "  flux/flux2/hub/kustomization.yaml     sp-flux-runtime-hub     $runtime_hub"
echo "  flux/flux2/member/kustomization.yaml  sp-flux-runtime-member  $runtime_member"
