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

# adding a unit tests for auth-service
test-auth:
	docker compose build auth-service
	docker compose run --rm --no-deps auth-service npm test

ps:
	docker compose ps

clean:
	docker compose down -v --rmi local

re: clean build db migrate up

.PHONY: all build db migrate up down logs ps clean re