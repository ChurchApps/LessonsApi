# Lessons storage

The five Lessons functions use one backend. An ordinary deploy preserves the live setting and rejects a mixed deployment. Rolling back to a release with a different backend is blocked. There is no automatic failover to MySQL.

## Development and self-hosting

Use the current Node 24 LTS patch or later with node:sqlite authorizers. Set `LESSONS_STORAGE=sqlite` and `LESSONS_SQLITE_FILE=/absolute/path/lessons.sqlite` in the environment. Protect the parent directory and keep its WAL and shared-memory files on the same local filesystem. Run one API process against that file. Local backups are the operator's responsibility.

* `yarn sqlite init <file>` creates an empty database and refuses to overwrite a file.
* `yarn sqlite export <file>` copies all application tables from CONNECTION_STRING into a new SQLite file. The source transaction is read-only. The importer checks tables, columns, counts, values and the labelledBundles view. It excludes MySQL migration bookkeeping.
* `yarn sqlite compare <file>` repeats the comparison without modifying either database. Stop writers before making an authoritative copy.
* `yarn sqlite verify <file>` checks application identity, version and integrity. `yarn sqlite upgrade <file>` applies pending migrations. On startup, the worker upgrades a recognized older file in a transaction. Missing files, unknown application IDs and newer schemas stop startup.
* In dev or demo, `yarn initdb` and `yarn reset-demo` **replace all Lessons data** with the standard fixtures. Use a disposable SQLite path. Run `yarn test:sqlite` for isolated tests.
* `LESSONS_STORAGE=mysql` enables the legacy backend during transition. It remains the default for unconfigured deployments. The import tools retain the MySQL driver. Local SQLite and the private relay skip the MySQL secret lookup.

## Production

Only the manual **Lessons SQLite maintenance** workflow on main can perform these operations. It shares the Lessons release lock. The directory's EC2 instance and retained volume remain in place. The installer verifies the private host and free space and uses a temporary EC2 Instance Connect endpoint with a boot-pinned host key. It never restarts prod-directory.

| Component | Settings |
| --- | --- |
| Lessons query worker | lessons.service, port 8081, 512 MiB, 50% of one CPU |
| Snapshot process | lessons-backups.service, 384 MiB, 25% of one CPU, idle I/O, database mounted read-only |
| Storage | /var/lib/directory/lessons/lessons.sqlite on the encrypted volume, bound to /var/lib/lessons inside the services |
| Access | Private lessons-api-Prod-sqlite relay, dedicated mutual TLS keys and /prod/lessonsApi/sqliteSigningKey in SSM |
| Recovery | production/lessons.sqlite and production/weekly/lessons.sqlite in the existing unversioned private directory bucket |

The host, disk space and EC2 instance role remain shared. The query unit blocks access to the instance metadata addresses. The backup process uses the host role with an additional policy for the Lessons object keys. The relay has a separate VPC execution role. Renew the certificates before their one-year expiry. Monitor available disk, S3 object ages, journal errors and the checked time in /var/lib/directory/lessons-backups/checkpoint.json. The backup process snapshots on startup, then checks committed changes every 15 minutes. A weekly rotation replaces the weekly object after seven days. A failed upload never advances that checkpoint.

Use **status** after activation to check all five functions for storage, concurrency and read-only flags, query the signed relay and inspect both backup objects without opening a maintenance connection. The timestamps show the last upload, which may predate the last backup check for unchanged data.

1. Run **rehearse** first. It creates the private relay, stages a temporary copy from the private MySQL network and checks the worker using signed queries. The temporary export Lambda only accepts the expected upload form. The temporary objects are under the bucket's bootstrap lifecycle policy. The job downloads both backup generations and compares their row digests with the seed. No Lessons traffic switches. Check the latency report and available capacity before approving a read-only window.
2. Before **activate**, confirm there are no external writers or pending video transcodes. The five Lessons functions must have their usual timeouts and no concurrency reservations. Require a successful rehearsal of the same Git commit. The workflow drains migrations, bundle jobs and video callbacks in stages while the web API continues to serve reads and writes. This takes 910 seconds. The web function never receives a zero concurrency limit.
3. During the final transfer the public API serves MySQL reads, then SQLite reads. The workflow waits for earlier web requests to finish, copies the source, checks both backups and probes health, program listings and write rejection. Edits and job triggers return HTTP 503 with Retry-After. Download analytics during this window may be missed. Vimeo links refresh in memory. The API resumes writes only after all five functions point at SQLite. A failed pre-switch copy reopens MySQL. A failed SQLite read probe triggers a return to read-only MySQL before reopening writes. A failed deployment with uncertain state keeps background writers paused. Inspect the stack, every function's LESSONS_STORAGE and the web LESSONS_READ_ONLY flag before lifting reservations. After SQLite accepts writes, never use the pre-switch fallback. Verify public feeds, scheduled work and fresh backups after the switch.
4. Use **update** for an independent worker rollout with the existing credentials. It first tries migrations on a copy and never imports MySQL. Keep schema changes compatible with the live API. Extend the numbered SQL files, worker schema assertion, importer and checks together.
5. To restore, pause Lessons writers, stop the Lessons units and preserve the live file and WAL. Download a verified latest or weekly copy into a new private location. Validate the S3 checksum and run `yarn sqlite verify <file>`. For an older schema, upgrade a copy first. Restore the verified file with owner lessons, group lessons and mode 0640, without stale sidecars. Start the units and verify health, data and fresh backups before resuming. Changes after the chosen snapshot may be lost. Once SQLite accepts writes, MySQL is stale. Switching back requires reconciling any new writes first.

The transport, transaction queue and backup implementation in gateway.mjs and gateway-host.mjs come from Api/deploy/demo-directory at commit 1f457d36. They are vendored together so Lessons deploys can use a tested version without rebuilding the directory. Run `node deploy/sqlite/sync-gateway.mjs ../Api` from LessonsApi to update the pair from a reviewed checkout. Run the gateway tests in both repositories before releasing.
