#!/usr/bin/env bash
# Shared LiveKit config pieces for sync-livekit-keys.sh (main server) and
# configure-media-node.sh (media nodes), so both write the same blocks.

# lk_ips_block → prints the rtc.ips block for LIVEKIT_EXCLUDE_IPS (Part I).
# Default 172.17.0.0/16 (Docker's bridge); "none" prints nothing. Exits 1 on
# a value that is not a list of IPv4 CIDRs.
lk_ips_block() {
  local excl="${LIVEKIT_EXCLUDE_IPS:-172.17.0.0/16}" out c
  [[ "$excl" == "none" ]] && return 0
  out="  ips:
    excludes:"
  local cidrs
  IFS=',' read -ra cidrs <<< "$excl"
  for c in "${cidrs[@]}"; do
    c="${c//[[:space:]]/}"
    [[ -z "$c" ]] && continue
    if [[ ! "$c" =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}/[0-9]{1,2}$ ]]; then
      echo "LIVEKIT_EXCLUDE_IPS: '$c' is not an IPv4 CIDR like 172.17.0.0/16" >&2
      return 1
    fi
    out+="
      - ${c}"
  done
  printf '%s\n' "$out"
}

# lk_turn_block DOMAIN → prints the turn block for TURN over TLS on 443
# (docs/TURN-443.md): Caddy (layer4) terminates TLS for DOMAIN on :443 and
# passes plain TURN to 127.0.0.1:5349. LiveKit cannot bind TURN to loopback,
# so the firewall must keep 5349/tcp closed.
lk_turn_block() {
  printf '%s\n' "turn:
  enabled: true
  domain: $1
  # Plain TURN/TCP from Caddy on loopback; browsers see turns:$1:443.
  tls_port: 5349
  external_tls: true
  udp_port: 3478"
}

# lk_layer4_global TURN_DOMAIN → prints the Caddy global options that put
# layer4 on :443: TLS for TURN_DOMAIN → LiveKit TURN on 127.0.0.1:5349, every
# other connection → the HTTPS sites on :8443 (loopback, PROXY protocol v2 so
# the real client IP is kept). Needs the caddy-l4 image.
lk_layer4_global() {
  printf '%s\n' "	# TURN over TLS on 443 (TURN443=1, docs/TURN-443.md). Needs the Caddy image
	# with the layer4 plugin. layer4 owns :443:
	# TLS for $1 is terminated here and passed to LiveKit's TURN on
	# 127.0.0.1:5349; every other connection goes to the HTTPS sites on :8443
	# (loopback, with the real client IP in a PROXY protocol header).
	https_port 8443
	# Redirects would otherwise point at :8443; explicit http:// block below.
	auto_https disable_redirects
	servers :8443 {
		listener_wrappers {
			proxy_protocol {
				allow 127.0.0.1/32
			}
			tls
		}
		timeouts {
			read_body 30s
			read_header 15s
			write 0
			idle 5m
		}
		keepalive_interval 30s
	}
	layer4 {
		:443 {
			@turn tls sni $1
			route @turn {
				tls
				proxy 127.0.0.1:5349
			}
			route {
				proxy {
					proxy_protocol v2
					upstream 127.0.0.1:8443
				}
			}
		}
	}"
}
