# 의존성만 이미지에 담는다. 소스는 compose가 폴더별로 연결하므로 node_modules 볼륨이 필요 없다
FROM node:24-alpine
WORKDIR /app
COPY package.json ./
RUN npm install --no-audit --no-fund && npm cache clean --force
COPY . .
CMD ["npm", "run", "dev"]
