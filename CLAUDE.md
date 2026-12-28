# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

LessonsApi is the Node.js/TypeScript backend for Lessons.church. Express.js with small controller decorators (`src/http/`), Kysely over SQLite, deployed to AWS Lambda with a plain CloudFormation template (`deploy/`). Uses Yarn (Berry) — npm/pnpm installs are blocked by a preinstall check.

## Common Commands

### Development
```bash
yarn dev                 # Start development server with auto-reload (tsx watch, port 8090)
yarn dev:start           # Build and start once
yarn start               # Start production server from dist/
```

### Building & Linting
```bash
yarn build               # Clean, lint, compile TypeScript, fix ESM imports
yarn build-fast          # Same without lint
yarn lint                # ESLint with auto-fix
yarn lint:check          # ESLint check only
```

### Testing
```bash
yarn test                # node:test unit tests (via tsx) with coverage
yarn test:watch          # node:test watch mode
```
Tests live in `__tests__/` folders next to the code (`src/**/__tests__/*.test.ts`), mirroring the main Api's conventions: repositories/controllers are tested with a mocked `getDb()` / hand-built doubles — no real database. Tests use `node:test` + `node:assert`; modules are mocked with `mock.module()` (needs `--experimental-test-module-mocks`, set in the script), so the module under test is loaded with `await import()` after the mocks. Shared assertion helpers are in `src/__tests__/assertHelpers.ts`.

### Database
```bash
yarn initdb              # Create tables (migrations) and load demo data
yarn sqlite verify <file> # Check a local SQLite database
yarn reset-demo          # Drop + recreate the lessons DB and reload demo data (refuses non-local hosts)
```

### Deployment
Prod is the only stage, deployed from GitHub Actions only (`Deploy Prod`, on a release or a manual run; `Rollback Prod` to go back). See README "Deploying".
```bash
yarn deploy-package      # Build + zip + render the template into .deploy/ (no AWS access)
```

## Architecture

- **Models** (`src/models/`): interfaces for database entities and feed objects
- **Controllers** (`src/controllers/`): Express route handlers extending `LessonsBaseController`
- **Repositories** (`src/repositories/`): Kysely data access; `Repositories.getCurrent()` is the singleton registry
- **Helpers** (`src/helpers/`): external services (Vimeo, HubSpot, S3), permissions, feed/playlist logic
- **HTTP** (`src/http/`): controller/route decorators, CORS, per-request user
- **Shared** (`src/shared/`): local copies of the few `@churchapps/apihelper` pieces used here (S3/SSM, storage, auth user, array/id helpers)
- **DB** (`src/db/`): `getDb()` Kysely instance and `DatabaseTypes.ts` table typings

### Conventions
- Keep dependencies few: use Node built-ins (`fetch`, `node:crypto`, `node:zlib`) or a small tested helper before adding a package. Keep all `@aws-sdk/*` packages on one version, or each brings its own copy of the SDK core.
- Mutating routes check `au.checkAccess(Permissions.lessons.edit)` (or `Permissions.schedules.edit`) and scope every repository call by `au.churchId`.
- Anonymous read routes live under `/public/...` paths and use `actionWrapperAnon`; they must only serve `live` content or church-scoped display data.
- Repository `update`/`delete` always include a `churchId` where-clause so one church can't touch another's rows.

### Environment Configuration
- Environment-specific configs in `config/` (dev/demo/staging/prod/selfhost.json), loaded by `src/helpers/Environment.ts` based on `APP_ENV`
- Local secrets in `.env` (`LESSONS_SQLITE_FILE`, `JWT_SECRET`, ...); AWS Parameter Store in deployed environments

### AWS Integration
- Lambda via CloudFormation (`deploy/template.json`, deployed by `deploy/deploy.mjs` from the Deploy Prod workflow; see README "Deploying"); the `zipBundles` scheduled function runs every 5 minutes via `lambda.zipBundles` (not the HTTP route)
- S3 for file storage, Elastic Transcoder for webm generation

## Development Setup

1. Use a disposable local SQLite file
2. Copy `dotenvsample.txt` to `.env` and configure the file and secrets
3. `yarn install`
4. `yarn initdb`
5. `yarn dev`
