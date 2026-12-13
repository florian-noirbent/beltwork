FROM node:22-alpine AS base
WORKDIR /app

FROM base AS deps
COPY package*.json ./
COPY packages/contracts/package.json ./packages/contracts/
COPY packages/game-config/package.json ./packages/game-config/
COPY apps/api/package*.json ./apps/api/
COPY apps/web/package*.json ./apps/web/
RUN npm ci

FROM deps AS build
COPY . .
# The API compiles against the built declarations of the workspace packages, so build them first.
RUN npm run build --workspace @beltwork/contracts \
  && npm run build --workspace @beltwork/game-config \
  && npm run build --workspace @beltwork/api

FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
# The API validates every file in this directory at boot and refuses to start on an error.
ENV GAME_CONFIG_DIR=/app/gameconfig
COPY package*.json ./
COPY packages/contracts/package.json ./packages/contracts/
COPY packages/game-config/package.json ./packages/game-config/
COPY apps/api/package*.json ./apps/api/
# node_modules/@beltwork/<package> is a workspace symlink to packages/<package>.
COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app/packages/contracts/dist ./packages/contracts/dist
COPY --from=build /app/packages/game-config/dist ./packages/game-config/dist
COPY --from=build /app/apps/api/dist ./apps/api/dist
COPY gameconfig ./gameconfig
EXPOSE 3000
CMD ["node", "apps/api/dist/index.js"]
