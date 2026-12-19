# Безопасность PSTN Analytics

Модель безопасности, аутентификация API, управление секретами и рекомендации по hardening в production.

---

## Принцип: perimeter-first

Приложение **не реализует** web-сессии, логин/пароль или RBAC. Защита рассчитана на размещение **за reverse proxy** (NGINX Proxy Manager) с:

- TLS (Let's Encrypt)
- Access List / Basic Auth / IP whitelist
- Rate limiting на прокси **и** in-app (см. ниже)

```mermaid
flowchart TB
  subgraph perimeter [Периметр]
    npm[NPM Access List + SSL + rate limits]
  end
  subgraph app_layer [Приложение]
    internal[Internal API без auth]
    lookup[External lookup API Bearer key]
    rl[In-app rate limit middleware]
  end
  npm --> internal
  npm --> lookup
  internal --> rl
  lookup --> rl
```

---

## Что защищено и чем

| Компонент | Защита | Примечание |
|-----------|--------|------------|
| UI `/ranges` | NPM Access List | Нет in-app auth |
| Internal API (`/api/ranges`, `/api/summary`, `/api/export`, `/api/import`, `/api/datasets`, `/api/v1/lookup/examples`) | NPM | Полный доступ к данным при обходе периметра |
| External lookup (`/api/v1/lookup`, `/api/v1/lookup/search`, `/api/v1/lookup/by-inn`) | Bearer / `X-Api-Key` | Timing-safe compare |
| `DADATA_API_KEY` | Только сервер, не `NEXT_PUBLIC_` | В лог не пишутся ключ и тело ответа DaData |
| PostgreSQL | Docker internal network | Не публикуется в prod compose |
| Import API | NPM; `IMPORT_SECRET` опционален | Без secret импорт доступен на уровне приложения — защита периметром NPM |
| Secrets on disk | Volume `pstn_secrets`, chmod 600 | Ключ не в логах entrypoint |

---

## Internal API (без аутентификации в приложении)

Следующие endpoints **не проверяют** credentials на уровне приложения:

- `GET /api/ranges`, `/api/ranges/facets`, `/api/summary`, `/api/export/ranges`
- `GET /api/datasets`
- `POST /api/import`, `GET /api/import/status`
- `GET /api/v1/lookup/examples`, `/api/v1/lookup/config`
- `GET /api/health`

**Mitigation:** NPM Access List, VPN, bind app на `127.0.0.1:5555`, rate limits (NPM + in-app middleware).

---

## In-app rate limiting

Дополнение к NPM, не замена. Реализация: [`middleware.ts`](../middleware.ts), [`lib/api/rateLimit.ts`](../lib/api/rateLimit.ts). Лимит **per IP per process** (in-memory; сбрасывается при рестарте контейнера).

| Endpoint | Лимит по умолчанию | Env override |
|----------|-------------------|--------------|
| `POST /api/import` | 3 req / 10 min | `RATE_LIMIT_IMPORT=3/600000` |
| `GET /api/export/ranges` | 10 req / min | `RATE_LIMIT_EXPORT=10/60000` |
| `GET /api/ranges/facets` | 60 req / min | `RATE_LIMIT_FACETS=60/60000` |
| `/api/v1/lookup*` | 5000 req / min | `RATE_LIMIT_LOOKUP=5000/60000` |

Формат env: `maxRequests/windowMs`. При превышении: **429** + заголовок `Retry-After`, тело с `code: "RATE_LIMITED"` и русским `message` («Слишком много запросов. Повторите через N сек.»).

IP берётся из `X-Forwarded-For` (первый hop) или `X-Real-IP`.

---

## HTTP security headers

В [`next.config.ts`](../next.config.ts): `Content-Security-Policy`, `Strict-Transport-Security` (только production), плюс `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`.

---

## Health endpoint

`GET /api/health` в **production** возвращает минимальный JSON: `{ "status": "ok", "database": "ok" }` — без hostname и revision (снижение reconnaissance).

Verbose (`version`, `uptimeSec`, …): `HEALTH_VERBOSE=1` или `NODE_ENV !== production`.

Invalid filters на `/api/ranges` возвращают **400** (не silent fallback) — снижает риск некорректных запросов, но не заменяет auth.

---

## External lookup API

Endpoints:

- `GET /api/v1/lookup?phone=<10 digits>`
- `GET /api/v1/lookup/search?phone=<mask>&page=&pageSize=`
- `GET /api/v1/lookup/by-inn?inn=<10|12 digits>&page=&pageSize=`

### Аутентификация

Поддерживаются:

```http
Authorization: Bearer <EXTERNAL_API_KEY>
```

или

```http
X-Api-Key: <EXTERNAL_API_KEY>
```

Реализация: [`lib/api/externalApiAuth.ts`](../lib/api/externalApiAuth.ts)

- Сравнение ключа — **timing-safe** ([`lib/api/safeEqual.ts`](../lib/api/safeEqual.ts))
- При отсутствии `EXTERNAL_API_KEY` → **503** `SERVICE_UNAVAILABLE`
- Неверный ключ → **401** `UNAUTHORIZED`

### Ключ API

| Способ | Описание |
|--------|----------|
| Fixed env (рекомендуется) | `EXTERNAL_API_KEY=...` в `.env` / Portainer Environment — проброшен во все compose-файлы, имеет приоритет над volume и гарантирует константный ключ между деплоями |
| Auto-generate (fallback) | Если `EXTERNAL_API_KEY` не задан, генерируется при первом старте контейнера → `/app/.secrets/external_api_key` |
| Retrieval | `docker compose exec app cat /app/.secrets/external_api_key` (для auto-generate) |

Ключ **не** выводится в логи entrypoint (только путь к файлу).

### UI: curl-примеры

- `GET /api/v1/lookup/config` → `{ configured, baseUrl }` — **без** ключа
- `GET /api/v1/lookup/examples?phoneMask=...` → `{ exactCurl, searchCurl, byInnCurl, baseUrl }` — ключ встроен в готовые curl-строки (отдельного поля `apiKey` нет)

Доступ к `/examples` не защищён на уровне app — полагайтесь на NPM (внутренний периметр).

---

## Import API

`POST /api/import`, `GET /api/import/status`

### Модель аутентификации import

| Сценарий | Механизм / проверка | `IMPORT_SECRET` |
|----------|---------------------|-----------------|
| UI «Загрузить данные» (v0.3.27+) | Server Actions `startImportFromUi`, `getImportStatusFromUi` ([`app/actions/import.ts`](../app/actions/import.ts)) | Не нужен в браузере; работает одновременно с `IMPORT_SECRET` на app (защита периметром NPM) |
| External `POST /api/import` (`triggeredBy: manual`) | `checkImportAuthorization` | Если задан — требуется `X-Import-Secret`; если не задан — OK |
| Cron scheduler (`triggeredBy: cron`) | `requireImportSecret` | **Обязателен**; без secret cron всегда 401 |
| `GET /api/import/status` | `checkImportAuthorization` | Как external manual POST (`X-Import-Secret`, если secret задан) |

Реализация HTTP auth: [`lib/api/importAuth.ts`](../lib/api/importAuth.ts), timing-safe compare через [`lib/api/safeEqual.ts`](../lib/api/safeEqual.ts).

### Production (scheduler + UI)

Standard prod stack задаёт `IMPORT_SECRET` на **app** и **scheduler** (compose validation `:?`). С v0.3.27 кнопка «Загрузить данные» и опрос статуса в UI работают через Next.js Server Actions ([`app/actions/import.ts`](../app/actions/import.ts)), не передавая секрет в браузер, поэтому UI и cron scheduler работают одновременно без конфликтов.

`POST /api/import` и `GET /api/import/status` для внешних скриптов/curl и cron по-прежнему требуют заголовок `X-Import-Secret`. Подробнее: [import-and-datasets.md](import-and-datasets.md), [operations.md](operations.md#ui-import-и-import_secret).

### Diff snapshots и perimeter

Diff snapshots (`GET /api/datasets`, `?dataset=diff:<uuid>`) содержат исторические данные диапазонов. Защита — **тот же perimeter**, что для `/api/ranges` (NPM Access List). Отдельной auth на уровне app нет.

---

## Обработка ошибок

[`lib/api/errors.ts`](../lib/api/errors.ts):

- Production: `internalServerError()` **не** отдаёт `error.message` клиенту — generic fallback
- Development: детали ошибки в ответе для отладки
- Validation: `{ error: { code: "VALIDATION_ERROR", message, details: { issues } } }` — internal API: сообщения на русском ([`lib/api/errors.ts`](../lib/api/errors.ts), [`lib/api/mapApiError.ts`](../lib/api/mapApiError.ts))

Формат ошибок:

```json
{
  "error": {
    "code": "ERROR_CODE",
    "message": "Human-readable message",
    "details": {}
  }
}
```

External lookup API сохраняет англоязычные сообщения.

---

## Export: защита от formula injection

[`lib/export/sanitizeSpreadsheetCell.ts`](../lib/export/sanitizeSpreadsheetCell.ts) — префикс `'`` для ячеек, начинающихся с `=`, `+`, `-`, `@`, чтобы Excel/LibreOffice не интерпретировали данные как формулы.

---

## PostgreSQL

- Production compose: postgres **без** `ports:` — только internal network
- Dev `docker-compose.yml`: postgres на `127.0.0.1:5432` (не `0.0.0.0`)
- Пароли только через env, не в репозитории

---

## Зависимости и CI

- `npm run audit` → `npm audit --audit-level=high`
- CI ([`.github/workflows/ci.yml`](../.github/workflows/ci.yml)) падает на high/critical CVE
- Moderate advisories (esbuild dev, postcss, uuid/exceljs) — приняты, не блокируют CI

---

## Threat model (кратко)

| Угроза | Риск | Mitigation |
|--------|------|------------|
| Несанкционированный доступ к UI/API | Высокий | NPM Access List, VPN, localhost bind |
| Scraping lookup/export | Средний | In-app rate limits + NPM |
| Утечка EXTERNAL_API_KEY | Средний | Ключ в curl `/examples` **намеренно** (только за NPM); `/config` без ключа |
| DoS через import reload | Средний | In-app rate limit `/api/import`, advisory lock (один job) |
| SQL injection | Низкий | Drizzle parameterization, контролируемый `sql.raw` |
| Утечка stack trace в prod | Низкий | `internalServerError()` sanitization |
| Excel formula injection | Низкий | `sanitizeSpreadsheetCell` |
| Обход lookup auth | Низкий | Timing-safe key compare |

---

## Checklist production

- [ ] NPM: SSL + Access List на всех proxy hosts
- [ ] App слушает только `127.0.0.1:5555` или доступен только из docker-сети NPM
- [ ] Сильный `POSTGRES_PASSWORD`, не default
- [ ] `EXTERNAL_API_BASE_URL` задан для корректных curl-примеров
- [ ] Rate limits на NPM **и** проверка in-app 429 на export/lookup/import
- [ ] `IMPORT_SECRET` задан одинаково на **app** и **scheduler** (UI работает через Server Actions, cron и curl — через `X-Import-Secret`; см. [operations.md](operations.md#ui-import-и-import_secret))
- [ ] `/api/health` не exposed публично без необходимости
- [ ] Backup БД настроен ([operations.md](operations.md))
- [ ] Ключ lookup сохранён в password manager после первого deploy

---

## Связанные документы

- [import-and-datasets.md](import-and-datasets.md) — импорт, cron, diff snapshots (опорный документ)
- [deployment.md](deployment.md) — NPM, Portainer, env vars
- [npm.md](npm.md) — NGINX Proxy Manager
- [api-reference.md](api-reference.md) — endpoints и auth
- [operations.md](operations.md) — эксплуатация и troubleshooting
