all: build db migrate up

build:
	docker compose build

db:
	docker compose up postgres -d --wait

migrate:
	shared/database/auto_migration.sh

up:
	docker compose up -d

down:
	docker compose down

logs:
	docker compose logs -f

ps:
	docker compose ps

clean:
	docker compose down -v --rmi local

re: clean all

.PHONY: all build db migrate up down logs ps clean re