# Flywheel product identity

The application is Flywheel. Hindsight is the memory service that Flywheel calls. The npm distribution is `@hindsightai/flywheel`, and its executable is `flywheel`. Operators install and update through the public npm registry. The existing GitHub publisher continues to own the source repository and container images.

New installations use the Flywheel home directory, service, environment variable prefix and PostgreSQL namespace. The sole existing deployment can migrate during a maintenance window. Preserve its organization, agent credentials, browser profiles, publication history and external memory-bank IDs. Preserve immutable catalog releases and issue new versions for changed skill text. Old organization bundles remain importable.
