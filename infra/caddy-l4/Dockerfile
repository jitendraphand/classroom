# Caddy with the layer4 plugin (caddy-l4): lets TURN over TLS share port 443
# with the website (docs/TURN-443.md). Only used with docker-compose.turn443.yml.
# Versions pinned: tested together on 2026-12-08 (Caddy v2.11.9, caddy-l4 v0.1.3).
FROM caddy:2.11.9-builder-alpine AS build
RUN xcaddy build v2.11.9 --with github.com/mholt/caddy-l4@v0.1.3

FROM caddy:2.11.9-alpine
COPY --from=build /usr/bin/caddy /usr/bin/caddy
# Fail the build if the plugin is missing.
RUN caddy list-modules | grep -q '^layer4.handlers.proxy$'
