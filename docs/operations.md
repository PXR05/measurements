# Running the service

For a local Go setup, see the [quick start](../README.md#quick-start). With Docker Compose, run the following from the repository root.

```sh
docker compose build api
docker compose run --rm seed -site audioamigo -phone aria
docker compose up -d --wait api
```

## Updating data

Repeat the seed command to resume an import. Add `-refresh` to check for upstream changes. The API picks up new snapshots automatically.

Use `docker compose run --rm seed -rollback 1` to reactivate a retained version. Rollback leaves import progress intact. Each snapshot takes a full database copy, and `docker compose down -v` deletes the entire data volume.

Schema 3 adds a recording index. Rerun the seed command before starting the updated API. Rollback requires a snapshot with the same schema. Finish any in-progress import before upgrading.

Before upgrading from schema 1, stop the server and back up the database. The migration removes manual aliases and can change previously merged IDs.

## Monitoring and releases

[Health](http://127.0.0.1:8080/health) checks database access. The [metrics endpoint](http://127.0.0.1:8080/metrics) reports request counts, latency and active requests. Keep metrics internal.

After CI passes, a `v*` tag [publishes a container image](../.github/workflows/release.yml) to GHCR. Deployment requires a configured production runner and `DEPLOY_ENABLED=true`.
