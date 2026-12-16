# Caddy with the layer4 module: lets port 443 also carry TURN-over-TLS for meetings (turn.<domain>),
# so calls connect from networks that block UDP 3478 and TCP 7881. Everything else on 443 stays normal HTTPS.
# Pin the module for repeatable builds: docker compose build --build-arg CADDY_L4_VERSION=<version or commit> caddy
ARG CADDY_VERSION=2
FROM caddy:${CADDY_VERSION}-builder AS build
ARG CADDY_L4_VERSION=latest
RUN xcaddy build --with github.com/mholt/caddy-l4@${CADDY_L4_VERSION}
FROM caddy:${CADDY_VERSION}
COPY --from=build /usr/bin/caddy /usr/bin/caddy
