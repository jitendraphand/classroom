# Office → PDF converter for the whiteboard import (Dec 6, #123).
# Runs with no network, a read-only root filesystem and an unprivileged user
# (see the office-convert service in docker-compose.yml). Image size is about
# 775 MB (LibreOffice + fonts, incl. Indian scripts); the web image is unchanged.
FROM debian:bookworm-slim
ENV DEBIAN_FRONTEND=noninteractive LANG=C.UTF-8
# No Java, no recommends (no help packs, no extensions); common fonts so
# documents keep their layout, including Indian scripts.
RUN apt-get update -qq \
  && apt-get install -y -qq --no-install-recommends \
     libreoffice-writer-nogui libreoffice-calc-nogui libreoffice-impress-nogui \
     fonts-dejavu-core fonts-liberation2 fonts-crosextra-carlito fonts-crosextra-caladea fonts-noto-core \
     procps coreutils findutils \
  && rm -rf /var/lib/apt/lists/* /usr/share/doc /usr/share/man
RUN groupadd --system --gid 1001 nodejs && useradd --system --uid 1001 --gid 1001 --home-dir /tmp convert
RUN mkdir -p /jobs && chown 1001:1001 /jobs && chmod 700 /jobs
COPY convert-worker.sh registrymodifications.xcu /opt/office-convert/
RUN chmod 755 /opt/office-convert/convert-worker.sh && chmod 644 /opt/office-convert/registrymodifications.xcu
USER convert
ENV HOME=/tmp JOBS_DIR=/jobs SCRATCH_DIR=/tmp
HEALTHCHECK --interval=30s --timeout=5s CMD test -d /jobs || exit 1
CMD ["/opt/office-convert/convert-worker.sh"]
