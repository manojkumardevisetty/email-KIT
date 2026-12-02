FROM node:20-alpine
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev
COPY server.js nextcloud.js brands.js admin.js ./
COPY public ./public
ENV PORT=3000
EXPOSE 3000
RUN mkdir -p /data && chown node:node /data
VOLUME /data
USER node
CMD ["node", "server.js"]
