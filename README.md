# LessonsApi

A Node.js API providing the backend for Lessons.church

### Dev Setup Instructions

1. Install Node 24 LTS and run `yarn install --immutable`.
2. Copy `dotenvsample.txt` to `.env`. Set `APP_ENV=dev`, `LESSONS_STORAGE=sqlite` and `LESSONS_SQLITE_FILE=./lessons.sqlite`. Configure the JWT and encryption secrets for your development APIs.
3. Run `yarn initdb` for a disposable demo database or run `yarn sqlite init ./lessons.sqlite` to start empty.
4. Start the API with `yarn dev`.

See [SQLite operations](deploy/sqlite/README.md) for storage modes, migrations, backup recovery and the independent worker deployment.

## Self-hosting

Clone LessonsApi alongside Api and enable the optional Lessons service in the Api Compose file. For a standalone service, run the following from this repository with an existing directory containing the shared `jwt` and `encryption` keys used by your API. UID 1000 must have read access to those files.

```sh
docker build -t churchapps-lessons .
docker run --name lessons -p 127.0.0.1:8090:8090 \
  --mount type=volume,source=lessons-data,target=/data \
  --mount type=bind,source="$KEY_DIR",target=/keys,readonly \
  -e JWT_SECRET_FILE=/keys/jwt -e ENCRYPTION_KEY_FILE=/keys/encryption \
  -e CONTENT_ROOT=http://localhost:8090/content churchapps-lessons
```

Use the externally reachable HTTPS content URL when deploying behind a reverse proxy. The first launch creates an empty `/data/lessons.sqlite`, then upgrades existing files transactionally on restart. Keep the database and `/data/content` on a single private persistent volume. Run one process per database. Stop the container before copying the volume for an offline backup. Restore the entire volume with the original owner and verify `/health`. The startup marker prevents silent recreation if the database file disappears.

The image contains no seed data or Scripture database. Local uploads and ZIP bundles use disk. Upload ready-to-play video files for self-hosting. Optional integrations such as Vimeo and Mautic require their own configured credentials. Run `yarn build && yarn build-runtime && node --test tools/selfhost-test.mjs` to exercise offline startup, persistence and recovery guards.

## Contributing

Pull requests are welcome. For major changes, please open an issue first to discuss what you would like to change.

## Dev Notes

For uploaded files to show up when developing locally run `mklink /D content ..\LessonsApp\public\content` to create a virtual link on Windows.

## Deploying

Prod is the only stage. `Deploy Prod` runs when a GitHub release is created or when run manually; there is no deploy
on push. A release tag must point to a commit from main. Before publishing an API change, the workflow checks
the worker through the existing verification Lambda. A pending [SQLite migration](deploy/sqlite/README.md)
triggers an isolated rehearsal, a Lessons worker update and a backup check. Ordinary API releases leave the
worker running. It builds (`yarn build`, then `yarn build-runtime`, which installs only the production dependencies into
`.deploy/runtime/` from `yarn.lock`) and runs `node deploy/deploy.mjs deploy --stage Prod`. That zips `lambda.js`,
`package.json`, `config/`, `dist/` and the production `node_modules` into one function zip (there is no layer), and
updates the CloudFormation stack `lessons-api-Prod` from `deploy/template.json` through a change set. Then the
workflow invokes the `migrate` function to check the live SQLite schema. The change set is printed and checked first: anything other than Lambda
code/config updates and the usual Lambda version and API Gateway deployment rotation stops the job before it
executes. After the update the script compares every function's live configuration with the template (environment
variables by name and hash, never values). Secrets are not in the template: the functions read them from Parameter
Store at runtime.

- Preview: run `Deploy Prod` manually with `plan` checked (works from any branch). It creates, prints and deletes the
  change set and shows how the live functions differ from the build; nothing changes.
- Roll back: every deploy logs `recorded release <id>` (the last 10 are kept). Run `Rollback Prod` (`releases_back`,
  default 1, or an exact `release_id`; check `plan` to preview). It redeploys that release's template and code.
  Database migrations stay applied.
- `yarn deploy-package` writes the zip, the template and `.deploy/resolved-template.json` without AWS access.

### Changing infrastructure (new function, timer, route)

There is no `serverless.yml`: edit `deploy/template.json` directly, copying an existing block.

- New function: add `<Name>LogGroup`, `<Name>LambdaFunction` (same `Code`, `Environment`, `VpcConfig`, `LoggingConfig`
  and `Role` as the others) and `<Name>LambdaVersion` (`FunctionName: {Ref: <Name>LambdaFunction}`,
  `CodeSha256: {Ref: CodeSha256}`; the script appends a hash to the ID), plus a `<Name>LambdaFunctionQualifiedArn`
  output. Export the handler from `lambda.js`.
- New timer: add `<Name>EventsRuleSchedule1` (`AWS::Events::Rule`) and `<Name>LambdaPermissionEventsRuleSchedule1`, as
  for `ZipBundles`.
- REST resources and methods (`AWS::ApiGateway::*`) redeploy the API stage automatically when changed.
- `VideoPingbackLogGroup` has no `RetentionInDays` on purpose: its log group was deleted outside CloudFormation, so
  changing that resource fails the deploy. `migrate` has no `LoggingConfig` (plain-text logs), as before.

Then run `Deploy Prod` with `plan` checked from your branch. The gate fails on the new resources and lists them;
check the printed changes are exactly what you meant, and after merging, run `Deploy Prod` from `main` with
`allow_changes` set to those entries, comma-separated, as `[Add|Modify|Remove:]<ResourceType>:<LogicalId>` (for
example `Add:AWS::Lambda::Function:FooLambdaFunction,Add:AWS::Logs::LogGroup:FooLogGroup`). Only the listed changes
pass, and an entry that matches nothing fails the run. A release-triggered deploy has no `allow_changes`, so such a
change fails at the gate there (nothing is executed): run `Deploy Prod` manually instead.
