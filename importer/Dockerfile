# Mail importer: copies a person's old mailbox (Gmail, Yahoo, Zoho, GoDaddy, iCloud, IMAP) into Workspace with imapsync.
FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends imapsync python3 python3-cryptography ca-certificates tini \
 && rm -rf /var/lib/apt/lists/* && useradd -r -u 1000 importer && mkdir -p /imports && chown 1000 /imports
COPY worker.py /app/worker.py
USER importer
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["python3", "-u", "/app/worker.py"]
