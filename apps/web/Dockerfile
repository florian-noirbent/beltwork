FROM node:26-alpine AS base
WORKDIR /app

FROM base AS deps
COPY package*.json ./
COPY packages/contracts/package.json ./packages/contracts/
COPY packages/domain/package.json ./packages/domain/
COPY packages/game-config/package.json ./packages/game-config/
COPY apps/api/package*.json ./apps/api/
COPY apps/web/package*.json ./apps/web/
COPY e2e/package.json ./e2e/
RUN npm ci

FROM deps AS build
# Vite inlines VITE_* variables into the bundle at build time, so they are build arguments: the
# image serves static files and reads no environment at run time. Rebuild to change them.
ARG VITE_API_URL=http://localhost:3000
ARG VITE_GOOGLE_CLIENT_ID=
ARG VITE_APPLE_CLIENT_ID=
ARG VITE_STRIPE_PUBLISHABLE_KEY=
# The public address in the pages for search engines. Empty: https://beltwork.nofl.uk.
ARG VITE_SITE_ORIGIN=
ENV VITE_API_URL=$VITE_API_URL
ENV VITE_GOOGLE_CLIENT_ID=$VITE_GOOGLE_CLIENT_ID
ENV VITE_APPLE_CLIENT_ID=$VITE_APPLE_CLIENT_ID
ENV VITE_STRIPE_PUBLISHABLE_KEY=$VITE_STRIPE_PUBLISHABLE_KEY
ENV VITE_SITE_ORIGIN=$VITE_SITE_ORIGIN
COPY . .
RUN npm run build --workspace @beltwork/web

# Static server: nginx as an unprivileged user, with the SPA fallback and cache headers of
# apps/web/nginx.conf and the security headers of apps/web/security-headers.conf. No Node.js at
# run time. The official image, because the unprivileged one gets the security fixes weeks later.
FROM nginx:1.31-alpine-slim AS runtime
RUN sed -i -e '/^user /d' -e 's,^pid .*,pid /tmp/nginx.pid;,' /etc/nginx/nginx.conf \
  && chown -R nginx:nginx /var/cache/nginx
COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf
COPY apps/web/security-headers.conf /etc/nginx/snippets/security-headers.conf
COPY --from=build /app/apps/web/dist /usr/share/nginx/html
USER nginx
EXPOSE 8080
