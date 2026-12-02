#!/bin/bash
# Creates one database + owner per app on first start of the Postgres volume.
set -euo pipefail
psql -v ON_ERROR_STOP=1 --username postgres <<SQL
CREATE USER keycloak WITH PASSWORD '${KEYCLOAK_DB_PASSWORD}';
CREATE DATABASE keycloak OWNER keycloak;
CREATE USER nextcloud WITH PASSWORD '${NEXTCLOUD_DB_PASSWORD}';
CREATE DATABASE nextcloud OWNER nextcloud;
CREATE USER listmonk WITH PASSWORD '${LISTMONK_DB_PASSWORD}';
CREATE DATABASE listmonk OWNER listmonk;
SQL
