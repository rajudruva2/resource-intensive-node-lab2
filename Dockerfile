FROM node:22-alpine
WORKDIR /app
COPY app/package*.json ./
RUN npm install --omit=dev
COPY app/ ./
ENV PORT=3000
EXPOSE 3000
CMD ["node", "server.js"]
