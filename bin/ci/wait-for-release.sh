#!/usr/bin/env bash

# The updater reads these public endpoints without a GitHub token. Give the
# release and its assets time to propagate before running the live smoke test.
set -euo pipefail

version="${1:-}"
if [[ ! "${version}" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
	echo 'A bare X.Y.Z release version is required.' >&2
	exit 2
fi

repository='TheAggressive/Aggressive-Blocks'
archive="aggressive-blocks-${version}.zip"
checksum_url="https://github.com/${repository}/releases/download/v${version}/${archive}.sha256"
readme_url="https://raw.githubusercontent.com/${repository}/v${version}/readme.txt"

request() {
	curl --fail --silent --show-error --location --max-time 6 \
		--proto '=https' --proto-redir '=https' "$@"
}

for attempt in 1 2 3 4; do
	if request --header 'Accept: application/vnd.github+json' \
		--header 'X-GitHub-Api-Version: 2022-11-28' \
		"https://api.github.com/repos/${repository}/releases?per_page=20" |
		jq -e --arg version "v${version}" --arg archive "${archive}" '
			any(.[]; .tag_name == $version and .draft == false and .prerelease == false and
				([.assets[] | select(.state == "uploaded") | .name] |
					index($archive) != null and index($archive + ".sha256") != null))
		' >/dev/null &&
		checksum="$(request "${checksum_url}")" &&
		[[ "${checksum}" =~ ^[[:xdigit:]]{64}[[:space:]]+"${archive}"$ ]] &&
		readme="$(request "${readme_url}")" &&
		grep -Eq '^Requires at least:[[:blank:]]+[0-9]' <<<"${readme}" &&
		grep -Eq '^Requires PHP:[[:blank:]]+[0-9]' <<<"${readme}"; then
		echo "Public update metadata and checksum are available for v${version}."
		exit 0
	fi
	if ((attempt < 4)); then
		echo "Waiting for public v${version} metadata (${attempt}/4)." >&2
		sleep "$((attempt * 5))"
	fi
done

echo "Public update metadata or checksum for v${version} did not become available." >&2
exit 1
