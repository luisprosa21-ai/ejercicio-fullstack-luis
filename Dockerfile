FROM node:20-slim

# fonts-dejavu-core: fuente de respaldo si falta assets/font.ttf, para que drawtext nunca rompa el render.
RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg fonts-dejavu-core \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY tsconfig.json brand*.json ./
COPY src ./src
COPY public ./public
COPY assets ./assets

ENV NODE_ENV=production
# Render free = 512 MB: limitamos el heap de Node para dejar margen a los procesos de FFmpeg.
ENV NODE_OPTIONS=--max-old-space-size=192

EXPOSE 3000
CMD ["node_modules/.bin/tsx", "src/server.ts"]
