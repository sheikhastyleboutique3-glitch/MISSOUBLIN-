FROM node:26-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY tsconfig.json vite.config.ts index.html shop.html merchant.html driver.html ./
COPY public ./public
COPY src ./src
RUN npm run build

FROM nginx:1.31-alpine
# REAL_IP_FROM: address of the HTTPS proxy allowed to pass the client address. The default, 192.0.2.1, is a reserved documentation address (RFC 5737) that no real proxy has, so nobody is trusted.
ENV NGINX_PORT=8080 API_UPSTREAM=api:3000 REAL_IP_FROM=192.0.2.1
COPY default.conf.template /etc/nginx/templates/default.conf.template
COPY assetlinks.sh /docker-entrypoint.d/40-assetlinks.sh
RUN chmod 755 /docker-entrypoint.d/40-assetlinks.sh
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=3s --start-period=10s --retries=5 CMD wget -q -O /dev/null "http://127.0.0.1:${NGINX_PORT}/" || exit 1
