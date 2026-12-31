# Build with go/ as the context. It replaces the Node API image at the switch;
# the legacy sync stays on its own Node image until cutover.
FROM --platform=$BUILDPLATFORM golang:1.26-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -ldflags="-w -s" -o /out/ ./cmd/...

FROM --platform=linux/amd64 alpine:3.23
RUN apk add --no-cache ca-certificates tzdata && adduser -D -u 10001 app
COPY --from=build /out/ /usr/local/bin/
USER app
# The code handles Thai time itself; TZ only affects how logs read.
ENV TZ=Asia/Bangkok NODE_ENV=production
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD wget -q --spider http://localhost:8080/legacy/health || exit 1
EXPOSE 8080
CMD ["server"]
