#!/usr/bin/env bash

# A failed wp-env source clone can leave a partial checkout. Move only wp-env
# generated directories without a Git HEAD so the next attempt can recreate them.
quarantine_incomplete_wp_env_checkouts() {
	local install_path="${1:?}"
	local checkout_name checkout quarantine_root=''
	for checkout_name in WordPress-PHPUnit tests-WordPress-PHPUnit; do
		checkout="${install_path}/${checkout_name}"
		if [[ -d "${checkout}" && ! -f "${checkout}/.git/HEAD" ]]; then
			if [[ -z "${quarantine_root}" ]]; then
				quarantine_root="$(mktemp -d "${TMPDIR:-/tmp}/aa-wp-env-incomplete.XXXXXX")"
			fi
			mv "${checkout}" "${quarantine_root}/${checkout_name}"
			echo "Quarantined incomplete wp-env checkout: ${checkout_name}"
		fi
	done
}

# Retry only transient HTTP failures fetching wordpress-develop during setup.
# Docker, WordPress, and browser test failures keep their original result.
retry_wp_env_start() {
	local install_path="${1:?}"
	shift
	local log status attempt
	log="$(mktemp)"
	for attempt in 1 2 3; do
		status=0
		"$@" >"${log}" 2>&1 || status=$?
		cat "${log}"
		if ((status == 0 || attempt == 3)) ||
			! grep -Eq "unable to access 'https://github\.com/WordPress/wordpress-develop\.git/?': .*error: (403|429|5[0-9][0-9])" "${log}"; then
			rm -f -- "${log}"
			return "${status}"
		fi
		quarantine_incomplete_wp_env_checkouts "${install_path}"
		echo "WordPress's test repository returned a transient HTTP error. Retrying wp-env start ($((attempt + 1))/3)." >&2
		sleep "$((attempt * 5))"
	done
}
