#!/bin/bash
# 标签任务不接触 Apple 密钥，由受保护的 main 工作流校验来源后签名。
set -euo pipefail
[[ "$GITHUB_REPOSITORY" == Yunz93/Mozi && "$GITHUB_REF_TYPE" == tag ]] || exit 1
[[ "$GITHUB_REF_NAME" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || exit 1
api="repos/$GITHUB_REPOSITORY"
[[ $(gh api "$api/commits/refs/tags/$GITHUB_REF_NAME" --jq .sha) == "$GITHUB_SHA" ]] || exit 1
run=$(jq -n --arg version "${GITHUB_REF_NAME#v}" --arg sha "$ARCHIVE_SHA" --arg source "$GITHUB_RUN_ID" \
  '{ref:"main",inputs:{version:$version,archive_sha256:$sha,source_run:$source}}' |
  gh api "$api/actions/workflows/notarize-macos.yml/dispatches" --input - -H 'X-GitHub-Api-Version: 2026-03-10' --jq .workflow_run_id)
[[ "$run" =~ ^[0-9]+$ ]] || exit 1
echo "$GITHUB_SERVER_URL/$GITHUB_REPOSITORY/actions/runs/$run"
gh run watch "$run" --repo "$GITHUB_REPOSITORY" --interval 30 --exit-status
echo "run=$run" >> "$GITHUB_OUTPUT"
