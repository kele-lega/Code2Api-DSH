#!/bin/zsh
# Double-click on macOS to start the release on GitHub. --check makes only read requests.
set -euo pipefail
export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:$PATH"
export GH_HOST=github.com GH_NO_UPDATE_NOTIFIER=1 GH_PROMPT_DISABLED=1 GH_PAGER=cat
unset GH_DEBUG
repo=kele-lega/Code2Api-DSH
branch=code2api
workflow=code2api-package.yml
page="https://github.com/$repo/actions/workflows/$workflow"
mode=${1:-}
if (( $# > 1 )) || [[ -n $mode && $mode != --check ]]; then
  print -u2 '双击脚本可上传并发布，添加 --check 可只读检查。'
  exit 2
fi
fail_release() {
  print -u2 -- "$1"
  exit 1
}
if ! command -v gh >/dev/null; then
  for folder in "$HOME"/.local/share/code2api-dev/github/gh_*_macOS_*/bin(N/); do
    if [[ -x "$folder/gh" ]]; then export PATH="$folder:$PATH"; break; fi
  done
fi
command -v gh >/dev/null || fail_release '请安装 GitHub CLI 并运行 gh auth login。'
release_read() {
  gh api "repos/$repo$1" --jq "$2" || fail_release '无法读取仓库，请检查网络和 GitHub CLI 登录状态。'
}
show_page() {
  print -r -- "$1"
  if [[ $mode != --check && -t 1 ]]; then /usr/bin/open "$1" || true; fi
}

print '正在检查 Code2Api DSH 发布条件…'
[[ $(release_read '' '.private and .permissions.push and (.default_branch == "code2api")') == true ]] ||
  fail_release '请核对仓库可见性、默认分支和写入权限。'
sha=$(release_read "/git/ref/heads/$branch" '.object.sha')
version=$(release_read "/contents/code2api/package.json?ref=$sha" '.content | gsub("\n"; "") | @base64d | fromjson | .version')
[[ $version == <->.<->.<-> ]] || fail_release '远端版本号格式异常。'
tag="v$version"
if [[ ${0:t:r} == *-v* && ${0:t:r} != *-"$tag" ]]; then
  fail_release "此脚本的版本与远端 $tag 不一致，已停止。"
fi
print -r -- "$repo  ·  $tag  ·  ${sha[1,10]}"
[[ $(release_read "/actions/workflows/$workflow" '.state') == active ]] || fail_release '打包工作流没有启用。'
[[ $(release_read "/contents/.github/workflows/$workflow?ref=$sha" '.content | gsub("\n"; "") | @base64d | (contains("release_tag:") and contains("node code2api/publish.mjs"))') == true ]] ||
  fail_release '远端工作流缺少发布步骤，已停止。'
state=$(release_read '/releases?per_page=100' ".[] | select(.tag_name == \"$tag\") | if .draft then .target_commitish else \"published\" end")
if [[ $state == published ]]; then
  print '该版本已发布，没有重复提交。'
  show_page "https://github.com/$repo/releases/tag/$tag"
  exit 0
fi
[[ -z $state || $state == "$sha" ]] || fail_release '同名草稿属于其他提交，已停止。'
runs="/actions/workflows/$workflow/runs?branch=$branch&event=workflow_dispatch&per_page=50"
title="Release Code2Api DSH $tag"
active=$(release_read "$runs" "[.workflow_runs[] | select(.display_title == \"$title\" and .status != \"completed\")][0].id // empty")
if [[ -n $active ]]; then
  print '该版本正在处理，没有重复提交。'
  show_page "https://github.com/$repo/actions/runs/$active"
  exit 0
fi
if [[ -n $state ]]; then
  retry_id=$(release_read "$runs" "[.workflow_runs[] | select(.display_title == \"$title\" and .head_sha == \"$sha\" and (.conclusion == \"failure\" or .conclusion == \"cancelled\"))][0].id // empty")
  [[ -n $retry_id ]] || fail_release "已有同版本草稿，请在 $page 核对原任务。"
fi
if [[ $mode == --check ]]; then
  print '只读检查通过，未启动构建、上传或发布。'
  print -r -- "$page"
  exit 0
fi
if [[ -n $state ]]; then
  gh run rerun "$retry_id" --failed -R "$repo"
  page="https://github.com/$repo/actions/runs/$retry_id"
else
  result=$(gh workflow run "$workflow" -R "$repo" --ref "$branch" -f "release_tag=$tag")
  if [[ $result == "https://github.com/$repo/actions/runs/"<-> ]]; then page="$result"; fi
fi
print '已提交给 GitHub，可关闭此窗口。六个安装包校验通过后才会发布。'
show_page "$page"
print -r -- "发布完成后下载  https://github.com/$repo/releases/tag/$tag"
