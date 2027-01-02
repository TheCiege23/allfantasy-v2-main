FROM node:24-bookworm-slim
RUN apt-get update && apt-get install --no-install-recommends -y ffmpeg libgomp1 fonts-dejavu-core ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /srv
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund && npm cache clean --force
COPY models.json hydrate.mjs ./
RUN node hydrate.mjs
COPY worker.mjs ocr.mjs server.mjs smoke.mjs ./
USER node
ENV OMP_NUM_THREADS=1
RUN node smoke.mjs
EXPOSE 8080
CMD ["node", "server.mjs"]
