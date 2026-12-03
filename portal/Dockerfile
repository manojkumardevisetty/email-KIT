FROM node:20-alpine
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev
COPY *.js ./
COPY public ./public
ENV PORT=3000
EXPOSE 3000
RUN mkdir -p /data /imports && chown node:node /data /imports
VOLUME /data
USER node
CMD ["node", "server.js"]
