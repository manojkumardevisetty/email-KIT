FROM node:24-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY *.js ./
COPY public ./public
ENV PORT=3000
EXPOSE 3000
# fonts for the link preview cards (Latin and Arabic company names)
RUN apk add --no-cache fontconfig font-inter font-noto font-noto-arabic
RUN mkdir -p /data /imports && chown node:node /data /imports
VOLUME /data
USER node
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 CMD wget -qO- http://127.0.0.1:3000/healthz >/dev/null || exit 1
CMD ["node", "server.js"]
