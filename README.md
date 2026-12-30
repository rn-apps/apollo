# apollo

apollo is a local-first music-library workstation for macOS. Audio files are the
source of truth; beets is the tag and index layer, a FastAPI service exposes
safe, dry-run-first, reversible use cases, and an Angular app is the
keyboard-first management UI ([ADR-0001](docs/adr/ADR-0001.md)). This repository
is a rebuild of the old apollo on kiln, pykit and ngkit
([ADR-0002](docs/adr/ADR-0002.md)); status and what is next are on
[the spec board](docs/specs/index.md).

## Working here

- Run everything through `task`. `task validate` is the gate.
- A file whose first line says it was generated is owned by kiln: edit
  `.rn-forge/kiln/config.toml` and run `task kiln:apply`, never the file. The
  standard is [.rn-forge/kiln/standard.md](.rn-forge/kiln/standard.md).

## Running the API

`task api:dev` serves `apps/api/src/apollo_api/app.py`, which defines the ASGI
application as `app`. `kiln new` seeded it with a small router and a test; the
application and its tests are repo-owned from then on.

The smallest such module uses `rn-forge-fastapi`'s standard application:

```python
from rn_forge.fastapi import AppConfig, FastApiApp

app = FastApiApp(AppConfig())
```

## Running beside other apps

`task dev` uses ports 8000 and 4200, as every kiln web app does by default. To
run apollo while another one is up, use its own ports:

| Task | Runs |
| -- | -- |
| `task dev:all` | Both servers |
| `task dev:api` | The API on <http://localhost:8010> |
| `task dev:web` | The frontend on <http://localhost:4210>, calling the API on 8010 |

## Logging

The API writes its log to `<state dir>/logs/apollo.log`.

| Variable | Default | What it does |
| -- | -- | -- |
| `APOLLO_LOG_LEVEL` | `INFO` | Level of every logger without one of its own |
| `APOLLO_LOG_HTTP` | unset | Level of the request log (`rn_forge.http`) |
| `APOLLO_LOG_SQL` | unset | Level of the SQL log (`rn_forge.sql`); `DEBUG` shows statements |
| `APOLLO_LOG_JOBS` | unset | Level of the job log (`rn_forge.jobs`) |
| `APOLLO_LOG_ACTOR` | unset | Level of the library actor log (`rn_forge.actor`) |
| `APOLLO_LOG_PROCESS` | unset | Level of the subprocess log (`rn_forge.process`) |
| `APOLLO_LOG_CLIENT` | unset | Level of the outgoing-request log (`rn_forge.client`) |
| `APOLLO_LOG_HTTP_BODIES` | `false` | Log request and response bodies, at `DEBUG` |
| `APOLLO_LOG_SQL_PARAMETERS` | `false` | Log bound values |
| `APOLLO_LOG_SLOW_MS` | `500` | Milliseconds after which a statement or an actor call is slow; `0` turns the check off |
| `APOLLO_LOG_HUNG_SECONDS` | `30` | Seconds after which a request with no response yet is reported as hung; `0` turns the check off |
| `APOLLO_LOG_FILE_MAX_BYTES` | `10485760` | Size at which the log file rotates |
| `APOLLO_LOG_FILE_BACKUPS` | `5` | Number of rotated files kept |

A level is `TRACE`, `SPAM`, `DEBUG`, `VERBOSE`, `INFO`, `NOTICE`, `WARNING`,
`SUCCESS`, `ERROR`, `CRITICAL` or `OFF`; an unset one follows
`APOLLO_LOG_LEVEL`.

## Conventions

- Python 3.14, `src/` layout, pyright strict, ruff for lint and format.
