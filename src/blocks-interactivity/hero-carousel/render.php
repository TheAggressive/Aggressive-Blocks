<?php
/**
 * Hero Carousel Block — Server Render.
 *
 * Slides are core/cover inner blocks rendered individually so each can be
 * wrapped in a slide shell carrying its own Interactivity context (index),
 * ARIA slide semantics, and a deterministic background-motion variant class.
 *
 * Progressive enhancement: slide 1 renders fully visible with zero JS
 * (static hero fallback); its image is forced eager + fetchpriority="high"
 * for LCP while later images are loaded when the visitor can see them.
 *
 * @var array    $attributes Block attributes.
 * @var WP_Block $block      Block instance.
 *
 * @package Aggressive_Blocks
 */

declare(strict_types=1);

use Aggressive_Blocks\Blocks\Inner_Block_Renderer;

defined( 'ABSPATH' ) || exit;

/**
 * Constrain an attribute to an allowed set, falling back to a default.
 *
 * @param mixed    $value    Candidate value.
 * @param string[] $allowed  Allowed values.
 * @param string   $fallback Default when $value is not allowed.
 * @return string
 */
$hero_enum = static function ( $value, array $allowed, string $fallback ): string {
	return in_array( $value, $allowed, true ) ? (string) $value : $fallback;
};

/**
 * A CSS color value, or '' when the value is anything else.
 *
 * Colors land in an inline style, where esc_attr() alone would still let a
 * `;` start another declaration. Accepts hex (the color picker's output,
 * 8-digit with alpha), preset color variables, and keywords. Not rgb()/hsl():
 * core's wrapper style filter drops those from custom properties anyway.
 *
 * @param mixed $value Candidate color.
 * @return string
 */
$hero_css_color = static function ( $value ): string {
	if ( ! is_string( $value ) ) {
		return '';
	}
	$value = trim( $value );
	$forms = array(
		'/^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i',
		'/^var\(--wp--preset--color--[a-z0-9-]+\)$/i',
		'/^[a-z]+$/i',
	);
	foreach ( $forms as $form ) {
		if ( preg_match( $form, $value ) ) {
			return $value;
		}
	}
	return '';
};

/**
 * Inline style exposing a slide's horizontal Cover padding to the edge-arrow
 * lane (chrome.css), which tops the content up only by any shortfall.
 *
 * The Cover's own padding is the control: set in its Dimensions panel it
 * wins, falling back to the theme's global Cover padding, then core's 1em.
 * Values run through the style engine, which resolves presets and filters
 * unsafe CSS.
 *
 * @param array<string, mixed> $attrs Cover block attributes.
 * @return string Custom property declarations, or '' when nothing resolves.
 */
$hero_slide_padding_style = static function ( array $attrs ): string {
	static $global_padding = null;
	if ( null === $global_padding ) {
		$global_padding = wp_get_global_styles( array( 'spacing', 'padding' ), array( 'block_name' => 'core/cover' ) );
	}
	$sides = array();
	foreach ( array( $global_padding, $attrs['style']['spacing']['padding'] ?? null ) as $padding ) {
		if ( is_string( $padding ) && '' !== $padding ) {
			$padding = array(
				'left'  => $padding,
				'right' => $padding,
			);
		}
		if ( ! is_array( $padding ) ) {
			continue;
		}
		foreach ( array( 'left', 'right' ) as $side ) {
			if ( isset( $padding[ $side ] ) && is_string( $padding[ $side ] ) && '' !== $padding[ $side ] ) {
				$sides[ $side ] = $padding[ $side ];
			}
		}
	}
	if ( array() === $sides ) {
		return '';
	}
	$styles = wp_style_engine_get_styles( array( 'spacing' => array( 'padding' => $sides ) ) );
	$css    = '';
	foreach ( $styles['declarations'] ?? array() as $property => $value ) {
		// The style engine resolves presets but passes a smuggled `;` through,
		// so only lengths, presets and calc()/clamp()-style math get in.
		$value = trim( (string) $value );
		if ( ! preg_match( '/^[a-z0-9.%+*\/(),\s-]+$/i', $value ) ) {
			continue;
		}
		if ( in_array( $property, array( 'padding-left', 'padding-right' ), true ) ) {
			$css .= '--aa-hero-pad-' . substr( $property, 8 ) . ':' . $value . ';';
		}
	}
	return $css;
};

$hero_transition = $hero_enum( $attributes['transition'] ?? 'slide', array( 'slide', 'fade', 'crossfade' ), 'slide' );

$hero_min_height = (string) ( $attributes['minHeight'] ?? '85svh' );
if ( ! preg_match( '/^\d+(?:\.\d+)?(?:px|rem|em|vh|svh|lvh|dvh|%)$/', $hero_min_height ) ) {
	$hero_min_height = '85svh';
}

$hero_autoplay       = ! empty( $attributes['autoplay'] );
$hero_autoplay_speed = isset( $attributes['autoplaySpeed'] ) ? (int) $attributes['autoplaySpeed'] : 6000;
$hero_autoplay_speed = max( 1000, $hero_autoplay_speed );
$hero_loop           = ! isset( $attributes['loop'] ) || (bool) $attributes['loop'];
$hero_pause_hover    = ! isset( $attributes['pauseOnHover'] ) || (bool) $attributes['pauseOnHover'];

$hero_transition_ms = isset( $attributes['transitionMs'] ) ? (int) $attributes['transitionMs'] : 700;
$hero_transition_ms = min( 3000, max( 100, $hero_transition_ms ) );

$hero_show_arrows = ! isset( $attributes['showArrows'] ) || (bool) $attributes['showArrows'];
$hero_arrow_pos   = $hero_enum( $attributes['arrowPosition'] ?? 'edges', array( 'edges', 'bottom' ), 'edges' );

$hero_pagination = $hero_enum(
	$attributes['pagination'] ?? 'dots',
	array( 'dots', 'lines', 'numbers', 'fraction', 'thumbnails', 'none' ),
	'dots'
);

$hero_show_progress = ! isset( $attributes['showProgress'] ) || (bool) $attributes['showProgress'];
$hero_deep_link     = ! empty( $attributes['deepLink'] );

// Shared with motion.ts via motion-variants.json (single source of truth).
$hero_motion_variants_file = __DIR__ . '/motion-variants.json';
$hero_motion_variants      = array();
$hero_motion_decoded       = wp_json_file_decode(
	$hero_motion_variants_file,
	array( 'associative' => true )
);
if ( is_array( $hero_motion_decoded ) ) {
	$hero_motion_variants = array_values(
		array_filter(
			$hero_motion_decoded,
			static fn( $v ): bool => is_string( $v ) && '' !== $v
		)
	);
}

$hero_motion_mode = $hero_enum(
	$attributes['motion'] ?? $attributes['kenBurns'] ?? 'alternate',
	array_merge( array( 'none' ), $hero_motion_variants, array( 'alternate', 'random' ) ),
	'alternate'
);

$hero_motion_duration = isset( $attributes['motionDuration'] )
	? (float) $attributes['motionDuration']
	: ( isset( $attributes['kenBurnsDuration'] ) ? (float) $attributes['kenBurnsDuration'] : 12.0 );
$hero_motion_duration = min( 60.0, max( 4.0, $hero_motion_duration ) );

$hero_content_anim = $hero_enum( $attributes['contentAnimation'] ?? 'fade-up', array( 'none', 'fade-up', 'clip', 'blur' ), 'fade-up' );

/**
 * Background motion variant for a slide. Variants are rendered into slide
 * classes server-side (the client never recomputes them), so this is the
 * single source of truth for `alternate`/`random` assignment.
 *
 * `alternate` keeps the legacy zoom-in / zoom-out pair for existing content.
 * `random` picks deterministically from the full motion set.
 *
 * @param string   $mode     Carousel motion mode.
 * @param int      $index    Zero-based slide index.
 * @param string[] $variants Concrete motion variants.
 * @return string|null Variant slug or null when motion is off.
 */
$hero_motion_variant_for = static function ( string $mode, int $index, array $variants ): ?string {
	$count = count( $variants );
	if ( 0 === $count ) {
		return null;
	}

	if ( in_array( $mode, $variants, true ) ) {
		return $mode;
	}

	if ( 'alternate' === $mode ) {
		return 0 === $index % 2 ? 'zoom-in' : 'zoom-out';
	}

	if ( 'random' === $mode ) {
		// Deterministic per index (uint32 wrap, >> 13 folds high bits).
		$hashed = ( ( ( $index + 1 ) * 2654435761 ) % 4294967296 ) >> 13;
		return $variants[ $hashed % $count ];
	}

	return null;
};

/**
 * Whether a slide is inside its scheduled visibility window.
 *
 * `aaHeroStart` / `aaHeroEnd` are `datetime-local` strings interpreted in the
 * site timezone. Either bound is optional; a missing/unparseable bound is
 * treated as open. NOTE: this is evaluated at render time, so a full-page
 * cache can serve a slide past its window until the cache is purged.
 *
 * @param array             $attrs Cover block attributes.
 * @param DateTimeImmutable $now   Current site-timezone moment.
 * @return bool
 */
$hero_in_window = static function ( array $attrs, DateTimeImmutable $now ): bool {
	$tz    = wp_timezone();
	$start = empty( $attrs['aaHeroStart'] ) ? false : date_create_immutable( (string) $attrs['aaHeroStart'], $tz );
	$end   = empty( $attrs['aaHeroEnd'] ) ? false : date_create_immutable( (string) $attrs['aaHeroEnd'], $tz );
	if ( $start instanceof DateTimeImmutable && $now < $start ) {
		return false;
	}
	if ( $end instanceof DateTimeImmutable && $now >= $end ) {
		return false;
	}
	return true;
};

// Collect the cover inner blocks (skipping any outside their schedule) so we
// can wrap each rendered slide.
$hero_now    = current_datetime();
$hero_slides = array();
foreach ( $block->inner_blocks as $hero_inner_block ) {
	if ( ! $hero_inner_block instanceof WP_Block || 'core/cover' !== $hero_inner_block->name ) {
		continue;
	}
	if ( ! $hero_in_window( $hero_inner_block->parsed_block['attrs'] ?? array(), $hero_now ) ) {
		continue;
	}
	$hero_slides[] = $hero_inner_block;
}

$hero_count = count( $hero_slides );
if ( 0 === $hero_count ) {
	return;
}

$hero_root_classes = array(
	'aa-hero',
	'aa-hero--' . $hero_transition,
	'aa-hero--arrows-' . $hero_arrow_pos,
);
// Edge arrows float over the slides, so their lane is reserved only when
// they actually render.
$hero_edge_lane = $hero_show_arrows && $hero_count > 1 && 'edges' === $hero_arrow_pos;
if ( $hero_edge_lane ) {
	$hero_root_classes[] = 'aa-hero--edge-lane';
}
if ( 'none' !== $hero_content_anim ) {
	$hero_root_classes[] = 'aa-hero--content-' . $hero_content_anim;
}
if ( $hero_autoplay ) {
	$hero_root_classes[] = 'aa-hero--autoplay';
	$hero_root_classes[] = 'is-playing';
}

// Chrome theming — attribute colors flow through CSS custom properties;
// defaults in style.css bind to the adaptive --aa-* palette.
$hero_style_parts = array(
	sprintf( '--aa-hero-min-height: %s;', esc_attr( $hero_min_height ) ),
	sprintf( '--aa-hero-transition-ms: %dms;', $hero_transition_ms ),
	sprintf( '--aa-hero-motion-duration: %ss;', esc_attr( (string) $hero_motion_duration ) ),
	sprintf( '--aa-hero-autoplay-ms: %dms;', $hero_autoplay_speed ),
);
$hero_color_vars  = array(
	'arrowColor'     => '--aa-hero-arrow-color',
	'arrowBg'        => '--aa-hero-arrow-bg',
	'dotColor'       => '--aa-hero-dot-color',
	'dotActiveColor' => '--aa-hero-dot-active-color',
);
foreach ( $hero_color_vars as $hero_attr_key => $hero_css_var ) {
	$hero_color = $hero_css_color( $attributes[ $hero_attr_key ] ?? '' );
	if ( '' !== $hero_color ) {
		$hero_style_parts[] = sprintf( '%s: %s;', $hero_css_var, esc_attr( $hero_color ) );
	}
}

// Initialize the slide bindings before WordPress processes them on the server.
$hero_is_active   = static function (): bool {
	$context = wp_interactivity_get_context();
	return ( $context['slideIndex'] ?? -1 ) === ( $context['activeIndex'] ?? 0 );
};
$hero_slide_inert = static fn(): bool => 'slide' !== ( wp_interactivity_get_context()['transition'] ?? 'slide' ) && ! $hero_is_active();
wp_interactivity_state(
	'aggressive-blocks/hero-carousel',
	array(
		'isActiveSlide'   => $hero_is_active,
		'slideInert'      => $hero_slide_inert,
		'ariaHiddenSlide' => static fn(): string => $hero_slide_inert() ? 'true' : 'false',
		'slideTabindex'   => static fn(): string => $hero_slide_inert() ? '-1' : '0',
	)
);

$hero_wrapper_attrs = array(
	'class'                => implode( ' ', $hero_root_classes ),
	'role'                 => 'region',
	'aria-roledescription' => 'carousel',
	'aria-label'           => __( 'Hero slideshow', 'aggressive-blocks' ),
	'style'                => implode( ' ', $hero_style_parts ),
	'data-wp-interactive'  => 'aggressive-blocks/hero-carousel',
	'data-wp-context'      => (string) wp_json_encode(
		array(
			'activeIndex'   => 0,
			'displayIndex'  => 0,
			'slideIndex'    => 0,
			'isPlaying'     => $hero_autoplay,
			'isPaused'      => false,
			'autoplay'      => $hero_autoplay,
			'autoplaySpeed' => $hero_autoplay_speed,
			'loop'          => $hero_loop,
			'pauseOnHover'  => $hero_pause_hover,
			'count'         => $hero_count,
			'transition'    => $hero_transition,
			'deepLink'      => $hero_deep_link,
			'i18n'          => array(
				'play'  => __( 'Play slideshow', 'aggressive-blocks' ),
				'pause' => __( 'Pause slideshow', 'aggressive-blocks' ),
				/* translators: 1: current slide number, 2: total slide count. Announced by screen readers. */
				'slide' => __( 'Slide %1$s of %2$s', 'aggressive-blocks' ),
			),
		)
	),
	'data-wp-init'         => 'callbacks.init',
	'data-wp-on--keydown'  => 'actions.handleKeydown',
	'data-wp-on--focusin'  => 'actions.pauseFocus',
	'data-wp-on--focusout' => 'actions.resumeFocus',
);
if ( $hero_autoplay && $hero_pause_hover ) {
	$hero_wrapper_attrs['data-wp-on--mouseenter'] = 'actions.pause';
	$hero_wrapper_attrs['data-wp-on--mouseleave'] = 'actions.resume';
}

/**
 * Tune cover slide images for LCP and editor resolution.
 *
 * Prioritize the first Cover background. Later native slides can use browser
 * lazy loading, but fade/crossfade slides share the same viewport box and
 * need their URLs deferred until the view module requests them.
 *
 * Cover background images resolve from the editor `sizeSlug` (default
 * `full`) and carry the attachment's full srcset, so each device fetches
 * only the resolution it needs instead of always the original. Pre-seeding
 * srcset/sizes also stops `wp_filter_content_tags` replacing them with a
 * content-width-capped set. `sizes` accounts for object-fit: cover — in a
 * slide taller than the image's aspect ratio the image renders wider than
 * the viewport (up to viewport height × aspect ratio).
 *
 * @param string $html        Rendered cover HTML.
 * @param bool   $first       Whether this is the first slide.
 * @param array  $cover_attrs Cover block attributes.
 * @param bool   $stacked     Whether the carousel uses a stacked transition.
 * @return string
 */
$hero_tune_images = static function ( string $html, bool $first, array $cover_attrs, bool $stacked ): string {
	if ( ! class_exists( '\WP_HTML_Tag_Processor' ) ) {
		return $html;
	}

	// Prefer the live attachment URL for sizeSlug so frontend matches the
	// editor even when saved HTML drifted.
	$resolved  = null;
	$id        = ! empty( $cover_attrs['id'] ) ? (int) $cover_attrs['id'] : 0;
	$size_slug = ! empty( $cover_attrs['sizeSlug'] ) ? (string) $cover_attrs['sizeSlug'] : 'full';
	if ( $id > 0 ) {
		$image = wp_get_attachment_image_src( $id, $size_slug );
		if ( is_array( $image ) && ! empty( $image[0] ) ) {
			$resolved = array(
				'url'    => (string) $image[0],
				'width'  => isset( $image[1] ) ? (int) $image[1] : 0,
				'height' => isset( $image[2] ) ? (int) $image[2] : 0,
			);
		}
	}
	if ( null === $resolved && ! empty( $cover_attrs['url'] ) ) {
		$resolved = array(
			'url'    => (string) $cover_attrs['url'],
			'width'  => 0,
			'height' => 0,
		);
	}

	$processor = new \WP_HTML_Tag_Processor( $html );
	while ( $processor->next_tag( array( 'tag_name' => 'IMG' ) ) ) {
		$class_name = (string) ( $processor->get_attribute( 'class' ) ?? '' );
		if ( ! str_contains( $class_name, 'wp-block-cover__image-background' ) ) {
			continue;
		}

		if ( null !== $resolved ) {
			$processor->set_attribute( 'src', $resolved['url'] );
			if ( $resolved['width'] > 0 ) {
				$processor->set_attribute( 'width', (string) $resolved['width'] );
			}
			if ( $resolved['height'] > 0 ) {
				$processor->set_attribute( 'height', (string) $resolved['height'] );
			}
			$srcset = $id > 0 ? wp_get_attachment_image_srcset( $id, $size_slug ) : false;
			if ( is_string( $srcset ) && '' !== $srcset ) {
				$processor->set_attribute( 'srcset', $srcset );
			} elseif ( $resolved['width'] > 0 ) {
				$processor->set_attribute(
					'srcset',
					sprintf( '%s %dw', $resolved['url'], $resolved['width'] )
				);
			} else {
				$processor->remove_attribute( 'srcset' );
			}

			$processor->set_attribute( 'sizes', '100vw' );
			if ( $resolved['width'] > 0 && $resolved['height'] > 0 ) {
				$processor->set_attribute(
					'sizes',
					sprintf( 'max(100vw, %svh)', round( 100 * $resolved['width'] / $resolved['height'], 2 ) )
				);
			}
		}

		$processor->set_attribute( 'decoding', 'async' );
		if ( $first ) {
			$processor->remove_attribute( 'loading' );
			$processor->set_attribute( 'fetchpriority', 'high' );
		} else {
			$processor->set_attribute( 'fetchpriority', 'low' );
			if ( $stacked ) {
				$src = $processor->get_attribute( 'src' );
				if ( is_string( $src ) && '' !== $src ) {
					$processor->set_attribute( 'data-aa-hero-image-url', $src );
					$processor->remove_attribute( 'src' );
					$srcset = $processor->get_attribute( 'srcset' );
					if ( is_string( $srcset ) && '' !== $srcset ) {
						$processor->set_attribute( 'data-aa-hero-image-candidates', $srcset );
						$processor->remove_attribute( 'srcset' );
					}
					$processor->set_attribute( 'loading', 'eager' );
				}
			} else {
				$processor->set_attribute( 'loading', 'lazy' );
				// The absolutely positioned Cover media is sized in CSS. Keep
				// its height hint but omit width so core won't prepend sizes=auto,
				// which undersizes object-fit: cover images in tall slides.
				if ( is_string( $processor->get_attribute( 'height' ) ) ) {
					$processor->remove_attribute( 'width' );
				}
			}
		}
		break;
	}
	return $processor->get_updated_html();
};

/**
 * Build a decorative thumbnail for the thumbnails pagination style.
 *
 * Prefers the Cover's attachment (sized `thumbnail`), falls back to its raw
 * media URL, then to a color swatch for media-less (color-only) slides.
 *
 * @param array $cover_attrs Cover block attributes.
 * @return string Escaped thumbnail markup.
 */
$hero_slide_thumb = static function ( array $cover_attrs ) use ( $hero_css_color ): string {
	if ( ! empty( $cover_attrs['id'] ) ) {
		$img = wp_get_attachment_image(
			(int) $cover_attrs['id'],
			'thumbnail',
			false,
			array(
				'class'   => 'aa-hero__thumb',
				'alt'     => '',
				'loading' => 'lazy',
			)
		);
		if ( '' !== $img ) {
			return $img;
		}
	}
	if ( ! empty( $cover_attrs['url'] ) ) {
		return sprintf(
			'<img class="aa-hero__thumb" src="%s" alt="" loading="lazy" decoding="async" />',
			esc_url( (string) $cover_attrs['url'] )
		);
	}
	$swatch = $hero_css_color( $cover_attrs['customOverlayColor'] ?? '' );
	return sprintf(
		'<span class="aa-hero__thumb aa-hero__thumb--swatch"%s></span>',
		'' !== $swatch ? ' style="background:' . esc_attr( $swatch ) . '"' : ''
	);
};
?>
<section <?php echo get_block_wrapper_attributes( $hero_wrapper_attrs ); ?>>
	<div class="aa-hero__viewport">
		<div class="aa-hero__track">
			<?php foreach ( $hero_slides as $hero_index => $hero_slide_block ) : ?>
				<?php
				$hero_slide_classes = array( 'aa-hero__slide' );
				if ( 0 === $hero_index ) {
					$hero_slide_classes[] = 'is-active';
				}
				$hero_variant = $hero_motion_variant_for( $hero_motion_mode, $hero_index, $hero_motion_variants );
				// Per-slide override (from the Cover's "Hero Slide" panel) wins
				// over the carousel-level background motion when set.
				$hero_slide_attrs  = $hero_slide_block->parsed_block['attrs'] ?? array();
				$hero_slide_motion = $hero_slide_attrs['aaHeroMotion']
					?? $hero_slide_attrs['aaHeroKenBurns']
					?? '';
				if ( 'none' === $hero_slide_motion ) {
					$hero_variant = null;
				} elseif ( in_array( $hero_slide_motion, $hero_motion_variants, true ) ) {
					$hero_variant = $hero_slide_motion;
				}
				if ( null !== $hero_variant ) {
					$hero_slide_classes[] = 'aa-hero__slide--motion-' . $hero_variant;
				}
				$hero_slide_html = Inner_Block_Renderer::render( $block, $hero_slide_block );
				$hero_slide_html = $hero_tune_images( $hero_slide_html, 0 === $hero_index, $hero_slide_attrs, 'slide' !== $hero_transition );

				// Pre-hydration a11y for stacked modes: only slide 1 is reachable.
				$hero_is_hidden = 'slide' !== $hero_transition && 0 !== $hero_index;

				$hero_slide_style = $hero_edge_lane ? $hero_slide_padding_style( $hero_slide_attrs ) : '';
				?>
				<div
					class="<?php echo esc_attr( implode( ' ', $hero_slide_classes ) ); ?>"
					<?php echo '' !== $hero_slide_style ? 'style="' . esc_attr( $hero_slide_style ) . '"' : ''; ?>
					role="group"
					aria-roledescription="slide"
					<?php /* translators: 1: current slide number, 2: total slide count. */ ?>
					aria-label="<?php echo esc_attr( sprintf( __( '%1$s of %2$s', 'aggressive-blocks' ), $hero_index + 1, $hero_count ) ); ?>"
					<?php echo $hero_is_hidden ? 'inert aria-hidden="true"' : ''; ?>
					tabindex="<?php echo ( 'slide' === $hero_transition || 0 === $hero_index ) ? '0' : '-1'; ?>"
					data-wp-context='<?php echo esc_attr( (string) wp_json_encode( array( 'slideIndex' => $hero_index ) ) ); ?>'
					data-wp-class--is-active="state.isActiveSlide"
					data-wp-bind--inert="state.slideInert"
					data-wp-bind--aria-hidden="state.ariaHiddenSlide"
					data-wp-bind--tabindex="state.slideTabindex"
				>
					<?php echo aggressive_blocks_trusted_html( $hero_slide_html ); ?>
				</div>
			<?php endforeach; ?>
		</div>

		<?php if ( $hero_show_arrows && $hero_count > 1 ) : ?>
			<div class="aa-hero__arrows aa-hero__arrows--<?php echo esc_attr( $hero_arrow_pos ); ?>">
				<button
					type="button"
					class="aa-hero__arrow aa-hero__arrow--prev aa-icon-button aa-icon-button--only"
					aria-label="<?php esc_attr_e( 'Previous slide', 'aggressive-blocks' ); ?>"
					data-wp-on--click="actions.prev"
					data-wp-bind--aria-disabled="state.prevDisabled"
				>
					<?php
					aggressive_blocks_render_icon(
						'chevron-left',
						array(
							'width'  => 24,
							'height' => 24,
						)
					);
					?>
				</button>
				<button
					type="button"
					class="aa-hero__arrow aa-hero__arrow--next aa-icon-button aa-icon-button--only"
					aria-label="<?php esc_attr_e( 'Next slide', 'aggressive-blocks' ); ?>"
					data-wp-on--click="actions.next"
					data-wp-bind--aria-disabled="state.nextDisabled"
				>
					<?php
					aggressive_blocks_render_icon(
						'chevron-right',
						array(
							'width'  => 24,
							'height' => 24,
						)
					);
					?>
				</button>
			</div>
		<?php endif; ?>

		<?php if ( ( 'none' !== $hero_pagination || $hero_autoplay ) && $hero_count > 1 ) : ?>
			<div class="aa-hero__bar">
				<?php if ( 'fraction' === $hero_pagination ) : ?>
					<span class="aa-hero__fraction" data-wp-text="state.fraction" aria-hidden="true">1 / <?php echo (int) $hero_count; ?></span>
				<?php elseif ( 'none' !== $hero_pagination ) : ?>
					<div class="aa-hero__pagination aa-hero__pagination--<?php echo esc_attr( $hero_pagination ); ?><?php echo $hero_show_progress && $hero_autoplay ? ' aa-hero__pagination--progress' : ''; ?>" role="group" aria-label="<?php esc_attr_e( 'Choose slide', 'aggressive-blocks' ); ?>">
						<?php for ( $hero_dot = 0; $hero_dot < $hero_count; $hero_dot++ ) : ?>
							<button
								type="button"
								class="aa-hero__dot"
								<?php /* translators: %s: slide number. */ ?>
								aria-label="<?php echo esc_attr( sprintf( __( 'Go to slide %s', 'aggressive-blocks' ), $hero_dot + 1 ) ); ?>"
								<?php echo 0 === $hero_dot ? 'aria-current="true"' : ''; ?>
								data-wp-context='<?php echo esc_attr( (string) wp_json_encode( array( 'slideIndex' => $hero_dot ) ) ); ?>'
								data-wp-on--click="actions.goTo"
								data-wp-bind--aria-current="state.ariaCurrentDot"
							>
								<?php if ( 'numbers' === $hero_pagination ) : ?>
									<span class="aa-hero__dot-number"><?php echo (int) ( $hero_dot + 1 ); ?></span>
								<?php elseif ( 'thumbnails' === $hero_pagination ) : ?>
									<?php echo aggressive_blocks_trusted_html( $hero_slide_thumb( $hero_slides[ $hero_dot ]->parsed_block['attrs'] ?? array() ) ); ?>
								<?php endif; ?>
							</button>
						<?php endfor; ?>
					</div>
				<?php endif; ?>

				<?php if ( $hero_autoplay ) : ?>
					<button
						type="button"
						class="aa-hero__play aa-icon-button aa-icon-button--only"
						aria-label="<?php esc_attr_e( 'Pause slideshow', 'aggressive-blocks' ); ?>"
						data-wp-on--click="actions.togglePlay"
						data-wp-bind--aria-label="state.playLabel"
						data-wp-class--is-playing="state.isPlayingClass"
					>
						<span class="aa-hero__play-icon aa-hero__play-icon--play">
							<?php
							aggressive_blocks_render_icon(
								'play',
								array(
									'width'  => 16,
									'height' => 16,
								)
							);
							?>
						</span>
						<span class="aa-hero__play-icon aa-hero__play-icon--pause">
							<?php
							aggressive_blocks_render_icon(
								'pause',
								array(
									'width'  => 16,
									'height' => 16,
								)
							);
							?>
						</span>
					</button>
				<?php endif; ?>
			</div>
		<?php endif; ?>
	</div>

	<div
		class="aa-hero__live"
		aria-atomic="true"
		aria-live="polite"
		data-wp-bind--aria-live="state.ariaLive"
	></div>
</section>
