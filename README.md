# PSTN Analytics

Веб-сервис аналитики телефонного плана нумерации Российской Федерации на основе открытых CSV Минцифры и реестра операторов OPR (УВр Антифрод).

В интерфейсе заголовок страницы — **«Телефонная нумерация России»**; имя продукта в репозитории, Docker и документации — **PSTN Analytics**.

## О проекте

Разработано оператором телефонной связи для бизнеса [Finenumbers](https://finenumbers.com).  
По всем вопросам: [apps@finenumbers.com](mailto:apps@finenumbers.com)

**Репозиторий:** https://github.com/finenumbers/pstn

**Стек:** Next.js 15, React 19, TypeScript, PostgreSQL 16, Drizzle ORM, TanStack Table/Query, shadcn/ui, Tailwind CSS 4.

---

## Архитектура

```mermaid
flowchart LR
  user[Пользователь / API-клиент]
  npm[NGINX Proxy Manager]
  app[finenumbers-pstn-app :5555]
  sched[finenumbers-pstn-scheduler cron]
  pg[(PostgreSQL)]

  user --> npm
  npm --> app
  sched --> app
  app --> pg
```

В production compose (`docker-compose.prod.yml`, Portainer) к postgres и app добавляется **scheduler** — ежедневный cron-импорт в 18:00 MSK. Локальные compose — только postgres + app.

Compose-стек проекта **не включает** NPM, Portainer и SSL — они настраиваются отдельно.

В production приложение рассчитано на работу **за reverse proxy** (NGINX Proxy Manager). Встроенной авторизации (логин/пароль, сессии) **нет** — доступ к UI и internal API защищается на периметре (Access List, Basic Auth, VPN). Подробнее: [docs/security.md](docs/security.md).

| Compose-файл | Назначение |
|--------------|------------|
| [docker-compose.dev.yml](docker-compose.dev.yml) | Локально: только PostgreSQL; Next.js на хосте |
| [docker-compose.yml](docker-compose.yml) | Локально: полный стек (PG + app) |
| [docker-compose.prod.yml](docker-compose.prod.yml) | Production через CLI и `.env` |
| [docker-compose.portainer.yml](docker-compose.portainer.yml) | Production через Portainer (образ GHCR, Pull and redeploy) |

---

## Документация

Полный индекс: **[docs/README.md](docs/README.md)** · история релизов: **[CHANGELOG.md](CHANGELOG.md)**

| Раздел | Содержание |
|--------|------------|
| [docs/import-and-datasets.md](docs/import-and-datasets.md) | **Импорт, cron, diff snapshots** — опорный документ |
| [docs/deployment.md](docs/deployment.md) | Деплой: dev, Docker, VPS, Portainer, переменные окружения |
| [docs/npm.md](docs/npm.md) | **NGINX Proxy Manager:** сценарии, Forward, 502, SSL, чеклист |
| [docs/security.md](docs/security.md) | Модель безопасности, секреты, заголовки, threat model |
| [docs/user-guide.md](docs/user-guide.md) | UI `/ranges`: фильтры, импорт, экспорт, KPI |
| [docs/api-reference.md](docs/api-reference.md) | HTTP API: endpoints, auth, лимиты, примеры |
| [docs/operations.md](docs/operations.md) | Эксплуатация: backup, обновление, troubleshooting |

Шаблоны переменных: [.env.example](.env.example), [.env.production.example](.env.production.example), [portainer.env.example](portainer.env.example).

---

## Quick start

### Локальная разработка

```bash
cp .env.example .env
npm run docker:dev-db    # PostgreSQL в Docker
npm install
npm run db:migrate
npm run dev              # http://localhost:5555/ranges
```

> **Миграции БД:** в production и CI используйте только `npm run db:migrate` (SQL в `packages/db/migrations/`).
> `npm run db:push` (drizzle-kit push) — только для локальных эксперiments; **не** применяйте на prod.

### Docker Desktop (полный стек)

```bash
docker compose up -d --build
# http://localhost:5555/ranges → «Загрузить данные»
```

### Production (VPS)

Рекомендуемые ресурсы: **4 GB RAM**, **20–50 GB** диск, Ubuntu 22.04/24.04 или Debian 12.

```bash
git clone https://github.com/finenumbers/pstn.git /opt/pstn && cd /opt/pstn
cp .env.production.example .env   # задайте пароли
./scripts/deploy.sh
curl http://127.0.0.1:5555/api/health
```

Далее: NPM → SSL → Access List → первая загрузка данных. Portainer: stack из Git, compose `docker-compose.portainer.yml`, обновление — **Pull and redeploy** после CI/GHCR. Пошагово: [docs/deployment.md](docs/deployment.md), [infra/portainer/README.md](infra/portainer/README.md).

---

## Основные команды

```bash
npm run docker:up          # build + start (docker-compose.yml)
npm run docker:prod        # production compose
npm run docker:portainer   # Portainer compose локально
npm test                   # unit/integration tests
npm run audit              # npm audit --audit-level=high
```

---

## Данные

Источник — четыре CSV с [opendata.digital.gov.ru](https://opendata.digital.gov.ru). Колонка **«Территория ГАР»** хранится 1:1 из CSV. Колонка **«Регион»** читается и не сохраняется.

| Режим | Описание |
|-------|----------|
| **Ручной import** | UI «Загрузить данные» или `POST /api/import` |
| **Автоimport (production)** | Cron `finenumbers-pstn-scheduler` — ежедневно 18:00 MSK; требует `IMPORT_SECRET` |
| **Skip** | При неизменных CSV (SHA256) job `skipped`, production не меняется |
| **Diff snapshots** | После import с изменениями — просмотр расхождений в UI (`?dataset=diff:<uuid>`) |

Реестр OPR для колонки «УВр Антифрод» встроен в образ (`data/opr/`) и загружается автоматически.

**Подробно:** [docs/import-and-datasets.md](docs/import-and-datasets.md) · эксплуатация: [docs/operations.md](docs/operations.md)
