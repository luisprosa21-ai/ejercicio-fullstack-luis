# --- Etapa 1: bundle de Remotion precompilado y visor del editor (webpack necesita devDependencies; en caliente cuesta ~640 MB)
FROM node:20-slim AS remotion-bundle
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json ./
COPY remotion ./remotion
RUN npm run remotion:bundle
# Visor del editor (@remotion/player): comparte las plantillas de remotion/ y las reglas puras de src/.
COPY src ./src
COPY preview ./preview
COPY scripts ./scripts
RUN npm run preview:build

# --- Etapa 2: imagen de ejecución
FROM node:20-slim

# WITH_REMOTION=false (por defecto): imagen ligera para Render free (512 MB) con el motor FFmpeg.
# WITH_REMOTION=true: añade las librerías de Chrome Headless Shell y usa Remotion (requiere ≥ 2 GB de RAM).
ARG WITH_REMOTION=false

# fonts-dejavu-core: fuente de respaldo si falta assets/font.ttf, para que drawtext nunca rompa el render.
RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg fonts-dejavu-core \
  && if [ "$WITH_REMOTION" = "true" ]; then \
       apt-get install -y --no-install-recommends \
         libnss3 libdbus-1-3 libatk1.0-0 libgbm1 libasound2 libxrandr2 libxkbcommon0 libxfixes3 \
         libxcomposite1 libxdamage1 libatk-bridge2.0-0 libpango-1.0-0 libcairo2 libcups2; \
     fi \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
RUN if [ "$WITH_REMOTION" = "true" ]; then node -e "require('@remotion/renderer').ensureBrowser().then(() => console.log('Chrome Headless Shell listo'))"; fi

COPY tsconfig.json brand*.json ./
COPY src ./src
COPY remotion ./remotion
COPY public ./public
COPY assets ./assets
COPY --from=remotion-bundle /app/build/remotion-bundle ./build/remotion-bundle
COPY --from=remotion-bundle /app/public/preview ./public/preview

ENV NODE_ENV=production
# Con Remotion se marca la imagen con .env (RENDER_ENGINE=remotion) y el arranque da más heap a Node.
RUN if [ "$WITH_REMOTION" = "true" ]; then echo "RENDER_ENGINE=remotion" > .env; fi

EXPOSE 3000
# Render free = 512 MB: sin Remotion se limita el heap de Node a 192 MB para dejar margen a FFmpeg.
CMD ["sh", "-c", "if grep -q '^RENDER_ENGINE=remotion' .env 2>/dev/null; then export NODE_OPTIONS=--max-old-space-size=1024; else export NODE_OPTIONS=--max-old-space-size=192; fi; exec node_modules/.bin/tsx src/server.ts"]
