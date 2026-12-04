# Mail importer: copies a person's old mailbox (Gmail, Yahoo, Zoho, GoDaddy, iCloud, IMAP) into Workspace with imapsync.
# imapsync is not a Debian package (removed in 2011): its Perl dependencies come from Debian, the script itself from the
# upstream GitHub release tag, pinned and checked by sha256.
FROM debian:bookworm-slim
ARG IMAPSYNC_VERSION=2.314
ARG IMAPSYNC_SHA256=89faed96f7c389723ddd7e78a00421b90d5b85bf79407fcf1b11209f3d4d7416
RUN apt-get update && apt-get install -y --no-install-recommends python3 python3-cryptography ca-certificates tini curl procps \
      libauthen-ntlm-perl libcgi-pm-perl libcrypt-openssl-rsa-perl libdata-uniqid-perl libencode-imaputf7-perl \
      libfile-copy-recursive-perl libfile-tail-perl libhttp-daemon-perl libhttp-daemon-ssl-perl libhttp-message-perl \
      libio-socket-inet6-perl libio-socket-ssl-perl libio-tee-perl libhtml-parser-perl libjson-webtoken-perl \
      libmail-imapclient-perl libmodule-scandeps-perl libnet-server-perl libnet-dns-perl libparse-recdescent-perl \
      libproc-processtable-perl libreadonly-perl libregexp-common-perl libsys-meminfo-perl libterm-readkey-perl \
      libtest-mockobject-perl libunicode-string-perl liburi-perl libwww-perl \
 && curl -fsSL -o /usr/local/bin/imapsync "https://raw.githubusercontent.com/imapsync/imapsync/imapsync-${IMAPSYNC_VERSION}/imapsync" \
 && echo "${IMAPSYNC_SHA256}  /usr/local/bin/imapsync" | sha256sum -c - && chmod 755 /usr/local/bin/imapsync \
 && imapsync --version \
 && apt-get purge -y curl && apt-get autoremove -y && rm -rf /var/lib/apt/lists/* \
 && useradd -r -m -d /home/importer -u 1000 importer && mkdir -p /imports && chown 1000 /imports
COPY worker.py sorter.py /app/
USER importer
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["python3", "-u", "/app/worker.py"]
