#!/usr/bin/env bash

# Use the hosted runner's signed Ubuntu feed for gettext and Playwright
# dependencies. A third-party runner feed can fail before any tests start.

set -euo pipefail

if [[ "${GITHUB_ACTIONS:-}" != true || "${RUNNER_ENVIRONMENT:-}" != github-hosted ]]; then
	exec "$@"
fi

ubuntu_sources=/etc/apt/sources.list.d/ubuntu.sources
if ! sudo test -r "${ubuntu_sources}"; then
	echo "Missing the hosted runner's Ubuntu sources at ${ubuntu_sources}." >&2
	exit 1
fi

# Playwright invokes sudo itself, so its APT commands need the drop-in rather
# than an environment variable. Remove it when the wrapped command finishes.
apt_config="$(sudo mktemp /etc/apt/apt.conf.d/zz-aggressive-blocks-ci-XXXXXXXX)"
trap 'sudo rm -f -- "${apt_config}"' EXIT
printf 'Dir::Etc::sourcelist "%s";\nDir::Etc::sourceparts "-";\n' "${ubuntu_sources}" |
	sudo tee "${apt_config}" >/dev/null

"$@"
