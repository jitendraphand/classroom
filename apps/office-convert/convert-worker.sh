#!/bin/bash
# Office → PDF converter for the whiteboard import (Dec 6, #123).
#
# Runs in its own container with NO network (docker-compose: network_mode
# none), a read-only filesystem, an unprivileged user and a memory/pids cap.
# The web app drops a job into the shared folder:
#   <JOBS>/<id>/in.<docx|doc|pptx|xlsx>   then an empty <JOBS>/<id>/ready
# and this loop answers with <JOBS>/<id>/out.pdf or <JOBS>/<id>/error.txt,
# then an empty <JOBS>/<id>/done. One conversion at a time; each with a fresh
# LibreOffice profile (macros disabled, links never updated) that is removed
# afterwards; a time limit kills a stuck conversion. The web app removes the
# job folder; jobs older than 10 minutes are swept here as well.
set -u
JOBS="${JOBS_DIR:-/jobs}"
LIMIT_S="${CONVERT_TIME_LIMIT_S:-90}"
SCRATCH="${SCRATCH_DIR:-/tmp}"
PROFILE_TEMPLATE="${PROFILE_TEMPLATE:-/opt/office-convert/registrymodifications.xcu}"
POLL_S="${POLL_S:-0.5}"

log() { echo "$(date -u +%FT%TZ) office-convert: $*"; }

convert_one() {
  local job="$1" input ext profile outdir rc
  input=$(find "$job" -maxdepth 1 -type f -name 'in.*' | head -n 1)
  ext="${input##*.}"
  case "$ext" in
    docx|doc|pptx|xlsx) ;;
    *) echo "Unsupported file type" > "$job/error.txt"; return ;;
  esac
  profile=$(mktemp -d "$SCRATCH/lo-profile-XXXXXX")
  outdir=$(mktemp -d "$SCRATCH/lo-out-XXXXXX")
  mkdir -p "$profile/user"
  cp "$PROFILE_TEMPLATE" "$profile/user/registrymodifications.xcu"
  local start=$SECONDS
  # Caches and settings live in the job's own profile too (removed below).
  HOME="$profile" XDG_CACHE_HOME="$profile/cache" XDG_CONFIG_HOME="$profile/config" \
  timeout -k 5 "$LIMIT_S" soffice --headless --invisible --norestore --nolockcheck --nodefault --nologo --nofirststartwizard \
    "-env:UserInstallation=file://$profile" --convert-to pdf --outdir "$outdir" "$input" > "$outdir/.log" 2>&1
  rc=$?
  if [ "$rc" -eq 0 ] && [ -s "$outdir/in.pdf" ]; then
    cp "$outdir/in.pdf" "$job/out.pdf.part" && mv "$job/out.pdf.part" "$job/out.pdf"
    log "converted .$ext in $((SECONDS - start))s"
  elif [ "$rc" -eq 124 ] || [ "$rc" -eq 137 ]; then
    echo "The document took too long to convert" > "$job/error.txt"
    log "time limit hit (.$ext)"
  else
    echo "This document could not be converted" > "$job/error.txt"
    log "failed rc=$rc (.$ext)"
  fi
  # Nothing of LibreOffice outlives one job.
  pkill -9 -u "$(id -u)" -f 'soffice' 2>/dev/null || true
  rm -rf "$profile" "$outdir"
}

log "ready (jobs: $JOBS, limit ${LIMIT_S}s)"
sweep=0
while true; do
  for ready in "$JOBS"/*/ready; do
    [ -e "$ready" ] || continue
    job=$(dirname "$ready")
    rm -f "$ready"
    [ -e "$job/done" ] && continue
    convert_one "$job"
    : > "$job/done"
  done
  # Abandoned jobs (the web app normally removes its own).
  if [ $((SECONDS - sweep)) -ge 60 ]; then
    sweep=$SECONDS
    find "$JOBS" -mindepth 1 -maxdepth 1 -type d -mmin +10 -exec rm -rf {} + 2>/dev/null || true
    find "$SCRATCH" -mindepth 1 -maxdepth 1 -name 'lo-*' -mmin +10 -exec rm -rf {} + 2>/dev/null || true
  fi
  sleep "$POLL_S"
done
