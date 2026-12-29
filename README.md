# Vault Web

Vault Web is a self-hosted dashboard for authentication, communication, and
connected services. This repository contains the Spring Boot backend and Angular
frontend. Production deployment is maintained separately.

## Local development

For the core portal, use Docker Compose with `--wait` support, JDK 21,
Node.js 22.12 or later in the 22.x line, npm and OpenSSL. The commands below
use a Bash shell. Cloud Page and the other connected services run separately.

### Start PostgreSQL

```bash
git clone https://github.com/Vault-Web/vault-web.git
cd vault-web
docker compose up -d --wait db
```

The checked-in development settings in `.env` and
`backend/src/main/resources/application.properties` match on a fresh checkout.
If you change the database settings, update both. Compose binds PostgreSQL
to `127.0.0.1:5433` by default.

Run `bash scripts/tests/postgres-quickstart.sh` to test a clean startup.
The test checks the health status and runs a query against both the portal
database and `cloud-db`. It uses a separate Compose project with a temporary
loopback port and removes its own volume on exit.

To use pgAdmin at <http://127.0.0.1:8081>, run `docker compose up -d pgadmin`.
If that port is busy, run `PGADMIN_HOST_PORT=18081 docker compose up -d pgadmin`
and open <http://127.0.0.1:18081>. The first pgAdmin launch can take a minute.

### Start the HTTPS backend

From the repository root, generate three independent signing keys for the
local backend process. Running this block again replaces the keys, so sign
in again after a restart. For persistent keys or Cloud Page integration,
see [required configuration](backend/README.md#required-configuration).

```bash
cd backend
JWT_SECRET="$(openssl rand -hex 32)" \
JWT_REFRESHSECRET="$(openssl rand -hex 32)" \
JWT_MEDIASECRET="$(openssl rand -hex 32)" \
SERVER_ADDRESS=127.0.0.1 \
./mvnw spring-boot:run -Dspring-boot.run.profiles=dev
```

### Start the frontend

Set `useHttps = true` in `frontend/src/environments/environment.ts`.
In a second terminal at the repository root, run

```bash
cd frontend
npm ci
touch public/runtime-config.local.js
npm start
```

The browser loads `runtime-config.local.js` when you open the portal.
`touch` creates an empty script on a fresh checkout and preserves existing
contents. See [runtime configuration](./frontend/README.md#vault-web-runtime-configuration)
to connect other services.

The [API documentation](https://localhost:8080/swagger-ui.html) and
[portal](https://localhost:4200) use separate self-signed development
certificates. Open the portal and choose **Register** to create a local account.

Stop both processes with Ctrl+C. From the repository root, run
`docker compose down` to stop the database and keep the data volume.

For HTTP development, tests, and build commands, see the
[backend](./backend/README.md) and [frontend](./frontend/README.md) guides.
For setup issues, see [common problems](./common_problems.md).

## Deployment

Follow the [deployment guide](https://github.com/Vault-Web/deploy#1-deploy-stack)
for host requirements, service submodules, configuration, TLS and backups.
After configuring the stack, run
[`./scripts/deploy-up.sh`](https://github.com/Vault-Web/deploy/blob/main/scripts/deploy-up.sh)
from the deploy repository. It checks port bindings before starting the services.

## Contributing

See the [Vault Web contributing guide](https://github.com/Vault-Web/.github/blob/main/CONTRIBUTING.md)
for the contribution workflow. In this repository, `good first issue` and
`help wanted` identify work open to contributors. Issues marked `agent-ready`
may be handled by an automated agent; agent pull requests require maintainer
review before merging.

## License

See [LICENSE](./LICENSE).
