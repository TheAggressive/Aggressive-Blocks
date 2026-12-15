#!/usr/bin/env bash

# Prove a candidate is exactly the version stamp for the published release.
set -euo pipefail

base="${1:-}"
version="${2:-}"
if [[ ! "${base}" =~ ^[a-f0-9]{40}$ || ! "${version}" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
	echo 'A base commit SHA and a bare X.Y.Z version are required.' >&2
	exit 2
fi

git cat-file -e "${base}^{commit}" 2>/dev/null ||
	git fetch --no-tags --depth=1 origin "${base}"
if ! git diff --quiet "${base}" HEAD -- . ':(exclude,top)aggressive-blocks.php' ':(exclude,top)readme.txt'; then
	echo 'Version sync changed files outside the plugin header and readme.' >&2
	exit 1
fi

expected="$(mktemp -d)"
trap 'rm -rf -- "${expected}"' EXIT
for file in aggressive-blocks.php readme.txt; do
	git show "${base}:${file}" >"${expected}/${file}"
	if [[ "$(git ls-tree "${base}" -- "${file}" | cut -d ' ' -f 1)" != "$(git ls-tree HEAD -- "${file}" | cut -d ' ' -f 1)" ]]; then
		echo "Version sync changed the file mode of ${file}." >&2
		exit 1
	fi
done

# shellcheck source=../release/lib.sh
source bin/release/lib.sh
old_version="$(aa_plugin_header_version "${expected}/aggressive-blocks.php")"
if [[ ! "${old_version}" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ || "${old_version}" == "${version}" ||
	"$(printf '%s\n' "${old_version}" "${version}" | sort -V | tail -n 1)" != "${version}" ]]; then
	echo 'Version sync must advance the declared release version.' >&2
	exit 1
fi
AA_SYNC_ROOT="${expected}" bash bin/release/sync-version.sh "${version}"
for file in aggressive-blocks.php readme.txt; do
	if ! git show "HEAD:${file}" | cmp -s "${expected}/${file}" -; then
		echo "Version sync differs from the canonical stamp in ${file}." >&2
		exit 1
	fi
done

# The publish job already verifies and attests the ZIP before upload.
if ! gh release view --repo "${GITHUB_REPOSITORY:?}" --json tagName,isDraft,isPrerelease,assets |
	jq -e --arg version "${version}" '
		.tagName == ("v" + $version) and .isDraft == false and .isPrerelease == false and
		([.assets[].name] | index("aggressive-blocks-" + $version + ".zip") != null and
			index("aggressive-blocks-" + $version + ".zip.sha256") != null)
	' >/dev/null; then
	echo "The latest published release is missing v${version} or its assets." >&2
	exit 1
fi
echo "Verified the exact version stamp for the published v${version} release."
