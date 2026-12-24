#!/usr/bin/env bash
#
# Start the throwaway Postgres a CI job tests against, and wait until it accepts connections.
#
#   bash scripts/ci/start-postgres.sh 16 postgresql://postgres:postgres@127.0.0.1:5432/allfantasy_ci
#
# WHY A STEP AND NOT A `services:` CONTAINER. A service names one image and has no fallback. Public registries
# meter anonymous downloads by machine address, and GitHub's runners share theirs. Docker Hub answered them with
# 429 (2026-12-16); the move to AWS's copy lasted a week before it answered "Data limit exceeded" (2026-12-23,
# twice running on PR #5088 and once on another PR that day). Each time a required check went red without
# running a test. Every address below serves the same official image, so the first one to answer will do.
set -euo pipefail

usage='usage: start-postgres.sh <major version> postgresql://<user>:<password>@127.0.0.1:<port>/<database>'
version="${1:?$usage}"
if [[ ! "${2:-}" =~ ^postgresql://([^:@/]+):([^:@/]+)@127\.0\.0\.1:([0-9]+)/([A-Za-z0-9_]+)$ ]]; then
  echo "$usage" >&2
  exit 1
fi
user="${BASH_REMATCH[1]}" password="${BASH_REMATCH[2]}" port="${BASH_REMATCH[3]}" database="${BASH_REMATCH[4]}"

image=''
for round in 1 2 3; do
  for registry in public.ecr.aws/docker/library mirror.gcr.io/library docker.io/library; do
    echo "Pulling $registry/postgres:$version (round $round)"
    if timeout 180 docker pull --quiet "$registry/postgres:$version"; then
      image="$registry/postgres:$version"
      break 2
    fi
  done
  sleep "${RETRY_PAUSE_SECONDS:-10}"
done
if [ -z "$image" ]; then
  echo "::error::No registry would serve postgres:$version"
  exit 1
fi

# POSTGRES_HOST_AUTH_METHOD is the image's own setting. Named without a value, docker passes it on only when the
# step sets it; `trust` is for a suite whose URL carries no password.
docker run --detach --name ci-postgres --publish "$port:5432" --env POSTGRES_HOST_AUTH_METHOD \
  --env "POSTGRES_USER=$user" --env "POSTGRES_PASSWORD=$password" --env "POSTGRES_DB=$database" "$image"

# Asked over TCP on purpose: while it creates the database, the image runs a temporary server that answers
# only on its unix socket, and a check through that socket passes too early.
for _ in $(seq 1 60); do
  if docker exec ci-postgres pg_isready --quiet --host 127.0.0.1 --username "$user" --dbname "$database"; then
    echo "Postgres $version is ready, from $image"
    exit 0
  fi
  sleep 1
done
docker logs ci-postgres
echo "::error::Postgres $version started but never accepted a connection"
exit 1
