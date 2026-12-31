FROM oven/bun:1.5.0 AS build
WORKDIR /shop
COPY package.json bun.lock ./
COPY project.inlang project.inlang
RUN bun install --frozen-lockfile
COPY . .
ARG RECHOP_STORE_ID
ARG RECHOP_API_URL=https://api.rechop.app
ARG SITE_URL
RUN test -n "$RECHOP_STORE_ID" || { echo "Set RECHOP_STORE_ID: docker build --build-arg RECHOP_STORE_ID=<your store id> ." >&2; exit 1; }
RUN bun run build

FROM gcr.io/distroless/cc-debian12:nonroot
WORKDIR /shop
COPY --from=build /shop/.furin/build/bun ./
ENV NODE_ENV=production PORT=4172
EXPOSE 4172
CMD ["./server"]
