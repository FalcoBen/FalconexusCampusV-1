all: build up

build:
	docker compose build

up:
	docker compose up -d

down:
	docker compose down

logs:
	docker compose logs -f

ps:
	docker compose ps

db:
	@if docker info >/dev/null 2>&1; then \
		echo "==> starting PostgreSQL container"; \
		docker compose up -d --wait postgres; \
	else \
		echo "==> Docker unavailable: expecting PostgreSQL on localhost:5432"; \
	fi
	npm install --no-audit --no-fund
	shared/database/auto_migration.sh

clean:
	docker compose down -v --rmi local

re: clean build up

.PHONY: all build up down logs ps clean re