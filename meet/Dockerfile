# Stage 1: background effects (blur / virtual backgrounds) bundled and served by Meet itself
FROM node:24-alpine AS effects
WORKDIR /fx
COPY effects/package.json ./
RUN npm install --no-audit --no-fund
COPY effects/entry.mjs effects/build.mjs ./
RUN node build.mjs /out \
 && wget -q -O /out/selfie_segmenter.tflite https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite \
 && test -s /out/selfie_segmenter.tflite

FROM node:24-alpine
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev
COPY server.js recstore.js assetver.js ./
COPY public ./public
COPY --from=effects /out ./public/vendor
ENV PORT=3000
EXPOSE 3000
CMD ["node", "server.js"]
