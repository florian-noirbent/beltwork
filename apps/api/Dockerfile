FROM node:26-alpine AS base
WORKDIR /app

FROM base AS deps
COPY package*.json ./
COPY packages/bots/package.json ./packages/bots/
COPY packages/contracts/package.json ./packages/contracts/
COPY packages/domain/package.json ./packages/domain/
COPY packages/game-config/package.json ./packages/game-config/
COPY apps/api/package*.json ./apps/api/
COPY apps/web/package*.json ./apps/web/
COPY e2e/package.json ./e2e/
RUN npm ci

FROM deps AS build
COPY . .
# The API compiles against the built declarations of the workspace packages, so build them first.
# The domain imports types from game-config, so game-config is built before it.
RUN npm run build --workspace @beltwork/contracts \
  && npm run build --workspace @beltwork/game-config \
  && npm run build --workspace @beltwork/domain \
  && npm run build --workspace @beltwork/bots \
  && npm run build --workspace @beltwork/api
# db:reset wipes a database: it is a development command, so the image does not ship it.
RUN rm apps/api/dist/scripts/dbReset.js* apps/api/dist/db/reset.js*

# Run-time dependencies only: the dependencies of the API and of the workspace packages it
# imports, without devDependencies (TypeScript, Vitest, tsx, drizzle-kit) or the web app's.
# --ignore-scripts: no run-time dependency has an install script, and the root `prepare` script
# (husky) is a devDependency.
FROM base AS prod-deps
COPY package*.json ./
COPY packages/bots/package.json ./packages/bots/
COPY packages/contracts/package.json ./packages/contracts/
COPY packages/domain/package.json ./packages/domain/
COPY packages/game-config/package.json ./packages/game-config/
COPY apps/api/package*.json ./apps/api/
COPY apps/web/package*.json ./apps/web/
COPY e2e/package.json ./e2e/
RUN npm ci --omit=dev --ignore-scripts \
  --workspace @beltwork/api \
  --workspace @beltwork/bots \
  --workspace @beltwork/contracts \
  --workspace @beltwork/domain \
  --workspace @beltwork/game-config

FROM node:26-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
# The API validates every file in this directory at boot and refuses to start on an error.
ENV GAME_CONFIG_DIR=/app/gameconfig
COPY package*.json ./
COPY packages/bots/package.json ./packages/bots/
COPY packages/contracts/package.json ./packages/contracts/
COPY packages/domain/package.json ./packages/domain/
COPY packages/game-config/package.json ./packages/game-config/
COPY apps/api/package*.json ./apps/api/
# node_modules/@beltwork/<package> is a workspace symlink to packages/<package>.
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=build /app/packages/bots/dist ./packages/bots/dist
COPY --from=build /app/packages/contracts/dist ./packages/contracts/dist
COPY --from=build /app/packages/domain/dist ./packages/domain/dist
COPY --from=build /app/packages/game-config/dist ./packages/game-config/dist
COPY --from=build /app/apps/api/dist ./apps/api/dist
COPY gameconfig ./gameconfig
# The texts of the emails.
COPY locales ./locales
# Read by the migration command (dist/scripts/migrate.js), which the Compose `migrate` service runs
# with this image, and by the API's readiness check, which compares the latest migration of the
# journal with the database.
COPY apps/api/drizzle ./apps/api/drizzle
USER node
EXPOSE 3000
# The API by default. The worker runs from this image too, with `node apps/api/dist/worker.js`
# (the Compose `worker` service). Both are PID 1 and handle SIGTERM themselves: they finish the
# work in progress, close the database pool and exit.
CMD ["node", "apps/api/dist/index.js"]
