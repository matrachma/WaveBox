.PHONY: build-web build-go build dev test clean
GO ?= go
NPM ?= npm

build-web:
	cd web && $(NPM) ci --ignore-scripts 2>/dev/null || $(NPM) install --ignore-scripts
	cd web && $(NPM) run build
	rm -rf cmd/wavebox/webdist
	mkdir -p cmd/wavebox/webdist
	cp -R web/dist/* cmd/wavebox/webdist/

build-go:
	CGO_ENABLED=0 $(GO) build -trimpath -o wavebox ./cmd/wavebox

build: build-web build-go

dev:
	@echo "Backend: WAVEBOX_MUSIC_DIRS=$$HOME/storage/music CGO_ENABLED=0 $(GO) run ./cmd/wavebox &"
	@echo "Frontend (proxies /api to :8765): cd web && $(NPM) run dev"
	@CGO_ENABLED=0 $(GO) run ./cmd/wavebox

test:
	CGO_ENABLED=0 $(GO) test ./...
	cd web && $(NPM) run typecheck

clean:
	rm -rf web/dist cmd/wavebox/webdist/assets wavebox
	mkdir -p cmd/wavebox/webdist
	printf '<!doctype html><title>WaveBox dev placeholder — run make build-web</title>\n' > cmd/wavebox/webdist/index.html
