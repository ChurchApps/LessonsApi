# Lessons storage

All production functions use the private SQLite relay. Releases and rollbacks reject incompatible live settings, other backends and mixed execution roles. Production switched on December 16, 2026. The old database is stale. Historical transfer tooling is retained in git at `6fbf700`. Never switch live traffic or apply a historical deployment against that source.

## Development and self-hosting

Use the current Node 24 LTS patch or later with node:sqlite authorizers. Set `LESSONS_STORAGE=sqlite` and `LESSONS_SQLITE_FILE=/absolute/path/lessons.sqlite` in the environment. Protect the parent directory and keep its WAL and shared-memory files on the same local filesystem. Run one API process against that file. Local backups are the operator's responsibility.

* `yarn sqlite init <file>` creates an empty database and refuses to overwrite a file.
* `yarn sqlite verify <file>` checks application identity, version and integrity. `yarn sqlite upgrade <file>` applies pending migrations. On startup, the worker upgrades a recognized older file in a transaction. Missing files, unknown application IDs and newer schemas stop startup.
* In dev or demo, `yarn initdb` and `yarn reset-demo` **replace all Lessons data** with the standard fixtures. Use a disposable SQLite path. Run `yarn test:sqlite` for isolated tests.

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

* **restore-test** fetches both snapshots to private disposable files, checks their SHA-256 digests, upgrades them locally, validates integrity and exercises a rolled-back delete. The workflow never writes to production data.
* **role** creates or updates the dedicated runtime role. An isolated temporary Lambda uses the same network and artifact to check secrets, signing and schema access. The probe has no HTTP route and uses the read-only schema hook. A successful probe records the commit. On that exact commit, select **dedicated_role** in Deploy Prod to adopt the role, first with **plan** and then with a real deploy. Once active the role persists on both deploy and rollback. Check **status** for five dedicated roles. This role has access to Lessons media only, with separate privileges for the relay and backup worker. See [AWS VPC role guidance](https://docs.aws.amazon.com/lambda/latest/dg/configuration-vpc.html).
* **update** rolls out tested worker code with existing credentials. It first tries migrations on a copy. Keep schema changes compatible with the live API and extend numbered SQL files, worker checks and test coverage together.
* To restore, pause Lessons writers, stop both Lessons services and preserve the current file and WAL. Download the verified latest or weekly copy to a separate private location. Validate the S3 checksum, upgrade a copy if necessary and run `yarn sqlite verify <file>`. Restore the verified file with owner lessons, group lessons and mode 0640, without stale sidecars. Start the services and verify health, data and fresh backups before resuming. Changes after the chosen snapshot may be lost.

The transport, transaction queue and backup implementation in gateway.mjs and gateway-host.mjs come from Api/deploy/demo-directory at commit 1f457d36. They are vendored together so Lessons deploys can use a tested version without rebuilding the directory. Run `node deploy/sqlite/sync-gateway.mjs ../Api` from LessonsApi to update the pair from a reviewed checkout. Run the gateway tests in both repositories before releasing.

## Automatic schema upgrades

Append the next numbered file in `deploy/sqlite/migrations`. Keep every published filename and SQL file unchanged. Use explicit SQL for index changes, renames and conversions. Test the old data, newly initialized database and a failed conversion with `yarn test:sqlite`. Keep changes compatible with the previous API while the worker and API roll forward independently.

Local and self-hosted services apply missing files transactionally on open. The production release checks the private worker version through the existing verification Lambda. Lambda packages contain the expected migration names and SHA-256 checksums. SQL stays with the worker. A release with pending files runs the storage tests and API change-set plan, then uses the private maintenance workflow's credentials for just the update step. The updater compares previously installed files, tries the upgrade on a copy and restarts the Lessons services only if needed. The shared directory stays running. A failed check blocks API deployment.

Use `Deploy Prod` on main or a release tag pointing to a commit from main. Plan-only runs do not run maintenance. Automatic updates never downgrade a database. After a partial release, retry the same revision and check the latest and weekly backups before attempting recovery.

## Catalogue performance

The public trees fetch independent tables concurrently, request only the fields needed from large lesson, venue and action tables, and group child records once per response. A filtered provider must meet the same published-program and live-provider checks as the unfiltered catalogue. In self-hosted installations, generated API links use `LESSONS_PUBLIC_URL` or the origin and prefix of `CONTENT_ROOT` with its trailing `/content` removed.

Run `node tools/benchmark-catalogue.mjs` to compare the existing query plans against candidate indexes on sections, roles, venues, assets and external videos. It uses a private in-memory database with 60,000 synthetic rows. On the test machine the sum of the five query medians fell from 1.16 ms to 0.04 ms at an extra 948 KiB per file. These measurements exclude network calls. No index changes are applied to the worker. Recheck the plans after growth or sustained worker CPU pressure, and include the extra write cost in the decision to migrate.
