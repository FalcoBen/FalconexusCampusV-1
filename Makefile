all: .env build up

.env:
	@if [ ! -f .env ]; then cp .env.example .env && echo "Created .env from .env.example"; fi

build: .env
	docker compose build

db: .env
	docker compose up postgres -d --wait

migrate: .env
	docker compose run --rm migrate

migrate-force: .env
	FORCE_MIGRATE=1 docker compose run --rm migrate

up: .env
	docker compose up -d --wait

down: .env
	docker compose down

logs: .env
	docker compose logs -f

ps: .env
	docker compose ps

clean: .env
	docker compose down -v --rmi local

fclean: .env
	-docker compose down -v --rmi all --remove-orphans
	@if [ -n "$$(docker ps -aq)" ]; then docker rm -f $$(docker ps -aq); fi
	@if [ -n "$$(docker volume ls -q)" ]; then docker volume rm $$(docker volume ls -q); fi
	docker system prune -a --volumes -f
	docker builder prune -a -f

re: clean build up

.PHONY: all build db migrate migrate-force up down logs ps clean fclean re
