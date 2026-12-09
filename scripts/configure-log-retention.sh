#!/usr/bin/env bash
# Part J3 (Dec 9): keep server logs for 5 days, then delete them.
#
# Server logs carry names of teachers and students (joins, leaves, errors), so
# they are kept no longer than the connection logs (Part J1). The containers
# log to the host journal (docker-compose*.yml: logging driver journald);
# this sets the journal's limits on the host:
#   - entries older than LOG_RETENTION_DAYS (default 5) are deleted; the
#     journal rotates daily so a deletion happens at most a day late;
#   - total size capped at LOG_MAX_DISK (default 2G), so logs can never fill
#     the disk (this replaces the old per-container json-file size cap);
#   - kept across reboots (persistent).
# Applies to the whole host journal (system logs too).
#
# Run once as root on each server (main and media nodes), before
# `docker compose up -d --force-recreate` (recreating the containers moves
# them to the journald driver and removes their old json-file logs).
# Not run by any deploy script on its own.
set -euo pipefail
DAYS="${LOG_RETENTION_DAYS:-5}"
MAXUSE="${LOG_MAX_DISK:-2G}"
DROPIN="${JOURNALD_DROPIN:-/etc/systemd/journald.conf.d/egurukul-retention.conf}"

if [[ ! "$DAYS" =~ ^[0-9]+$ ]] || (( DAYS < 1 || DAYS > 90 )); then
  echo "LOG_RETENTION_DAYS must be a whole number of days from 1 to 90" >&2
  exit 1
fi
if [[ ! "$MAXUSE" =~ ^[0-9]+[KMG]$ ]]; then
  echo "LOG_MAX_DISK must look like 500M or 2G" >&2
  exit 1
fi

mkdir -p "$(dirname "$DROPIN")"
cat > "$DROPIN" <<CONF
# Written by scripts/configure-log-retention.sh (Part J3). Edit there, not here.
[Journal]
Storage=persistent
MaxRetentionSec=${DAYS}day
MaxFileSec=1day
SystemMaxUse=${MAXUSE}
# Container logs arrive through docker.service; allow class-start bursts.
RateLimitIntervalSec=30s
RateLimitBurst=50000
CONF
echo "Wrote $DROPIN (keep ${DAYS} days, at most ${MAXUSE})"

if [[ "${NO_RESTART:-0}" == "1" ]]; then
  exit 0
fi
systemctl restart systemd-journald
journalctl --vacuum-time="${DAYS}d" >/dev/null
echo "journald restarted; entries older than ${DAYS} days removed."
echo "Now recreate the containers so they log to the journal: docker compose up -d --force-recreate"
