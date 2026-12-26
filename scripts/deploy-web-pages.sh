#!/bin/sh
# Build the tokenless web mirror and push ./out to the gh-pages branch.
# Usage:  GITHUB_TOKEN=ghp_xxx sh scripts/deploy-web-pages.sh
set -e
cd "$(dirname "$0")/.."
[ -n "$GITHUB_TOKEN" ] || { echo "Set GITHUB_TOKEN first (repo scope)"; exit 1; }
npm run build:pages
DEPLOY_DIR=$(mktemp -d)
trap 'rm -rf "$DEPLOY_DIR"' EXIT INT TERM
cp -a out/. "$DEPLOY_DIR/"   # -a keeps the dotfiles (out/.nojekyll!)
cd "$DEPLOY_DIR"
git init -q -b gh-pages
git add -A
git -c user.name="Z.ai Deploy" -c user.email="deploy@z.ai" commit -qm "PS TELECOM web mirror deploy $(date -u +%FT%TZ)"
# v2.55.0 audit — the token used to ride IN the remote URL: (a) it persisted
# in $DEPLOY_DIR/.git/config after the run, and (b) any push failure printed
# `fatal: unable to access 'https://user:token@github.com/…'` — leaking the
# token into build logs. The remote is added tokenless; a one-shot credential
# helper feeds the token without it ever touching config or error output.
git remote add origin "https://github.com/rmusicpresent111-hub/ps-telecom-stock-app.git"
git -c credential.helper='!f(){ echo "username=rmusicpresent111-hub"; echo "password=$GITHUB_TOKEN"; };f' push -q -f origin gh-pages
echo "Deployed → https://rmusicpresent111-hub.github.io/ps-telecom-stock-app/"
