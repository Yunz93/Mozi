#!/bin/bash
# 只公开已通过平台验签和摘要复核的草稿。失败时不动当前正式版。
set -euo pipefail
export RELEASE_TAG="$GITHUB_REF_NAME" GH_REPO="$GITHUB_REPOSITORY"
[[ "$GH_REPO" == Yunz93/Mozi && "$GITHUB_REF_TYPE" == tag ]] || exit 1
node scripts/release-channel.mjs "$RELEASE_TAG" >/dev/null
[[ "$RELEASE_TAG" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || exit 1
dir="${1:?缺少正式版产物目录}"
api="repos/$GH_REPO"
check_target() {
  [[ $(gh api "$api/commits/refs/tags/$RELEASE_TAG" --jq .sha) == "$GITHUB_SHA" ]] || return 1
  latest=$(gh api "$api/releases/latest" --jq .tag_name) || return 1
  [[ "$latest" != "$RELEASE_TAG" && $(printf '%s\n' "$latest" "$RELEASE_TAG" | sort -V | tail -1) == "$RELEASE_TAG" ]]
}
check_target
[[ $(find "$dir" -type f | wc -l) -eq 8 ]] || exit 1
jq -er '.notes' "$dir/latest.json" > "$RUNNER_TEMP/notes.md"
gh release create "$RELEASE_TAG" "$dir"/* --verify-tag --draft --title "Release $RELEASE_TAG" --notes-file "$RUNNER_TEMP/notes.md"
id=$(gh release view "$RELEASE_TAG" --json databaseId,isDraft --jq 'select(.isDraft) | .databaseId')
[[ "$id" =~ ^[0-9]+$ ]] || exit 1
gh api "$api/releases/$id" > "$dir/release.json"
node scripts/ci/verify-release-assets.mjs "$dir" --draft
check_target
gh api "$api/releases/$id" -X PATCH -F draft=false -f make_latest=true --jq .html_url
gh api "$api/releases/latest" > "$dir/release.json"
node scripts/ci/verify-release-assets.mjs "$dir"
