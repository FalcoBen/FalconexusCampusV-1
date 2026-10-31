all: db build up migrate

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
	echo "==> starting PostgreSQL container";
	docker compose up -d --wait postgres;

migrate: 
	npm install
	shared/database/auto_migration.sh

clean:
	docker compose down -v --rmi local

re: clean build up

.PHONY: all build up down logs ps clean re