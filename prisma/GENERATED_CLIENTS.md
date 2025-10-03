Where generated Prisma clients live

This repository uses a typed Prisma client per datasource. Generated clients are NOT committed to source control by default. This document explains where clients are generated and how to regenerate them.

Locations

Main client (wins): prisma/generated/wins-client
  - Schema: prisma/wins.schema.prisma
  - Command: npx prisma generate --schema=prisma/wins.schema.prisma

 - Scores client: prisma/generated/scores-client
  - Schema: prisma/scores.schema.prisma
  - Command: npx prisma generate --schema=prisma/scores.schema.prisma

Notes

- Both generator outputs are configured in their respective schema.prisma files. The repo's `.gitignore` excludes these generated directories by default. This is intentional to avoid committing platform-specific binaries (the Prisma query engine) and large generated code.

- If you need to run the app on a machine that cannot execute `prisma generate`, you may vendor (commit) the generated clients. If you choose to do that:
  - Generate the clients on the same target platform (e.g. Linux for Linux deployments).
  - Remove or adjust the `.gitignore` entries that block committing `prisma/**/generated/`.
  - Always re-generate and re-commit whenever your Prisma schema changes.

Regenerate (recommended)

From project root:

```bash
# generate main client
npx prisma generate --schema=prisma/schema.prisma

# generate scores client
npx prisma generate --schema=prisma/scores/schema.prisma
```

CI / Deploy

- The `deploy.sh` script already runs `prisma generate` for both schemas. Ensure your CI/build steps run generation before building the app or packaging an artifact.

Why not commit generated clients by default

- Generated clients include platform-specific native binaries (query engine). Committing these can break deploys to other platforms.
- Generated code can be large and frequently change when the schema updates.

If you want me to:
- Remove the `.gitignore` rule and add a guide to vendor the generated clients, or
- Add a CI workflow that produces a Linux-generated client and attaches it as an artifact for deployment.

Tell me which option you'd like and I'll implement it.
