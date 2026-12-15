<?php
/**
 * Card Flip Block — Server Render.
 *
 * Structure is guaranteed by the editor template (exactly one front and one
 * back face block), so there is no face-counting here — we just wrap the
 * InnerBlocks content and emit the flip control + Interactivity directives.
 *
 * The flip is a button-driven disclosure: the button toggles `context.isFlipped`,
 * CSS performs the 3D flip, and view.ts marks the away-facing side `inert` so it
 * leaves the tab order / accessibility tree. Before initialization, a native
 * checkbox switches the visible face without JavaScript or a layout change. The hover
 * variant drives the same state from a mouse pointer; the button keeps it
 * reachable by keyboard, touch and reduced-motion, and Escape turns it back.
 *
 * @var array    $attributes Block attributes.
 * @var string   $content    InnerBlocks HTML (front + back face blocks).
 * @var WP_Block $block      Block instance.
 *
 * @package Aggressive_Blocks
 */

declare(strict_types=1);

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

$allowed_flip_on = array( 'hover', 'click' );
$flip_on         = isset( $attributes['flipOn'] ) ? (string) $attributes['flipOn'] : 'hover';
$flip_on         = in_array( $flip_on, $allowed_flip_on, true ) ? $flip_on : 'hover';

$wrapper_extra = array(
	'class'                         => 'aa-card-flip aa-card-flip--' . sanitize_html_class( $flip_on ),
	'data-wp-interactive'           => 'aggressive-blocks/card-flip',
	'data-wp-context'               => (string) wp_json_encode(
		array(
			'isFlipped'     => false,
			'isInteractive' => false,
		)
	),
	'data-wp-class--is-flipped'     => 'context.isFlipped',
	'data-wp-class--is-interactive' => 'context.isInteractive',
	'data-wp-init'                  => 'callbacks.init',
	'data-wp-watch'                 => 'callbacks.syncFaces',
	'data-wp-on--keydown'           => 'actions.keydown',
);

if ( 'hover' === $flip_on ) {
	$wrapper_extra['data-wp-on--pointerenter'] = 'actions.pointerEnter';
	$wrapper_extra['data-wp-on--pointerleave'] = 'actions.pointerLeave';
}

$flip_icon = aggressive_blocks_get_icon(
	'returns-arrows',
	array(
		'width'       => 18,
		'height'      => 18,
		'aria-hidden' => 'true',
		'focusable'   => 'false',
	)
);
?>
<div <?php echo aggressive_blocks_get_block_wrapper_attributes( $wrapper_extra ); ?>>
	<div class="aa-motion-stage"><div class="aa-motion-content">
	<label class="aa-card-flip__fallback aa-icon-button aa-icon-button--only" data-wp-bind--hidden="context.isInteractive">
		<input type="checkbox" aria-label="<?php esc_attr_e( 'Show back of card', 'aggressive-blocks' ); ?>" />
		<?php echo aggressive_blocks_trusted_html( $flip_icon ); ?>
	</label>
	<button
		type="button"
		hidden
		class="aa-card-flip__toggle aa-icon-button aa-icon-button--only"
		aria-pressed="false"
		aria-label="<?php esc_attr_e( 'Flip card', 'aggressive-blocks' ); ?>"
		data-wp-on--click="actions.toggle"
		data-wp-bind--hidden="!context.isInteractive"
		data-wp-bind--aria-pressed="context.isFlipped"
	>
		<?php echo aggressive_blocks_trusted_html( $flip_icon ); ?>
	</button>
	<div class="aa-card-flip__inner">
		<?php echo aggressive_blocks_trusted_html( $content ); ?>
	</div>
	</div></div>
</div>
