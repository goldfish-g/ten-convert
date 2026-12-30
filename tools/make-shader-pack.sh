#!/bin/bash
# Writes data/shader-history.json.gz: what the shader porter knows of TombEngine's shaders.
#
#   lineages  for each shader file of the engine: its text (the target of a port) and
#             every version of the names it had, on any branch, oldest first
#   stock     a hash of every shader file TombEngine ever shipped, on any branch, with
#             whitespace removed (sha256 of the remaining bytes, first 16 hex digits)
#
#   make-shader-pack.sh [TombEngine repository]
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
REPO=${1:-"$HERE/../../TombEngine"}
OUT="$HERE/../data/shader-history.json.gz"
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

commit=$(git -C "$REPO" rev-parse HEAD)
version=$(git -C "$REPO" describe --tags HEAD 2>/dev/null || echo "$commit")

# Which file each name belongs to: git's rename tracking from the engine's commit gives
# each shader file its earlier names; a name in several files' histories (git follows a
# file into the one it was split from) goes to the file that kept it longest.
for path in $(git -C "$REPO" ls-tree --name-only HEAD TombEngine/Shaders/); do
    name=$(basename "$path")
    git -C "$REPO" log --follow --name-only --format= HEAD -- "$path" | grep . \
        | xargs -d '\n' -n1 basename | sort | uniq -c | awk -v file="$name" '{ print file "\t" $2 "\t" $1 }'
done | sort -t$'\t' -k2,2 -k3,3nr | awk -F'\t' '!seen[$2]++ { print $2 "\t" $1 }' > "$WORK/names"

# Every version of every name, from any branch, oldest first.
git -C "$REPO" log --all --raw --no-abbrev --format='C %ct' -- '*.hlsl' '*.hlsli' '*.fx' \
    | awk -F'\t' '/^C / { split($0, c, " "); time = c[2] } /^:/ { split($1, a, " "); if (a[4] !~ /^0+$/) { n = split($2, p, "/"); print time "\t" a[4] "\t" p[n] } }' \
    | sort -n | awk -F'\t' '!seen[$2]++' > "$WORK/versions"

printf '[' > "$WORK/lineages.json"
first=1
for path in $(git -C "$REPO" ls-tree --name-only HEAD TombEngine/Shaders/); do
    name=$(basename "$path")
    git -C "$REPO" show "HEAD:$path" | tr -d '\r' > "$WORK/target"
    awk -F'\t' -v file="$name" 'NR == FNR { if ($2 == file) own[$1] = 1; next } own[$3] { print $2 "\t" $3 }' \
        "$WORK/names" "$WORK/versions" > "$WORK/index"
    printf '[]' > "$WORK/versions.json"
    while IFS=$'\t' read -r blob old; do
        git -C "$REPO" cat-file blob "$blob" | tr -d '\r' > "$WORK/text"
        jq -c --arg name "$old" --rawfile text "$WORK/text" '. + [[$name, $text]]' \
            "$WORK/versions.json" > "$WORK/next.json"
        mv "$WORK/next.json" "$WORK/versions.json"
    done < "$WORK/index"
    [ $first = 1 ] || printf ',' >> "$WORK/lineages.json"
    first=0
    jq -c --arg name "$name" --rawfile target "$WORK/target" --slurpfile versions "$WORK/versions.json" \
        -n '{name: $name, target: $target, versions: $versions[0]}' >> "$WORK/lineages.json"
done
printf ']' >> "$WORK/lineages.json"

git -C "$REPO" log --all --raw --no-abbrev --format= -- '*.hlsl' '*.hlsli' '*.fx' \
    | awk -F'\t' '/^:/ { split($1, a, " "); if (a[4] !~ /^0+$/) print a[4] }' | sort -u \
    | while read -r blob; do
        git -C "$REPO" cat-file blob "$blob" | tr -d ' \t\r\n\f\v' | sha256sum | cut -c1-16
    done | sort -u | jq -R . | jq -s -c . > "$WORK/stock.json"

mkdir -p "$(dirname "$OUT")"
jq -c -n --arg engine "$version" --arg commit "$commit" \
    --slurpfile lineages "$WORK/lineages.json" --slurpfile stock "$WORK/stock.json" \
    '{format: 1, engine: $engine, commit: $commit, lineages: $lineages[0], stock: $stock[0]}' \
    | gzip -9n > "$OUT"
echo "Wrote $OUT ($(stat -c %s "$OUT") bytes, $(jq length "$WORK/stock.json") stock files)"
echo "Now what a game's scripts can call: node tools/script-names.ts $REPO"
