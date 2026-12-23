FROM node:22-alpine AS deps
WORKDIR /app
ENV HUSKY=0
COPY package.json yarn.lock ./
COPY scripts/guard-parent-workspace-install.mjs ./scripts/guard-parent-workspace-install.mjs
RUN apk add --no-cache python3 make g++ \
  && yarn install --frozen-lockfile \
  && apk del python3 make g++

FROM node:22-alpine AS build
WORKDIR /app
ENV HUSKY=0
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN yarn build \
  && yarn install --frozen-lockfile --production \
  && yarn cache clean

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
RUN mkdir -p src certs && chown -R node:node /app
COPY --chown=node:node infra/certs/rds-global-bundle.pem /app/certs/rds-global-bundle.pem
USER node
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/public ./public
COPY --chown=node:node package.json yarn.lock ./
EXPOSE 3002
CMD ["node", "dist/src/main.js"]
