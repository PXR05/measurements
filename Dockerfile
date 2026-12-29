FROM node:22-alpine AS ui
WORKDIR /ui
COPY internal/ui/package.json internal/ui/package-lock.json ./
RUN npm ci
COPY internal/ui/index.html internal/ui/tsconfig.json internal/ui/vite.config.ts ./
COPY internal/ui/public ./public
COPY internal/ui/src ./src
RUN npm run build

FROM golang:1.27-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY cmd ./cmd
COPY internal ./internal
COPY --from=ui /ui/assets ./internal/ui/assets
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/ ./cmd/seed ./cmd/server

FROM alpine:3.22
RUN apk add --no-cache ca-certificates && mkdir /data && chown 10001:10001 /data
COPY --from=build /out/ /
USER 10001:10001
EXPOSE 8080
CMD ["/server", "-addr", ":8080", "-db", "/data/measurements.sqlite"]
