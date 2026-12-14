<?php
/**
 * Starter patterns for the block inserter.
 *
 * @package Aggressive_Blocks
 */

declare(strict_types=1);

namespace Aggressive_Blocks\Blocks;

/** Registers theme-independent layouts using the plugin's blocks. */
final class Patterns {

	/**
	 * Add patterns whose blocks are available.
	 *
	 * @return void
	 */
	public static function register(): void {
		$patterns = array(
			'split-story' => array(
				'slug'        => 'product-story',
				'title'       => __( 'Product Story', 'aggressive-blocks' ),
				'description' => __( 'Pair a product photo with a heading and product story.', 'aggressive-blocks' ),
				'content'     => self::product_story(),
			),
			'ticker'      => array(
				'slug'        => 'announcement-ticker',
				'title'       => __( 'Announcement Ticker', 'aggressive-blocks' ),
				'description' => __( 'Scroll short announcements with a pause control.', 'aggressive-blocks' ),
				'content'     => self::announcement_ticker(),
			),
			'modal'       => array(
				'slug'        => 'product-details-modal',
				'title'       => __( 'Product Details Modal', 'aggressive-blocks' ),
				'description' => __( 'Add a button that opens a dialog with product details.', 'aggressive-blocks' ),
				'content'     => self::product_details_modal(),
			),
		);

		$category = 'aggressive-blocks';
		foreach ( $patterns as $block => $pattern ) {
			if ( ! Blocks::is_block_registered( Blocks::BLOCK_NAMESPACE . $block ) ) {
				continue;
			}

			$slug = $pattern['slug'];
			unset( $pattern['slug'] );
			$pattern['categories'] = array( $category );
			register_block_pattern( "$category/$slug", $pattern );
		}

		register_block_pattern_category( $category, array( 'label' => __( 'Aggressive Blocks', 'aggressive-blocks' ) ) );
	}

	/**
	 * Product story with an editable image placeholder.
	 *
	 * @return string Block markup.
	 */
	private static function product_story(): string {
		return sprintf(
			<<<'BLOCKS'
			<!-- wp:aggressive-blocks/split-story {"mediaHeight":"content","sticky":false} -->
			<div class="wp-block-aggressive-blocks-split-story aa-split-story aa-split-story--media-left aa-split-story--content aa-split-story--stack-media-first" style="--aa-split-media-width:50%%">
			<!-- wp:aggressive-blocks/split-story-media -->
			<div class="wp-block-aggressive-blocks-split-story-media aa-split-story__media"><!-- wp:image -->
			<figure class="wp-block-image"><img alt=""/></figure>
			<!-- /wp:image --></div>
			<!-- /wp:aggressive-blocks/split-story-media -->

			<!-- wp:aggressive-blocks/split-story-content -->
			<div class="wp-block-aggressive-blocks-split-story-content aa-split-story__content">
			<!-- wp:heading -->
			<h2 class="wp-block-heading">%1$s</h2>
			<!-- /wp:heading -->

			<!-- wp:paragraph -->
			<p>%2$s</p>
			<!-- /wp:paragraph -->
			</div>
			<!-- /wp:aggressive-blocks/split-story-content -->
			</div>
			<!-- /wp:aggressive-blocks/split-story -->
			BLOCKS,
			esc_html__( 'Designed for everyday use', 'aggressive-blocks' ),
			esc_html__( 'Describe what your product does, who it is for, and what makes it different.', 'aggressive-blocks' )
		);
	}

	/**
	 * Ticker with a pair of editable announcements.
	 *
	 * @return string Block markup.
	 */
	private static function announcement_ticker(): string {
		return sprintf(
			<<<'BLOCKS'
			<!-- wp:aggressive-blocks/ticker {"pxPerSecond":45} -->
			<!-- wp:paragraph -->
			<p>%1$s</p>
			<!-- /wp:paragraph -->

			<!-- wp:paragraph -->
			<p>%2$s</p>
			<!-- /wp:paragraph -->
			<!-- /wp:aggressive-blocks/ticker -->
			BLOCKS,
			esc_html__( 'Meet the new collection', 'aggressive-blocks' ),
			esc_html__( 'Explore the details behind each design', 'aggressive-blocks' )
		);
	}

	/**
	 * Modal with its own labeled trigger and a dialog heading.
	 *
	 * @return string Block markup.
	 */
	private static function product_details_modal(): string {
		return sprintf(
			<<<'BLOCKS'
			<!-- wp:aggressive-blocks/modal %1$s -->
			<!-- wp:heading -->
			<h2 class="wp-block-heading">%2$s</h2>
			<!-- /wp:heading -->

			<!-- wp:paragraph -->
			<p>%3$s</p>
			<!-- /wp:paragraph -->
			<!-- /wp:aggressive-blocks/modal -->
			BLOCKS,
			serialize_block_attributes( array( 'triggerLabel' => __( 'View product details', 'aggressive-blocks' ) ) ),
			esc_html__( 'Product details', 'aggressive-blocks' ),
			esc_html__( 'Add the specifications, care instructions, or sizing information customers need.', 'aggressive-blocks' )
		);
	}
}
