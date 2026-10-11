# OpenSearch Dashboards with four plugins installed: CaaS Monitoring (caas-monitoring-dashboard/),
# Fleet Console (fleet-console/), Fleet Atlas (fleet-atlas/) and Fleet Map (fleet-map/).
# Built by scripts/build-opensearch-dashboards-image.sh; build context is this directory.
#
# An OSD plugin is built inside an OpenSearch-Dashboards source tree of exactly the version it runs
# on, so the first stage clones and bootstraps OSD $OSD_VERSION (slow the first time, then cached).

ARG OSD_VERSION=3.8.0

FROM node:22-bookworm AS osd-src
ARG OSD_VERSION
# Test/browser tooling the bootstrap would otherwise download.
ENV CYPRESS_INSTALL_BINARY=0 \
    CHROMEDRIVER_SKIP_DOWNLOAD=true \
    GECKODRIVER_SKIP_DOWNLOAD=true \
    PUPPETEER_SKIP_DOWNLOAD=true \
    NODE_OPTIONS=--max-old-space-size=4096
# The OSD scripts refuse to run as root.
RUN mkdir /osd && chown node:node /osd
USER node
WORKDIR /osd
RUN git clone --depth 1 --branch "$OSD_VERSION" https://github.com/opensearch-project/OpenSearch-Dashboards.git .
RUN yarn osd bootstrap --single-version=loose --network-timeout 1000000 \
 && yarn cache clean

FROM osd-src AS build
ARG OSD_VERSION
COPY --chown=node:node caas-monitoring-dashboard/ /osd/plugins/caas-monitoring-dashboard/
WORKDIR /osd/plugins/caas-monitoring-dashboard
RUN yarn build --opensearch-dashboards-version "$OSD_VERSION" \
 && mv build/*.zip /tmp/plugin.zip

FROM osd-src AS build-fleet
ARG OSD_VERSION
COPY --chown=node:node fleet-console/ /osd/plugins/fleet-console/
WORKDIR /osd/plugins/fleet-console
RUN yarn build --opensearch-dashboards-version "$OSD_VERSION" \
 && mv build/*.zip /tmp/fleet-console.zip

FROM osd-src AS build-atlas
ARG OSD_VERSION
COPY --chown=node:node fleet-atlas/ /osd/plugins/fleet-atlas/
WORKDIR /osd/plugins/fleet-atlas
RUN yarn build --opensearch-dashboards-version "$OSD_VERSION" \
 && mv build/*.zip /tmp/fleet-atlas.zip

# Fleet Map's React Flow (@xyflow/react) and dagre come from the OSD tree, which already has them;
# elkjs (the Network map's layout) is fetched here, pinned, outside the OSD workspace, and copied in.
FROM osd-src AS build-map
ARG OSD_VERSION
ARG ELKJS_VERSION=0.9.3
RUN mkdir -p /tmp/deps && cd /tmp/deps && npm init -y >/dev/null && npm install --no-audit --no-fund "elkjs@${ELKJS_VERSION}"
COPY --chown=node:node fleet-map/ /osd/plugins/fleet-map/
WORKDIR /osd/plugins/fleet-map
RUN mkdir -p node_modules && cp -r /tmp/deps/node_modules/elkjs node_modules/ \
 && yarn build --opensearch-dashboards-version "$OSD_VERSION" \
 && mv build/*.zip /tmp/fleet-map.zip

FROM opensearchproject/opensearch-dashboards:${OSD_VERSION}
COPY --from=build --chown=1000:1000 /tmp/plugin.zip /tmp/plugin.zip
COPY --from=build-fleet --chown=1000:1000 /tmp/fleet-console.zip /tmp/fleet-console.zip
COPY --from=build-atlas --chown=1000:1000 /tmp/fleet-atlas.zip /tmp/fleet-atlas.zip
COPY --from=build-map --chown=1000:1000 /tmp/fleet-map.zip /tmp/fleet-map.zip
RUN /usr/share/opensearch-dashboards/bin/opensearch-dashboards-plugin install file:///tmp/plugin.zip \
 && /usr/share/opensearch-dashboards/bin/opensearch-dashboards-plugin install file:///tmp/fleet-console.zip \
 && /usr/share/opensearch-dashboards/bin/opensearch-dashboards-plugin install file:///tmp/fleet-atlas.zip \
 && /usr/share/opensearch-dashboards/bin/opensearch-dashboards-plugin install file:///tmp/fleet-map.zip \
 && rm /tmp/plugin.zip /tmp/fleet-console.zip /tmp/fleet-atlas.zip /tmp/fleet-map.zip
# Browsers cache OSD's bundles for a year under /<build number>/bundles/..., and the build number
# comes with the base image — so a rebuilt plugin would keep being served from the old cached copy.
# A new number per image build (build-opensearch-dashboards-image.sh passes the build time) gives the
# bundles new URLs.
ARG BUILD_NUMBER=9001
RUN sed -i -E "s/\"number\": [0-9]+/\"number\": ${BUILD_NUMBER}/" /usr/share/opensearch-dashboards/package.json
