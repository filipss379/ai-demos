# Loads .env, then .env.local (if present): later files override earlier ones.
ENV_FILES := --env-file .env $(if $(wildcard .env.local),--env-file .env.local)
COMPOSE   := docker compose $(ENV_FILES)

.DEFAULT_GOAL := help
.PHONY: help env up down restart build rebuild logs ps clean db-shell \
        migration-generate migration-create migration-revert install

help: ## Show available targets
	@grep -E '^[a-zA-Z_-]+:.*?## ' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-20s\033[0m %s\n", $$1, $$2}'

env: ## Create .env from .env.example if missing
	@test -f .env || (cp .env.example .env && echo "Created .env from .env.example")

up: env ## Start db, backend and ui in the background
	$(COMPOSE) up -d
	@echo "UI:  http://localhost:$$(grep -h '^UI_HOST_PORT=' .env .env.local 2>/dev/null | tail -1 | cut -d= -f2)"
	@echo "API: http://localhost:$$(grep -h '^API_HOST_PORT=' .env .env.local 2>/dev/null | tail -1 | cut -d= -f2)/api/health"

down: ## Stop and remove containers (keeps the database volume)
	$(COMPOSE) down

restart: ## Restart all containers (or SERVICE=backend)
	$(COMPOSE) restart $(SERVICE)

build: env ## Build images (or SERVICE=ui)
	$(COMPOSE) build $(SERVICE)

rebuild: env ## Rebuild images without cache and recreate containers (or SERVICE=backend)
	$(COMPOSE) build --no-cache $(SERVICE)
	$(COMPOSE) up -d --force-recreate --renew-anon-volumes $(SERVICE)

logs: ## Follow logs (or SERVICE=backend)
	$(COMPOSE) logs -f $(SERVICE)

ps: ## List containers
	$(COMPOSE) ps

clean: ## Stop containers and DELETE the database volume
	$(COMPOSE) down -v --remove-orphans

db-shell: ## Open psql in the db container
	$(COMPOSE) exec db sh -c 'psql -U "$$POSTGRES_USER" -d "$$POSTGRES_DB"'

migration-generate: ## Generate a migration from entity changes: make migration-generate NAME=AddFoo
	@test -n "$(NAME)" || (echo "Usage: make migration-generate NAME=AddFoo" && exit 1)
	$(COMPOSE) exec backend npm run migration:generate -- src/database/migrations/$(NAME)

migration-create: ## Create an empty migration: make migration-create NAME=SeedFoo
	@test -n "$(NAME)" || (echo "Usage: make migration-create NAME=SeedFoo" && exit 1)
	$(COMPOSE) exec backend npm run migration:create -- src/database/migrations/$(NAME)

migration-revert: ## Revert the last migration
	$(COMPOSE) exec backend npm run migration:revert

install: ## npm ci in ui and backend locally (for IDE type checking)
	cd src/ui && npm ci
	cd src/backend && npm ci
