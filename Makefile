.PHONY: help dev web agent test test-backend test-agent e2e screenshots seed docker validate-clients

help:
	@echo "make test           backend (pytest) + agent (go test)"
	@echo "make web            build the web UI into frontend/dist"
	@echo "make agent          build static agent binaries into agent/dist"
	@echo "make dev            run the panel on :8000 with demo data (needs 'make web' first)"
	@echo "make e2e            end-to-end test with real xray + hysteria binaries (XRAY=… HYSTERIA=…)"
	@echo "make screenshots    capture UI screenshots into docs/screenshots (panel must be running)"
	@echo "make docker         docker compose build"

test: test-backend test-agent

test-backend:
	cd backend && python -m pytest -q

test-agent:
	cd agent && go vet ./... && go test ./...

web:
	cd frontend && npm ci && npm run build

agent:
	cd agent && mkdir -p dist && \
	CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -ldflags "-s -w" -o dist/nodehub-agent-linux-amd64 . && \
	CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go build -trimpath -ldflags "-s -w" -o dist/nodehub-agent-linux-arm64 .

seed:
	cd backend && NODEHUB_DATA_DIR=../data-dev python -m nodehub.seed --reset

dev: seed
	cd backend && NODEHUB_DATA_DIR=../data-dev NODEHUB_ADMIN_PASSWORD=demo-admin NODEHUB_STATIC_DIR=../frontend/dist \
	  NODEHUB_AGENT_DIST_DIR=../agent/dist python -m uvicorn nodehub.main:app --reload --port 8000

e2e: agent
	AGENT=agent/dist/nodehub-agent-linux-$$(go env GOARCH) python scripts/e2e_local.py

screenshots:
	NODEHUB_URL=http://127.0.0.1:8000 NODEHUB_ADMIN_PASSWORD=demo-admin python scripts/screenshots.py

validate-clients:
	bash scripts/validate_clients.sh

docker:
	docker compose build
