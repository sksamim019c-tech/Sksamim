FROM node:22-alpine
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build && npm prune --omit=dev

ENV NODE_ENV=production
ENV PORT=4100
ENV ADMIN_DATA_DIR=/app/.data
ENV ADMIN_DB_PATH=/app/.data/super-admin.db

EXPOSE 4100
CMD ["node", "server/index.ts"]
