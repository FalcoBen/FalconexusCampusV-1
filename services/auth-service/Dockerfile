FROM node:24-bookworm-slim

ARG SERVICE_NAME
ARG SCHEMA_NAME=auth

RUN apt-get update -y \
    && apt-get install -y --no-install-recommends openssl \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /usr/src/services/${SERVICE_NAME}

COPY services/${SERVICE_NAME}/package*.json ./
RUN npm install

COPY prisma/schema/${SCHEMA_NAME} /usr/src/prisma/schema/${SCHEMA_NAME}

COPY services/${SERVICE_NAME}/ ./

# Generate the client in place. MIGRATE_URL is a build-time placeholder: the
# `prisma-client` generator only needs a datasource to read, not to connect.
RUN DATABASE_URL="postgresql://build:build@localhost:5432/app?schema=${SCHEMA_NAME}" \
    npx --no-install prisma generate --schema /usr/src/prisma/schema/${SCHEMA_NAME}/schema.prisma

RUN npm run build

EXPOSE 3333

CMD ["npm", "run", "start:prod"]