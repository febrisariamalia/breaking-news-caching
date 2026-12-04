FROM node:18-alpine
WORKDIR /usr/src/app
COPY package.json ./
RUN npm install --production
COPY index.js ./
EXPOSE 5000
CMD ["node", "index.js"]