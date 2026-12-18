# opencode-basic-memory

Плагин для OpenCode 2.x, который подставляет память из [Basic Memory](https://github.com/basicmachines-co/basic-memory) в контекст каждой сессии так же, как это делает встроенная Memory в OpenChamber.

OpenChamber перед каждым промптом пишет в сессию запись `openchamber.memory`: правила, когда и что сохранять, и список заголовков сохранённых записей (о пользователе и о текущем проекте). Этот плагин делает то же самое, только записи берёт из Basic Memory, а в тексте называет инструменты Basic Memory (`bm_write`, `bm_read`, `bm_edit`, `bm_delete`, `bm_find`).

## Как это работает

- Перед каждым промптом (хук `prompt`) и при смене агента плагин читает заголовки заметок из двух папок проекта Basic Memory:
  - `memory/user`: записи о пользователе;
  - `memory/projects/<id>`: записи о текущем проекте кода. `<id>` берётся из имени папки главного рабочего дерева git (у worktree тот же id, что у основного клона).
- Результат кладётся в инструкции сессии через `ctx.session.instructions.entry.put` под ключом `basic-memory`. OpenCode показывает его как `<context key="basic-memory">` после AGENTS.md. Запись переживает сжатие контекста и копируется при форке.
- Запись меняется только когда изменился её текст, поэтому кэш промпта не сбрасывается без нужды.
- Если Basic Memory не прочитался, плагин оставляет прошлую запись как есть и пишет предупреждение в лог `[basic-memory-context]`. Промпт при этом не падает.

Сам плагин в Basic Memory ничего не пишет. Сохраняет агент, через MCP-сервер Basic Memory.

## Требования

- OpenCode 2.5 или новее (проверено на 2.6.3).
- Basic Memory 1.0 или новее, подключённый к OpenCode как MCP-сервер. До 1.0 инструменты назывались `write_note`, `read_note` и т.д., и тексты плагина будут ссылаться на несуществующие имена.
- `git` в PATH (для определения проекта). Без git id берётся из имени папки сессии.

## Установка

Самый простой способ: склонировать репозиторий в папку плагинов OpenCode. OpenCode подхватит его сам, без правки конфигурации.

```sh
git clone git@github.com:ShiiRochi/opencode-basic-memory.git ~/.config/opencode/plugins/basic-memory-context
```

Для одного проекта вместо глобальной папки можно использовать `<проект>/.opencode/plugins/basic-memory-context`.

Зависимости ставить не нужно: плагин использует только Node API, а типы `@opencode/plugin` OpenCode подставляет сам.

### Установка с настройками

Плагин из папки `plugins/` получает настройки по умолчанию. Чтобы передать свои, склонируйте репозиторий в любое другое место и подключите его в `opencode.json` (или `opencode.jsonc`) по абсолютному пути:

```jsonc
{
  "plugins": [
    {
      "package": "/Users/denis/src/opencode-basic-memory",
      "options": {
        "project": "main",
        "style": "compact",
        "excludeAgents": ["plan"]
      }
    }
  ]
}
```

Не держите плагин одновременно в `plugins/` и в `"plugins"`, иначе он загрузится дважды.

## Отключение Memory в OpenChamber

Чтобы агент не получал память дважды, выключите встроенную Memory: Settings → OpenChamber Tools → Knowledge → Memory. Записи OpenChamber остаются в его хранилище; если нужны старые, перенесите их в Basic Memory в папки ниже.

## Где лежат заметки

```
<проект Basic Memory>/
  memory/
    user/                 # о пользователе
    projects/
      <id проекта>/       # о конкретном репозитории
```

Заголовок заметки берётся из `title` во frontmatter, а если его нет, из имени файла. Порядок: новые сверху. Бюджет записи 8000 символов, как в OpenChamber: что не поместилось, заменяется строкой о том, сколько заголовков пропущено и как найти остальные через `bm_find`.

## Настройки

| Настройка | По умолчанию | Что делает |
|---|---|---|
| `project` | `default_project` из конфига Basic Memory | Проект Basic Memory с заметками. |
| `userFolder` | `memory/user` | Папка с заметками о пользователе. |
| `projectsFolder` | `memory/projects` | Папка, где у каждого проекта кода своя подпапка. |
| `projectIds` | `{}` | Явный id для проекта: `{ "/путь/к/репо": "my-app" }`. Нужен, если два репозитория называются одинаково или вы хотите другое имя. |
| `source` | `auto` | Откуда читать заголовки: `files` (Markdown на диске), `cli` (`bm tool find`), `auto` (файлы для локального проекта, CLI для облачного). |
| `projectPath` | нет | Путь к папке проекта Basic Memory. С ним конфиг Basic Memory не читается. |
| `configDir` | `$BASIC_MEMORY_CONFIG_DIR` или `~/.basic-memory` | Где лежит `config.json` Basic Memory. |
| `bm` | `"bm"` | Команда CLI. Можно строкой или массивом, например `["uvx", "basic-memory"]`. |
| `cacheTtlMs` | `60000` | Сколько переиспользовать ответ CLI. Устаревший ответ отдаётся сразу, свежий читается в фоне. |
| `timeoutMs` | `20000` | Максимальное ожидание одного вызова CLI. |
| `style` | `full` | `full`: тексты OpenChamber 2.5, одна запись `basic-memory`. `compact`: тексты OpenChamber 2.10, правила в `basic-memory.rules`, заголовки в `basic-memory`. |
| `maxLength` | `8000` | Лимит символов записи с заголовками. |
| `excludeAgents` | `[]` | Агенты, которым память не подставляется. При переключении на такого агента запись убирается. |
| `childSessions` | `false` | Подставлять ли память в дочерние сессии (сабагенты). OpenChamber этого не делает. |

Источник `files` быстрый: он читает файлы напрямую. CLI на каждый вызов тратит несколько секунд, поэтому для него есть кэш.

## Проверка

1. Создайте заметку в Basic Memory, например через агента или CLI:
   ```sh
   bm tool write --directory memory/user --title "Тест памяти" --content "Проверка плагина"
   ```
2. Запустите новую сессию в OpenCode и отправьте любой промпт.
3. Проверьте, что запись появилась. Через API сервера OpenCode:
   ```sh
   opencode api experimental.session.instructions.entry.list --param sessionID=<id сессии>
   ```
   В ответе должна быть запись `basic-memory` со строкой `- Тест памяти`. В `experimental.session.contextRaw` она видна как `api/basic-memory`.
4. Если записи нет, посмотрите логи сервера (`opencode serve --print-logs`) на строки `[basic-memory-context]`.

### Тесты

```sh
npm install
bun test            # юнит-тесты, без Basic Memory
npx tsc --noEmit    # проверка типов
BMC_E2E=1 bun test test/bm-cli.test.ts   # с настоящим bm: создаёт временный проект и удаляет его
```

## Чего здесь нет по сравнению с OpenChamber

Плагин переносит только подстановку контекста. Нет собственного инструмента памяти с его проверками: лимитов 60 и 2000 символов на уровне инструмента, замены похожей записи, потолка 200 и 60 записей, фильтра prompt-injection, «dreaming», команд Tidy и Move to docs и панели в интерфейсе. Лимиты на заголовок и тело описаны агенту в тексте, но не проверяются.

В OpenCode инструменты MCP показываются с префиксом сервера (например, `basic-memory_bm_write`). В тексте указаны имена Basic Memory без префикса, модель сопоставляет их сама.

## Лицензия

MIT. Тексты в `src/texts.ts` адаптированы из [OpenChamber](https://github.com/openchamber/openchamber) (MIT, © Bohdan Triapitsyn).
