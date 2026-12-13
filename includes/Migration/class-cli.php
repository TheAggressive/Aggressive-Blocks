<?php
/**
 * WP-CLI content migration.
 *
 * @package Aggressive_Blocks
 */

declare(strict_types=1);

namespace Aggressive_Blocks\Migration;

use WP_CLI;

/**
 * `wp aggressive-blocks migrate-blocks`.
 */
class Cli {

	/**
	 * Register the command.
	 *
	 * @return void
	 */
	public static function register(): void {
		if ( ! class_exists( '\WP_CLI' ) ) {
			return;
		}

		WP_CLI::add_command( 'aggressive-blocks migrate-blocks', array( self::class, 'migrate' ) );
	}

	/**
	 * Rename stored aggressive-apparel block comments to aggressive-blocks.
	 *
	 * ## OPTIONS
	 *
	 * [--dry-run]
	 * : Report changes without writing.
	 *
	 * ## EXAMPLES
	 *
	 *     wp aggressive-blocks migrate-blocks --dry-run
	 *     wp aggressive-blocks migrate-blocks
	 *
	 * @param array<int, string>   $args       Positional args.
	 * @param array<string, mixed> $assoc_args Flags.
	 * @return void
	 */
	public static function migrate( array $args, array $assoc_args ): void {
		unset( $args );

		$dry_run = isset( $assoc_args['dry-run'] );

		WP_CLI::warning( 'Back up the database before mutating content. It renames only the blocks this plugin owns and is safe to rerun.' );

		$report = array(
			'posts'   => 0,
			'blocks'  => 0,
			'widgets' => 0,
		);
		$failed = false;

		global $wpdb;
		// One-shot WP-CLI migration: WP_Query cannot search serialized block
		// comments, so this targeted LIKE is required. Caching would hide
		// posts created during a long run. Not used on front-end requests.
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
		$ids = $wpdb->get_col(
			$wpdb->prepare(
				"SELECT ID FROM {$wpdb->posts} WHERE post_content LIKE %s",
				Block_Renamer::CANDIDATE_LIKE
			)
		);
		if ( '' !== $wpdb->last_error ) {
			WP_CLI::error( 'Could not read posts to migrate.' );
			return;
		}

		foreach ( (array) $ids as $id ) {
			$post = get_post( (int) $id );
			if ( ! $post instanceof \WP_Post ) {
				continue;
			}

			$result = Block_Renamer::rewrite( $post->post_content );
			if ( ! $result['changed'] ) {
				continue;
			}

			if ( ! $dry_run ) {
				// wp_update_post() unslashes its input. Without wp_slash() it
				// strips the backslash from every JSON escape in block
				// attributes, so an escaped ampersand is stored as "u0026".
				//
				// WP-CLI runs without a user, so kses would also filter the
				// post and re-serialize every block in it. The rewrite adds no
				// markup, so the stored content goes back exactly as rewritten.
				kses_remove_filters();
				try {
					$updated = wp_update_post(
						wp_slash(
							array(
								'ID'           => $post->ID,
								'post_content' => $result['content'],
							)
						),
						true
					);
				} finally {
					kses_init();
				}

				if ( $post->ID !== $updated ) {
					$failed = true;
					WP_CLI::warning(
						sprintf(
							'Could not update post %d (%s): %s',
							$post->ID,
							$post->post_type,
							is_wp_error( $updated ) ? $updated->get_error_message() : 'WordPress did not save it.'
						)
					);
					continue;
				}
			}

			++$report['posts'];
			$report['blocks'] += $result['count'];
			WP_CLI::log(
				sprintf(
					'%s post %d (%s) — %d block(s)',
					$dry_run ? 'Would update' : 'Updated',
					$post->ID,
					$post->post_type,
					$result['count']
				)
			);
		}

		$widget_block = get_option( 'widget_block' );
		if ( is_array( $widget_block ) ) {
			$widgets = 0;
			$blocks  = 0;
			foreach ( $widget_block as $index => $widget ) {
				if ( ! is_array( $widget ) || ! isset( $widget['content'] ) || ! is_string( $widget['content'] ) ) {
					continue;
				}

				$result = Block_Renamer::rewrite( $widget['content'] );
				if ( ! $result['changed'] ) {
					continue;
				}

				$widget_block[ $index ]['content'] = $result['content'];
				++$widgets;
				$blocks += $result['count'];
			}

			if ( $widgets > 0 ) {
				if ( $dry_run || update_option( 'widget_block', $widget_block ) ) {
					$report['widgets'] = $widgets;
					$report['blocks'] += $blocks;
				} else {
					$failed = true;
					WP_CLI::warning( 'Could not update the block widget option.' );
				}
			}
		}

		$summary = sprintf(
			'%s %d post(s), %d widget instance(s), %d block(s).',
			$dry_run ? 'Would change' : 'Changed',
			$report['posts'],
			$report['widgets'],
			$report['blocks']
		);

		if ( $failed ) {
			WP_CLI::log( $summary );
			WP_CLI::error( 'The migration did not finish. Resolve the reported errors and rerun it.' );
			return;
		}

		WP_CLI::success( $summary );
	}
}
