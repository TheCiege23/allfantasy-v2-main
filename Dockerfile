FROM node:22-alpine
WORKDIR /app
COPY scripts/commissioner-staging-cron.mjs ./
USER node
CMD ["node", "commissioner-staging-cron.mjs"]
