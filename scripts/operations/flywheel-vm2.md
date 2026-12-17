# Move vm2 to Flywheel

This one-time procedure preserves the installed organization, teams, tasks, reviews, browser profiles, credentials and Hindsight memory. Run it as the existing VM user in Bash during a maintenance window. The commands assume vm2’s embedded PostgreSQL 18 cluster, instance `default`, and external Hindsight configuration. On December 16, 2026 the old user service was `hindsight-os-default.service`, the API and web ports were 4800 and 3200, and all team records had explicit memory bank IDs.

## Stage the release

Copy [rename-vm2.sql](rename-vm2.sql) to your working directory. Set `FLYWHEEL_VERSION` to the exact published release you verified in CI. Load the VM user's Node/npm environment. Use the ordinary published package, and confirm it contains the complete runtime. Stage it under a fresh private home before taking downtime.

```bash
set -euo pipefail
umask 077
old="$HOME/.hindsight-os"
new="$HOME/.flywheel"
saved="$HOME/.hindsight-os-before-flywheel"
[[ -d "$old/default/postgres" && ! -e "$new" && ! -e "$saved" ]]
[[ ! -L "$old" && ! -L "$saved" && ! -L "$new" ]]
test "$(cat "$old/default/postgres/PG_VERSION")" = 18
test -z "$(ls -A "$old/default/postgres/pg_tblspc")"
: "${FLYWHEEL_VERSION:?Set the tested release version}"
export FLYWHEEL_HOME="$new"
npm exec --yes --package="@hindsightai/flywheel@$FLYWHEEL_VERSION" -- flywheel install-managed
"$new/bin/flywheel" --version
docker pull postgres:18
df -h "$HOME"
du -sh "$old"
```

Keep enough space for the existing instance and an independent full copy. Record the current organizations, task counts, a known published artifact and both active teams’ memory-bank IDs for acceptance. Check there are no running agent jobs or browser handoffs. Keep the Hindsight service available at its existing URL. Preserve its configured API key, server and bank identifiers, including older names. vm2's `~/.pg0` is outside the product home.

## Freeze and copy the instance

Close the public reverse-proxy route for maintenance and pause external callers. Disable and stop the old service. Confirm its embedded database exited before copying. Take a recoverable disk snapshot using the usual infrastructure tooling and record its ID. Verify no active user processes hold the instance files. The original home will also serve as an immediate rollback.

```bash
systemctl --user disable --now hindsight-os-default.service
test ! -e "$old/default/postgres/postmaster.pid"
test ! -e "$new/default"
cp -a --reflink=auto "$old/default" "$new/default"
# Preserve the VM-specific uv/uvx launchers and their pinned dependencies.
cp -a "$old"/bin/uv* "$new/bin/"
cmp "$old/default/secrets.key" "$new/default/secrets.key"
cmp "$old/default/config.json" "$new/default/config.json"
sed -E 's/^([[:space:]]*(export[[:space:]]+)?)HOS_/\1FLYWHEEL_/' \
  "$old/default/.env" > "$new/default/.env"
chmod 600 "$new/default/.env"
```

This edits environment *names* only. Keep `config.json`, including the public URL and external Hindsight endpoint. Never print secret values. If custom systemd drop-ins, proxy rules or launchers set HOS-prefixed variables, change those names at their source. Check the old user unit's drop-ins before creating its replacement. If a browser runs on a separate SSH host, move its stopped browser profile directory from `~/.hindsight-os/browsers/profiles` to `~/.flywheel/browsers/profiles` on that host while keeping a recoverable copy.

## Convert the private database copy

Start PostgreSQL on a separate loopback port using the same binaries that wrote the cluster. The check against the copied data directory prevents accidentally operating on the original. Keep the production service stopped. The SQL preserves relation and role OIDs, updates stored function bodies and search paths, updates structured tool and local-browser identifiers, and leaves Drizzle's existing migration ledger in place. An error at any stage means discard the **copy** and repeat from the frozen original.

```bash
legacy_version=$(jq -er .version "$old/lib/manifest.json")
native="$old/lib/$legacy_version/node_modules/@embedded-postgres/linux-x64/native"
data="$new/default/postgres"
export LD_LIBRARY_PATH="$native/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
"$native/bin/pg_ctl" -D "$data" -l "$new/default/logs/cutover-postgres.log" \
  -o "-h 127.0.0.1 -p 55439 -k $new/default/run" -w start
trap '"$native/bin/pg_ctl" -D "$data" -m fast -w stop' EXIT
export PGHOST=127.0.0.1 PGPORT=55439 PGUSER=hos PGPASSWORD=hos
pclient() {
  docker run --rm -i --network host -e PGHOST -e PGPORT -e PGUSER -e PGPASSWORD \
    -e CUTOVER_PASSWORD postgres:18 psql -X -v ON_ERROR_STOP=1 "$@"
}
test "$(pclient -d hindsight_os -Atqc 'show data_directory')" = "$data"
bank_rows="select id, hindsight_bank_id from teams order by id"
ledger="select count(*), max(created_at) from drizzle.__drizzle_migrations"
bank_before=$(pclient -d hindsight_os -Atqc "set search_path=hindsight_os; $bank_rows")
ledger_before=$(pclient -d hindsight_os -Atqc "$ledger")
export CUTOVER_PASSWORD=$(openssl rand -hex 32)
pclient -d hindsight_os -f - < rename-vm2.sql
unset CUTOVER_PASSWORD
export PGUSER=flywheel PGPASSWORD=flywheel
test "$(pclient -d flywheel -Atqc "$ledger")" = "$ledger_before"
test "$(pclient -d flywheel -Atqc "set search_path=flywheel; $bank_rows")" = "$bank_before"
"$native/bin/pg_ctl" -D "$data" -m fast -w stop
trap - EXIT
unset LD_LIBRARY_PATH PGHOST PGPORT PGUSER PGPASSWORD
```

## Start Flywheel and verify

Keep the legacy path as a local alias for absolute links already embedded in workspaces, agent sessions, media and browser profile paths. The saved home contains the actual pre-cutover data. Preserve the original unit file for rollback. A legacy executable must never start against the new database.

```bash
mv "$old" "$saved"
ln -s "$new" "$old"
"$new/bin/flywheel" service install
"$new/bin/flywheel" service status
curl --fail --silent http://127.0.0.1:4800/api/v1/health
systemctl --user is-active flywheel-default.service
```

Check the startup log for successful database migration, both server listeners, and absence of decryption or bank-access errors. Sign into the existing organization through the same public hostname. Confirm the old published artifact still opens, the inbox and task counts match, the local browser uses its saved profile, a read-only connector call succeeds with an existing encrypted credential, and both teams can recall a known prior memory from the same Hindsight bank. Resume external traffic and scheduled callers after those checks. Issue replacement tokens to any external consumers using old product-prefixed bearer tokens, reauthorize external MCP clients, and update receivers that check the renamed webhook headers. The installation's original access-token value remains in the renamed environment key.

## Rollback

Before accepting new work, stop and disable the new unit, remove only the legacy symlink, move the saved home back, and restart the old unit. Reopen traffic after checking the old service. If new work has already been accepted, preserve both copies and reconcile those writes before reverting.

```bash
systemctl --user disable --now flywheel-default.service
[[ -L "$old" && "$(readlink "$old")" = "$new" ]]
unlink "$old"
mv "$saved" "$old"
systemctl --user enable --now hindsight-os-default.service
"$old/bin/hindsight-os" service status
```
