---
name: git-data-api-push
description: Push a commit through the GitHub Git Data API when `git push` stalls, such as in a blobless clone where it hangs. Use only after a plain `git push` has failed or hung.
type: process
---

Push through the GitHub Git Data API. The push is still a Hard Stop in CLAUDE.md, so get the approval first.

1. Create a blob for each changed file: `POST repos/<o>/<r>/git/blobs`, with base64 content from `git show HEAD:<path>`.
2. Create a tree with `base_tree` set to the parent's tree: `POST .../git/trees`. The returned tree SHA must equal local `HEAD^{tree}`.
3. Create the commit with the local message and the parent SHA: `POST .../git/commits`.
4. For a new branch, `POST .../git/refs`. For an existing one, `PATCH .../git/refs/heads/<branch>` without `force`, so a non-fast-forward fails.
5. Run `git fetch origin <branch>`, set the upstream, and `git reset --soft origin/<branch>`. The trees match, so the working tree doesn't change.

The API commit gets a new SHA, so use the remote SHA in "Fixed in" replies.
