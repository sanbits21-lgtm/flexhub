#!/bin/sh
# Copies each new backup OFF this server (any rclone remote: Cloudflare R2, Backblaze B2, S3, Google Drive, another server over SFTP),
# so losing the server's disk does not lose the backups. Runs next to the backup job and notices when it has made a new backup.
#   offsite.sh        runs forever: checks every 10 minutes, uploads when a new backup exists
#   offsite.sh once   upload right now, then exit (to test the connection)
# Needs OFFSITE_REMOTE, e.g. "offsite:fitzyclub-backups" (the remote's name is defined in rclone.conf). See docs/VPS.md.
set -u

REMOTE="${OFFSITE_REMOTE:-}"
KEEP_DAYS="${OFFSITE_KEEP_DAYS:-30}"
STATE=/backups/OFFSITE_OK

if [ -z "$REMOTE" ]; then echo "[offsite] OFFSITE_REMOTE is not set; nothing to do." >&2; exit 1; fi

upload() {
  echo "[offsite] $(date -Iseconds) uploading to $REMOTE"
  if rclone copy /backups "$REMOTE" --include 'db-*.gz' --include 'photos-*.tgz' --include 'LAST_OK' --retries 5 --low-level-retries 10 \
     && rclone delete "$REMOTE" --min-age "${KEEP_DAYS}d" --include 'db-*.gz' --include 'photos-*.tgz'; then
    cp /backups/LAST_OK "$STATE" 2>/dev/null || date -Iseconds > "$STATE"
    echo "[offsite] done"
    return 0
  fi
  echo "[offsite] FAILED: the upload did not complete. Check the remote's settings and credentials (rclone.conf). Trying again soon." >&2
  return 1
}

if [ "${1:-}" = "once" ]; then upload; exit $?; fi

while true; do
  # A backup is new when LAST_OK (written by the backup job) differs from what was last uploaded.
  if [ -f /backups/LAST_OK ] && ! cmp -s /backups/LAST_OK "$STATE"; then upload || sleep 300; fi
  sleep 600
done
