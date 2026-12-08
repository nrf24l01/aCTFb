# aCTFb — Module-first redesign pack

**Дата:** 2026-12-07. **Назначение:** передать coding-агенту в существующем репозитории aCTFb. Спецификации написаны на английском для однозначных инженерных требований; этот README — на русском.

## Зафиксированное направление

- Module — основное место работы ученика на протяжении занятия; Board — контекст курса или соревнования, а не обязательный dashboard.
- В модуле все доступные задачи группируются по категориям (SQLi, SSTI, XSS и т. п.). Категория не является отдельной страницей.
- Обучение и соревнования — единый UX, различия определяются реальными возможностями и политиками board/module.
- Industrial — тема по умолчанию, архитектура тем сменяемая, без hardcoded цветов в feature-компонентах.
- CTFd — функциональный референс challenge board; rCTF — главный референс scoreboard.
- Специализированные рабочие пространства для разных форматов и компонентов проверки; не универсальная CRUD-страница.

## Содержимое

| File | Purpose |
|---|---|
| `01_PRODUCT_AND_NAVIGATION.md` | UX architecture, roles, routes, navigation, capability-driven layout |
| `02_DESIGN_SYSTEM.md` | Industrial tokens, typography, components, theme architecture, responsive rules |
| `03_PARTICIPANT_WORKSPACE.md` | Boards, module grid, task details, submissions, special formats, mobile |
| `04_SCOREBOARD.md` | rCTF-inspired scoreboard, matrix, chart, API gaps and access rules |
| `05_ORGANIZER_AND_ADMIN.md` | Studio, editors, reviews, platform admin |
| `06_IMPLEMENTATION_PLAN.md` | Phased migration, dependencies, tests, scope boundaries |
| `07_ACCEPTANCE_AND_SCREEN_MATRIX.md` | Visual, functional, accessibility, performance and screenshot gates |
| `08_SOURCE_AND_CONTRACT_AUDIT.md` | Repository anchors, known contracts, unknowns, decisions |
| `START_PROMPT.txt` | Ready-to-paste agent prompt |

## Запуск

1. Распаковать в репозиторий, например `docs/redesign/`.
2. Передать агенту `START_PROMPT.txt`, указав фактический путь к пакету.
3. Агент сначала сверяет контракты и существующий frontend, затем реализует эталонный вертикальный срез. Не должен делать массовую смену стилей до проверки module workspace.

## Что ещё не утверждено

По умолчанию выбрана split-панель задачи на широком экране и полноценная страница на узком, с возможностью развернуть задачу; это рабочая гипотеза, не утверждённый макет. Плотная сетка с названием, баллами и состоянием — основной вид; альтернативный list view не обязателен для первого среза. История баллов, матрица scoreboard, глобальные настройки темы и некоторые другие возможности требуют проверки существующего API. Не имитировать отсутствующие данные и не менять backend без явного плана совместимой миграции.

Пакет — спецификация и план, не реализованный frontend. Источники и пределы проверки указаны в `08_SOURCE_AND_CONTRACT_AUDIT.md`.
