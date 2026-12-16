# Лёгкость

Планировщик питания и покупок: формирование меню на неделю с учётом предпочтений, бюджета, домашних запасов и выбранного магазина.

Production: https://legkost-psi.vercel.app/

## Текущая архитектура

- **Интерфейс:** HTML, CSS и JavaScript в каталоге public/.
- **Расчётное ядро:** Rust → WebAssembly; исходный код находится в src/, браузерные артефакты — в public/engine/.
- **API цен:** Vercel Function api/prices.js. Источники цен могут возвращать подтверждённые или расчётные значения; клиент должен учитывать источник и дату обновления.
- **Авторизация:** Neon Auth через @neon/auth. Браузер получает сессию и access token; сервер проверяет JWT по JWKS с помощью jose.
- **База данных:** Neon PostgreSQL через @neondatabase/serverless. Подключение DATABASE_URL используется только серверными функциями.
- **Состояние интерфейса:** localStorage (ключ legkost:v1) используется как локальная копия; авторизованные данные синхронизируются с Neon через api/account.js.

## Синхронизация аккаунта

GET /api/account возвращает профиль, настройки, домашние запасы, актуальный план, список покупок и снимок состояния приложения.

PUT /api/account сохраняет профиль и настройки, снимок приложения, выбор продуктов из квиза, недельный план, блюда и позиции списка покупок. Запрос требует заголовок Authorization: Bearer <access-token>; идентификатор владельца берётся из проверенного JWT, а не из тела запроса.

Снимок user_app_state помогает восстановить состояние интерфейса на другом устройстве. Дополнительно данные плана, блюд, запасов и покупок хранятся в нормализованных таблицах. Запросы выполняются от имени текущего пользователя, транзакционно.

Текущая синхронизация домашних запасов сохраняет выбор из квиза. Управление точным количеством, сроком годности, местом хранения и полноценное редактирование запасов относится к отдельной последующей доработке.

## Структура Neon

Схема прикладных данных расположена в public; системная схема neon_auth принадлежит Neon Auth и не изменяется миграциями приложения.

Основные таблицы:

| Область | Таблицы |
| --- | --- |
| Сети и магазины | store_chains, store_locations |
| Каталог и цены | product_categories, products, store_products, price_observations |
| Рецепты | recipes, recipe_ingredients, recipe_steps |
| Профиль и настройки | user_profiles, user_preferences |
| Домашние запасы | pantry_items |
| План питания | weekly_plans, planned_meals |
| Покупки | shopping_lists, shopping_list_items |
| Состояние приложения | user_app_state |
| Подписки | subscription_plans, user_subscriptions |
| Учёт миграций | schema_migrations |

Миграции выполняются последовательно:

- db/migrations/0001_app_schema.sql — основная прикладная схема и начальные записи.
- db/migrations/0002_user_app_state.sql — облачное сохранение состояния интерфейса.

Обе миграции применены к основной базе Neon neondb проекта jolly-silence-54038842. Системная схема neon_auth сохранена. Повторный запуск миграций безопасен по структуре IF NOT EXISTS и ON CONFLICT; перед новыми изменениями всё равно нужно проверять текущую схему.

Начальные записи сети магазинов в текущей схеме шире целевого списка. На этапе торговых сетей набор будет приведён к согласованным сетям продукта: Магнит, Пятёрочка, Перекрёсток, Лента, Ашан и Чижик.

## Локальная разработка

Требуется Node.js 20 или новее.

    npm install
    npm run build
    npm run dev
    npm test

Для полной пересборки WebAssembly также нужны Rust toolchain с целью wasm32-unknown-unknown и совместимый wasm-bindgen.

LEGKOST_PREBUILT=1 заставляет скрипт сборки использовать уже закоммиченный WASM-артефакт. При LEGKOST_STRICT=1 ошибка сборки Rust не должна маскироваться переходом на предварительно собранный артефакт.

## Переменные окружения

Для локальной разработки скопируйте .env.example в .env и заполните значения. Реальные файлы окружения игнорируются Git.

- DATABASE_URL — строка подключения к Neon PostgreSQL; используется только сервером.
- NEON_AUTH_BASE_URL — публичный базовый URL Neon Auth; используется сборкой для создания браузерного runtime-конфига и сервером для проверки issuer.
- NEON_AUTH_JWKS_URL — URL набора публичных ключей Neon Auth для проверки JWT на сервере.

Не помещайте пароли, токены или строку подключения в public/, клиентский JavaScript, Git или публичные переменные сборки.

## Проверки и публикация

GitHub Actions выполняет npm test и сборку статического приложения с предварительно собранным WASM. Vercel публикует проект из GitHub.

Для текущего рабочего процесса проверенные изменения публикуются на основном Production-домене, чтобы проверять их и в другом браузере: https://legkost-psi.vercel.app/. Перед публикацией должны пройти проверки GitHub Actions и сборка Vercel.

## Что уже подтверждено

- В основной базе есть 19 прикладных таблиц и 2 записи в schema_migrations.
- Neon Auth подключён; пользователь подтвердил успешный вход в аккаунт из другого браузера.
- Сохранение и восстановление состояния аккаунта реализовано через серверный API и снимок user_app_state.
- Нормализованное хранение плана, блюд, покупок и выборов из квиза подключено.
- Текущий CI проходит; последний проверенный Production deployment имеет статус READY.

## Известные ограничения и следующие этапы

- Каталог продуктов ещё не является полным фактическим каталогом торговых сетей: отсутствует полноценная база брендов, GTIN/штрихкодов, изображений и упаковок.
- Набор сетей, источники реальных цен и сопоставление эквивалентных упаковок предстоит довести до целевой модели.
- Управление точными домашними запасами, история операций и разрешение конфликтов редактирования между несколькими одновременно открытыми устройствами требуют дальнейшей реализации.
- Подписка Plus (299 ₽/мес., пробный период 7 дней) подготовлена в схеме; полноценные платежи ещё не подключены.

Дальнейшая последовательность разработки соответствует утверждённому плану: завершение архитектуры и БД Neon → шесть торговых сетей → каталог товаров → города и магазины → реальные цены → движок меню и последующие пользовательские экраны.

## Шесть торговых сетей (этап 2)

В выборе магазина и сравнении корзины используются только согласованные сети: Магнит, Пятёрочка, Перекрёсток, Лента, Ашан и Чижик. Их идентификаторы, названия, фирменные цвета и официальные сайты синхронизированы между Rust/WASM, API цен и таблицей public.store_chains.

Ранее добавленные сети не удаляются из базы: их строки выключены через is_enabled=false, чтобы сохранить исторические ссылки и внешние ключи. При восстановлении старого аккаунта выбор удалённой из интерфейса сети автоматически переводится на Магнит.

Наличие сети в списке не означает, что её цены уже подключены. На текущем этапе рабочий адаптер включён только там, где он есть; для остальных источников пока явно указан статус model_only. Подтверждение реальных цен и наличие конкретного магазина — последующие этапы каталога, географии и цен.

## Каталог товаров (этап 3 — основа)

Миграция 0004 добавляет в Neon 58 канонических ингредиентов из действующего Rust/WASM-движка и четыре категории. Это справочник ингредиентов для сопоставления рецептов с конкретными SKU; он не выдаётся за каталог брендированных упаковок.

GET /api/catalog — публичный read-only интерфейс каталога. Поддерживает поиск q, ограничение limit и фильтр store по шести активным сетям. В выдачу входят канонические ингредиенты, фактические SKU-варианты из store_products и последняя запись цены, если они уже импортированы.

На момент начального наполнения store_products и price_observations остаются пустыми. Бренд, GTIN/штрихкод, фото, точная фасовка и цены записываются только после получения проверяемой карточки товара из источника сети. Модельные цены движка не копируются в таблицу фактических цен.

### First verified store SKUs

Migration 0005 adds six milk variants, one per active chain, with retailer/partner listing IDs, package volumes, brands, product URLs and available images. GTIN remains NULL where the public product page does not disclose a barcode. No price observations are inserted; stage 5 owns price collection. The Auchan item was discovered via Kuper's Auchan assortment and is explicitly tagged as partner-catalog provenance.

Раздел «Цены» подгружает карточки из GET /api/catalog для выбранной сети. При раскрытии ингредиента показываются найденные варианты SKU с брендом, фасовкой, изображением и прямой ссылкой на источник. Фактическая цена показывается только при наличии записи price_observations; без неё интерфейс явно пишет, что цена не загружена.

Migration 0006 adds egg SKU cards from five active retail/partner catalogues and retains one Chizhik partner listing as inactive pending availability verification. Retailer external article IDs and pack counts are stored. Unknown GTINs and all price observations remain NULL/absent.

Migration 0007 adds five sourced chicken breast listings: one each from Magnit, Pyaterochka, Perekrestok, Lenta, and Chizhik via Kuper. Product IDs, brands where disclosed, pack weights and source links are stored. No GTIN or price observation is fabricated; variable-weight and partner catalogue provenance are recorded in attributes.

### Store selector brand marks

The quiz store selector uses a single-column vertical list. Each full-width button has a fixed rectangular logo frame with a local SVG brand mark and the full retailer name; the selected state checkmark sits at the right and does not overlap the text. Assets are shipped from public/logos/ so they do not depend on third-party image hosts.

### Product cards, prices and alternatives

GET /api/catalog now returns the current selected network's SKU cards plus same-canonical-product alternatives from the other enabled networks. The Prices screen renders product photos, brand, package size, retailer, product link and price only when it comes from a recent price observation or the live price adapter. Live prices are matched to a store SKU by name before attaching the price; a search result that does not match is shown as a separate live offer instead of being assigned to another brand's image.

If an item is unavailable or not listed in the selected network, the screen shows equivalent catalogue variants for the same canonical ingredient from other enabled networks and names the retailer. It does not silently substitute a different ingredient.

The current live Magnit adapter is bound to the official test store code 992301 in Krasnodar (ul. Dzerzhinsky, 42). This temporary price location is visible in the UI. City and branch selection will replace this fixed adapter context at stage 4. Other chains without an active live adapter show an explicit no-price state; model estimates are never displayed as shelf prices.

Migration 0009 adds a short-lived official_import price observation for Magnit's exact 1 kg chicken-fillets SKU at the configured Krasnodar branch. The observation expires after 12 hours; the catalogue API returns valid_until and the UI warns when an imported price has expired. The Magnit live search filter excludes the separate 1.1 kg Fermer Product offer, whose product page marked it unavailable at this branch.

Migration 0010 adds three more official Magnit SKUs at branch 992301: 2 kg potatoes, 800 g buckwheat and 1 kg bananas. Images, article IDs, package sizes and official links are saved. Current product-page prices are recorded as short-lived official_import observations for 12 hours; expired prices are marked stale by the UI.

Migration 0011 adds five official Magnit SKUs at branch 992301: onions (700 g), carrots (700 g), beetroot (600 g), tomatoes (500 g) and National Krasnodar white round-grain rice (900 g). Each record includes its source image, product article, package quantity and a verified official price observation with a 12-hour validity window. The separate 800 g rice item remains inactive/unselected at this branch when the official page marks it out of stock.
