FROM node:24-bookworm-slim AS build
WORKDIR /app
RUN corepack enable
COPY package.json yarn.lock .yarnrc.yml ./
RUN yarn install --immutable
COPY tsconfig.json eslint.config.js ./
COPY src/ ./src/
COPY tools/fix-esm-imports.js tools/build-runtime-deps.mjs ./tools/
RUN yarn build-fast && yarn build-runtime

FROM node:24-bookworm-slim
WORKDIR /app
ENV APP_ENV=selfhost LESSONS_STORAGE=sqlite LESSONS_SQLITE_FILE=/data/lessons.sqlite \
    CONTENT_ROOT=http://localhost:8090/content PORT=8090 AWS_EC2_METADATA_DISABLED=true
COPY --from=build /app/.deploy/runtime/node_modules/ ./node_modules/
COPY --from=build /app/dist/ ./dist/
COPY package.json ./
COPY config/selfhost.json ./config/
COPY deploy/sqlite/gateway.mjs deploy/sqlite/schema.mjs deploy/sqlite/local.mjs ./deploy/sqlite/
COPY deploy/sqlite/migrations/ ./deploy/sqlite/migrations/
RUN install -d -m 0700 -o node -g node /data /data/content && ln -s /data/content /app/content
USER node
EXPOSE 8090
HEALTHCHECK --interval=20s --timeout=5s --start-period=15s CMD ["node","-e","fetch('http://127.0.0.1:'+process.env.PORT+'/health').then(r=>r.json()).then(x=>process.exit(x.status==='healthy'?0:1))"]
CMD ["node","deploy/sqlite/local.mjs"]
