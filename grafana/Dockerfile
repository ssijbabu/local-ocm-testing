# Grafana with the CaaS Monitoring Dashboard app plugin (caas-monitoring-dashboard-app/) baked in.
# Built by scripts/build-grafana-image.sh; build context is this directory.
#
# The plugin lives outside /var/lib/grafana/plugins: the grafana chart mounts an emptyDir over
# /var/lib/grafana (which would hide it) and runs with a read-only root filesystem. Its path is
# registered in conf/defaults.ini ([plugin.<id>] path = ...), which the chart does not replace, so the
# chart's own grafana.ini and GF_PATHS_PLUGINS (where `plugins:` such as the OpenSearch datasource
# are installed) are left alone.

ARG GRAFANA_IMAGE=grafana/grafana:13.2.3-distroless
ARG PLUGIN_ID=caas-caasmonitoringdashboard-app
ARG PLUGIN_DIR=/usr/share/grafana/plugins-baked/caas-caasmonitoringdashboard-app

FROM node:24-alpine AS build
WORKDIR /src
COPY caas-monitoring-dashboard-app/package.json caas-monitoring-dashboard-app/package-lock.json caas-monitoring-dashboard-app/.npmrc ./
RUN npm ci
COPY caas-monitoring-dashboard-app/ ./
RUN npm run build

# The distroless image has no shell, so defaults.ini is edited in a separate stage.
FROM ${GRAFANA_IMAGE} AS grafana
FROM busybox:1.37 AS conf
ARG PLUGIN_ID
ARG PLUGIN_DIR
COPY --from=grafana /usr/share/grafana/conf/defaults.ini /defaults.ini
RUN printf '\n[plugin.%s]\npath = %s\n' "$PLUGIN_ID" "$PLUGIN_DIR" >> /defaults.ini

FROM ${GRAFANA_IMAGE}
ARG PLUGIN_ID
ARG PLUGIN_DIR
COPY --from=build /src/dist ${PLUGIN_DIR}
COPY --from=conf /defaults.ini /usr/share/grafana/conf/defaults.ini
# Enables the app. The chart mounts only single files under /etc/grafana/provisioning (datasources,
# dashboard providers), so this directory stays visible.
COPY provisioning/plugins/ /etc/grafana/provisioning/plugins/
# The plugin is unsigned.
ENV GF_PLUGINS_ALLOW_LOADING_UNSIGNED_PLUGINS=${PLUGIN_ID}
