<?php
/**
 * Render children once when a block template needs to handle them individually.
 *
 * @package Aggressive_Blocks
 */

declare(strict_types=1);

namespace Aggressive_Blocks\Blocks;

use WP_Block;

/** Keep WordPress's nested render hooks and inherited context. */
final class Inner_Block_Renderer {

	/**
	 * Render a child from the parent's existing block list.
	 *
	 * @param WP_Block $parent_block Parent block.
	 * @param WP_Block $child        Child block with inherited context.
	 * @return string Rendered child markup.
	 */
	public static function render( WP_Block $parent_block, WP_Block $child ): string {
		$source = $child->parsed_block;

		/** This filter is documented in wp-includes/blocks.php. */
		$pre_render = apply_filters( 'pre_render_block', null, $source, $parent_block );
		if ( null !== $pre_render ) {
			return (string) $pre_render;
		}

		$context = $child->context;
		/** This filter is documented in wp-includes/blocks.php. */
		$child->parsed_block = apply_filters( 'render_block_data', $source, $source, $parent_block );
		/** This filter is documented in wp-includes/blocks.php. */
		$child->context = apply_filters( 'render_block_context', $context, $child->parsed_block, $parent_block );
		if ( $child->context !== $context ) {
			$child->refresh_context_dependents();
		} elseif ( $child->parsed_block !== $source ) {
			$child->refresh_parsed_block_dependents();
		}

		return $child->render();
	}
}
