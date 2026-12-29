<?php
/**
 * The guards that keep the updater off where an update must never run.
 *
 * @package Aggressive_Blocks\Tests\Integration
 */

declare(strict_types=1);

namespace Aggressive_Blocks\Tests\Integration;

use Aggressive_Blocks\Update\Plugin_Updates;
use WP_UnitTestCase;

/**
 * An update empties the plugin directory and unpacks the release ZIP, which
 * holds none of the repository, so these assert the guards, not the update.
 */
class Updater_Guard_Test extends WP_UnitTestCase {

	/**
	 * Remove overrides.
	 *
	 * @return void
	 */
	public function tear_down(): void {
		remove_all_filters( 'aggressive_blocks_enable_updates' );
		remove_all_filters( 'file_mod_allowed' );

		parent::tear_down();
	}

	/**
	 * Every combination of the three signals.
	 *
	 * @dataProvider policy_cases
	 *
	 * @param bool   $is_checkout       Checkout.
	 * @param string $environment       Environment type.
	 * @param bool   $file_mods_allowed File mods allowed.
	 * @param bool   $expected          Enabled.
	 * @return void
	 */
	public function test_policy( bool $is_checkout, string $environment, bool $file_mods_allowed, bool $expected ): void {
		$this->assertSame( $expected, Plugin_Updates::should_enable( $is_checkout, $environment, $file_mods_allowed ) );
	}

	/**
	 * Policy cases.
	 *
	 * @return array<string, array{0: bool, 1: string, 2: bool, 3: bool}>
	 */
	public function policy_cases(): array {
		return array(
			'installed, production'        => array( false, 'production', true, true ),
			'installed, staging'           => array( false, 'staging', true, true ),
			'installed, development'       => array( false, 'development', true, false ),
			'installed, local'             => array( false, 'local', true, false ),
			'checkout, production'         => array( true, 'production', true, false ),
			'file mods off (VIP)'          => array( false, 'production', false, false ),
			'checkout, file mods off'      => array( true, 'production', false, false ),
		);
	}

	/**
	 * The suite runs from a checkout, which is the case being guarded.
	 *
	 * Asserted first: on an install without `.git`, every test below would
	 * pass for the wrong reason.
	 *
	 * @return void
	 */
	public function test_the_suite_runs_from_a_checkout(): void {
		$this->assertFileExists( AGGRESSIVE_BLOCKS_DIR . '.git' );
	}

	/**
	 * The actual checkout disables updates by default.
	 *
	 * @return void
	 */
	public function test_a_checkout_disables_updates_by_default(): void {
		$this->assertFalse( Plugin_Updates::is_enabled() );
	}

	/**
	 * WordPress cannot see or download a stale update for this checkout.
	 *
	 * @return void
	 */
	public function test_checkout_hides_cached_offer_and_blocks_update_download(): void {
		$plugin  = plugin_basename( AGGRESSIVE_BLOCKS_FILE );
		$package = 'https://github.com/TheAggressive/Aggressive-Blocks/releases/download/v9.0.0/aggressive-blocks-9.0.0.zip';
		$other   = 'other/other.php';

		set_site_transient(
			'update_plugins',
			(object) array(
				'response' => array(
					$plugin => (object) array( 'package' => $package ),
					$other  => (object) array( 'package' => 'https://example.org/other.zip' ),
				),
			)
		);

		try {
			$visible = get_site_transient( 'update_plugins' );
			$this->assertArrayNotHasKey( $plugin, $visible->response );
			$this->assertArrayHasKey( $other, $visible->response );

			$update = array(
				'action' => 'update',
				'type'   => 'plugin',
				'plugin' => $plugin,
			);
			$result = apply_filters( 'upgrader_pre_download', '/tmp/cached-package.zip', $package, null, $update );
			$this->assertWPError( $result );
			$this->assertSame( 'aggressive_blocks_update_disabled', $result->get_error_code() );

			$update['plugin'] = $other;
			$this->assertFalse( apply_filters( 'upgrader_pre_download', false, 'https://example.org/other.zip', null, $update ) );
		} finally {
			delete_site_transient( 'update_plugins' );
		}
	}

	/**
	 * Disallowed file modifications win over the filter's default.
	 *
	 * @return void
	 */
	public function test_disallowed_file_mods_disable_it(): void {
		add_filter( 'file_mod_allowed', '__return_false' );
		add_filter(
			'aggressive_blocks_enable_updates',
			static fn( bool $enabled, bool $is_checkout, string $environment, bool $file_mods ) => Plugin_Updates::should_enable( false, $environment, $file_mods ),
			10,
			4
		);

		$this->assertFalse( Plugin_Updates::is_enabled() );
	}

	/**
	 * Site code can change the policy after plugin bootstrap.
	 *
	 * @return void
	 */
	public function test_update_callbacks_honor_a_late_opt_out(): void {
		$plugin     = plugin_basename( AGGRESSIVE_BLOCKS_FILE );
		$package    = Plugin_Updates::UPDATE_URI . '/releases/download/v9.0.0/aggressive-blocks-9.0.0.zip';
		$http_calls = 0;
		$block_http = static function () use ( &$http_calls ): \WP_Error {
			++$http_calls;
			return new \WP_Error( 'unexpected_http_request' );
		};

		add_filter( 'pre_http_request', $block_http );
		add_filter( 'aggressive_blocks_enable_updates', '__return_true' );
		set_site_transient( 'update_plugins', (object) array( 'response' => array( $plugin => (object) array( 'package' => $package ) ) ) );

		try {
			$this->assertArrayHasKey( $plugin, get_site_transient( 'update_plugins' )->response );

			add_filter( 'aggressive_blocks_enable_updates', '__return_false', 20 );
			$this->assertArrayNotHasKey( $plugin, get_site_transient( 'update_plugins' )->response );
			$this->assertFalse( apply_filters( 'update_plugins_github.com', false, array( 'UpdateURI' => Plugin_Updates::UPDATE_URI ), $plugin ) );
			$this->assertFalse( apply_filters( 'plugins_api', false, 'plugin_information', (object) array( 'slug' => 'aggressive-blocks' ) ) );

			$action = array(
				'action' => 'update',
				'type'   => 'plugin',
				'plugin' => $plugin,
			);
			$result = apply_filters( 'upgrader_pre_download', false, $package, null, $action );
			$this->assertWPError( $result );
			$this->assertSame( 'aggressive_blocks_update_disabled', $result->get_error_code() );

			// Plugin_Upgrader::bulk_upgrade() omits action and type.
			$bulk = array(
				'plugin'      => $plugin,
				'temp_backup' => array(
					'slug' => dirname( $plugin ),
					'src'  => WP_PLUGIN_DIR,
					'dir'  => 'plugins',
				),
			);
			$result = apply_filters( 'upgrader_pre_download', false, $package, null, $bulk );
			$this->assertWPError( $result );
			$this->assertSame( 'aggressive_blocks_update_disabled', $result->get_error_code() );

			$bulk['plugin'] = 'other/other.php';
			$this->assertFalse( apply_filters( 'upgrader_pre_download', false, 'https://example.org/other.zip', null, $bulk ) );

			$action['action'] = 'install';
			$this->assertFalse( apply_filters( 'upgrader_pre_download', false, $package, null, $action ) );
			$this->assertSame( 0, $http_calls );

			remove_filter( 'aggressive_blocks_enable_updates', '__return_false', 20 );
			$this->assertArrayHasKey( $plugin, get_site_transient( 'update_plugins' )->response );
		} finally {
			remove_filter( 'pre_http_request', $block_http );
			delete_site_transient( 'update_plugins' );
		}
	}

	/**
	 * The plugin header routes updates to this updater, and away from
	 * WordPress.org, where anyone could publish the slug.
	 *
	 * @return void
	 */
	public function test_the_header_declares_the_update_uri(): void {
		$headers = get_file_data( AGGRESSIVE_BLOCKS_FILE, array( 'UpdateURI' => 'Update URI' ) );

		$this->assertSame( Plugin_Updates::UPDATE_URI, $headers['UpdateURI'] );
		$this->assertSame( 'github.com', wp_parse_url( $headers['UpdateURI'], PHP_URL_HOST ) );
	}
}
