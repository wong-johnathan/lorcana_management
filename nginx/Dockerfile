# The camera lab is built once into static assets, not downloaded per browser scan.
FROM python:3.12-slim AS artwork
WORKDIR /lab
COPY spikes/002-artwork-lab/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY spikes/002-artwork-lab/vendor.py ./
RUN python vendor.py
COPY spikes/002-artwork-lab/*.py ./
RUN --mount=type=cache,target=/lab/.cache python build.py --current
COPY spikes/002-artwork-lab/site/*.js spikes/002-artwork-lab/site/*.html spikes/002-artwork-lab/site/*.css ./site/

FROM node:22-alpine AS build

WORKDIR /app
COPY client/package.json client/package-lock.json* ./
RUN npm install
COPY client/ .
COPY --from=artwork /lab/site /spikes/002-artwork-lab/site
RUN REQUIRE_ARTWORK_LAB=1 npm run build && chmod -R a+rX dist

FROM nginx:alpine
COPY --from=build /app/dist /usr/share/nginx/html
COPY nginx/nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
