FROM golang:1.27.5-alpine3.24 AS build

WORKDIR /src

COPY apps/api/go.mod apps/api/go.sum ./
RUN go mod download

COPY apps/api/ ./
RUN CGO_ENABLED=0 GOOS=linux go build -o /out/cgn-api ./cmd/api \
    && CGO_ENABLED=0 GOOS=linux go build -o /out/cgn-migrate ./cmd/migrate \
    && CGO_ENABLED=0 GOOS=linux go build -o /out/cgn-seed ./cmd/seed \
    && CGO_ENABLED=0 GOOS=linux go build -o /out/cgn-admin ./cmd/cgn-admin \
    && CGO_ENABLED=0 GOOS=linux go build -o /out/cgn-games ./cmd/cgn-games

FROM alpine:3.24 AS runner

ENV DEPLOYMENT_ENV=production

RUN apk add --no-cache ca-certificates \
    && addgroup -S cgn \
    && adduser -S cgn -G cgn
USER cgn

COPY --from=build /out/cgn-api /usr/local/bin/cgn-api
COPY --from=build /out/cgn-migrate /usr/local/bin/cgn-migrate
COPY --from=build /out/cgn-seed /usr/local/bin/cgn-seed
COPY --from=build /out/cgn-admin /usr/local/bin/cgn-admin
COPY --from=build /out/cgn-games /usr/local/bin/cgn-games
COPY db/migrations /migrations
COPY data/schools_seed.csv /data/schools_seed.csv

EXPOSE 8080

CMD ["cgn-api"]
