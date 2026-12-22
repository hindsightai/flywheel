# Backing up a published video

YouTube keeps every finished video, and a project folder is large. When `PROJECT_BACKUP_REPO` is set, the Editor backs up each published video's project with `project-backup` and the tool then deletes the folder. `$VIDEO_ENGINE/../project-backup/README.md` says what goes where.

- After the video is public and plays, the Publisher gives the Editor a task on the work product: back it up. The task names the YouTube video id, the title as published, the publish date and the project folder.
- The Editor runs `project-backup <project> --channel <slug> --youtube-id <id> --title "<title>" --date <YYYY-MM-DD> --dry-run` and reads the list of what it deletes. A source a re-render needs that sits outside the kept folders goes into `art/` or `recipe/` first. Then run the dry run again. Then run it without `--dry-run`. It commits the recipe, uploads the zip, reads both back, and only then deletes the folder. Put its output in the done comment.
- When the backup is not set up, the folder stays. Say so in the done comment.
- Never delete a project folder before `project-backup` has checked its backup.
