# WaveBox build targets.
#   make build      -> web/dist + bin/wavebox (single static binary, frontend embedded)
#   make dev        -> Go backend on :8765 + Vite dev server on :5173 (proxying /api)
#   make test       -> Go tests + TypeScript typecheck

BINARY   ?= bin/wavebox
VERSION  ?= $(shell git describe --tags --always --dirty 2>/dev/null || echo dev)
LDFLAGS  := -s -w -X main.version=$(VERSION)
GO       ?= go
NPM      ?= npm

export CGO_ENABLED = 0

.PHONY: all build build-web build-go build-android-arm64 dev dev-go dev-web test test-go typecheck web-deps run clean

all: build

build: build-web build-go

web-deps:
	@if [ ! -d web/node_modules ]; then cd web && $(NPM) install --no-audit --no-fund; fi

build-web: web-deps
	cd web && $(NPM) run build

build-go:
	@mkdir -p $(dir $(BINARY))
	$(GO) build -trimpath -ldflags "$(LDFLAGS)" -o $(BINARY) ./cmd/wavebox
	@echo "built $(BINARY) ($(VERSION))"

# Cross-compile for Android/Termux from a desktop machine.
build-android-arm64: build-web
	@mkdir -p bin
	GOOS=android GOARCH=arm64 $(GO) build -trimpath -ldflags "$(LDFLAGS)" -o bin/wavebox-android-arm64 ./cmd/wavebox

run: build
	./$(BINARY)

# Run backend and Vite together; Ctrl+C stops both.
dev: web-deps
	@trap 'kill 0' INT TERM EXIT; \
	$(GO) run ./cmd/wavebox & \
	(cd web && $(NPM) run dev) & \
	wait

dev-go:
	$(GO) run ./cmd/wavebox

dev-web: web-deps
	cd web && $(NPM) run dev

test: test-go typecheck

test-go:
	$(GO) vet ./...
	$(GO) test ./...

typecheck: web-deps
	cd web && npx tsc --noEmit

clean:
	rm -rf bin
	find web/dist -mindepth 1 ! -name .gitkeep -exec rm -rf {} +
