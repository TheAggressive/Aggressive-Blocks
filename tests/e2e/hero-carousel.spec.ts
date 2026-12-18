import { test, expect, type Page } from '@playwright/test';
import { openPageEditor, publishAndGetUrl, deletePage } from './helpers';

/** Insert a hero carousel with three slides, publish, and return the page. */
async function publishCarousel(
  page: Page,
  attributes: Record<string, unknown>,
  coverAttributes: Record<string, unknown> | Array<Record<string, unknown>> = {}
): Promise<{ id: number; url: string }> {
  await openPageEditor(page);
  await page.evaluate(
    async ([attrs, cover]) => {
      const { createBlock } = window.wp.blocks;
      const slides = ['One', 'Two', 'Three'].map((label, index) =>
        createBlock(
          'core/cover',
          {
            dimRatio: 0,
            minHeight: 320,
            ...(Array.isArray(cover) ? cover[index] : cover),
          },
          [createBlock('core/paragraph', { content: `Slide ${label}` })]
        )
      );
      window.wp.data
        .dispatch('core/block-editor')
        .insertBlock(
          createBlock('aggressive-blocks/hero-carousel', attrs, slides)
        );
      await new Promise(r => setTimeout(r, 400));
    },
    [attributes, coverAttributes] as const
  );
  return publishAndGetUrl(page);
}

test.describe('Hero Carousel — front end', () => {
  let pageId = 0;

  test.afterEach(async ({ page }) => {
    await deletePage(page, pageId);
    pageId = 0;
  });

  test('renders carousel region and next control', async ({ page }) => {
    await openPageEditor(page);

    await page.evaluate(async () => {
      const { createBlock } = window.wp.blocks;
      const slide = createBlock('core/cover', { dimRatio: 0, minHeight: 320 }, [
        createBlock('core/paragraph', { content: 'Slide one' }),
      ]);
      const slideTwo = createBlock(
        'core/cover',
        { dimRatio: 0, minHeight: 320 },
        [createBlock('core/paragraph', { content: 'Slide two' })]
      );
      const carousel = createBlock(
        'aggressive-blocks/hero-carousel',
        { autoplay: false, transition: 'fade' },
        [slide, slideTwo]
      );
      window.wp.data.dispatch('core/block-editor').insertBlock(carousel);
      await new Promise(r => setTimeout(r, 400));
    });

    const { id, url } = await publishAndGetUrl(page);
    pageId = id;
    await page.goto(url);

    const region = page
      .locator('[data-wp-interactive="aggressive-blocks/hero-carousel"]')
      .first();
    await region.waitFor();
    await expect(region).toHaveAttribute('role', 'region');
    await expect(region).toHaveAttribute('aria-roledescription', 'carousel');

    const slides = region.locator('.aa-hero__slide');
    await expect(slides.nth(0)).toHaveClass(/\bis-active\b/);

    const next = region.locator('[data-wp-on--click="actions.next"]').first();
    await next.click();
    await expect(slides.nth(1)).toHaveClass(/\bis-active\b/);
    await expect(slides.nth(0)).not.toHaveClass(/\bis-active\b/);

    const firstDot = region.locator('.aa-hero__dot').first();
    await firstDot.click();
    await expect(slides.nth(0)).toHaveClass(/\bis-active\b/);
    await expect(firstDot).toHaveAttribute('aria-current', 'true');
  });

  test(
    'keeps the first slide visible before the view module loads',
    { tag: '@webkit' },
    async ({ page }) => {
      const { id, url } = await publishCarousel(page, {
        transition: 'fade',
        autoplay: false,
      });
      pageId = id;
      await page.route(/hero-carousel\/view\.js/, route => route.abort());
      await page.goto(url);

      const slides = page.locator('.aa-hero__slide');
      await expect(slides.first()).toHaveCSS('opacity', '1');
      await expect(slides.first()).toHaveAttribute('tabindex', '0');
      await expect(slides.nth(1)).toHaveCSS('opacity', '0');
      await expect(slides.nth(1)).toHaveAttribute('aria-hidden', 'true');
    }
  );

  test(
    'loads the first cover before prefetching one stacked slide and fetches the selected cover',
    { tag: '@webkit' },
    async ({ page, baseURL }) => {
      const covers = [1, 2, 3].map(index => ({
        url: new URL(`/ab-test-hero-cover-${index}.svg`, baseURL).href,
      }));
      // Serve the placeholder images during editor save as well.
      const svg =
        '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="blue"/></svg>';
      const media = /\/ab-test-hero-cover-[123]\.svg$/u;
      await page.route(media, route =>
        route.fulfill({ contentType: 'image/svg+xml', body: svg })
      );
      const { id, url } = await publishCarousel(
        page,
        { transition: 'fade', autoplay: false, loop: false },
        covers
      );
      pageId = id;

      let finishFirstCover = () => {};
      const firstCover = new Promise<void>(resolve => {
        finishFirstCover = resolve;
      });
      const requests = new Set<string>();
      await page.route(media, async route => {
        const requested = route.request().url();
        requests.add(requested);
        if (requested === covers[0].url) await firstCover;
        await route.fulfill({ contentType: 'image/svg+xml', body: svg });
      });

      const images = page.locator('.aa-hero .wp-block-cover__image-background');
      try {
        await page.goto(url, { waitUntil: 'domcontentloaded' });
        await expect.poll(() => requests.has(covers[0].url)).toBe(true);
        await expect(images.nth(0)).toHaveAttribute('fetchpriority', 'high');
        await expect(images.nth(1)).toHaveAttribute(
          'data-aa-hero-image-url',
          covers[1].url
        );
        await expect(images.nth(2)).toHaveAttribute(
          'data-aa-hero-image-url',
          covers[2].url
        );
        expect([...requests]).toEqual([covers[0].url]);
      } finally {
        finishFirstCover();
      }

      await expect.poll(() => requests.has(covers[1].url)).toBe(true);
      expect(requests.has(covers[2].url)).toBe(false);
      await page.locator('.aa-hero__dot').nth(2).click();
      await expect.poll(() => requests.has(covers[2].url)).toBe(true);
      await expect(images.nth(2)).toHaveAttribute('src', covers[2].url);
    }
  );

  test(
    'opens the deep-linked slide in looping slide mode',
    { tag: '@webkit' },
    async ({ page }) => {
      const { id, url } = await publishCarousel(page, {
        anchor: 'e2e-hero',
        deepLink: true,
        transition: 'slide',
        loop: true,
      });
      pageId = id;
      await page.goto(`${url}#e2e-hero-slide-3`);

      const slides = page.locator(
        '#e2e-hero .aa-hero__slide:not([data-aa-hero-clone])'
      );
      await expect(slides.nth(2)).toHaveClass(/\bis-active\b/);
      // Past the edge-clone re-align frame and the scroll settle.
      await page.waitForTimeout(1000);
      await expect(slides.nth(2)).toHaveClass(/\bis-active\b/);
      await expect(page).toHaveURL(/#e2e-hero-slide-3$/);
    }
  );

  test('keeps autoplay paused while hovered after an arrow click', async ({
    page,
  }) => {
    const { id, url } = await publishCarousel(page, {
      autoplay: true,
      autoplaySpeed: 1000,
      pauseOnHover: true,
      transition: 'fade',
    });
    pageId = id;
    await page.goto(url);

    const region = page
      .locator('[data-wp-interactive="aggressive-blocks/hero-carousel"]')
      .first();
    const slides = region.locator('.aa-hero__slide');
    const next = region.locator('.aa-hero__arrow--next');

    await next.hover();
    await expect(region).not.toHaveClass(/\bis-playing\b/);
    const before = await slides.evaluateAll(els =>
      els.findIndex(el => el.classList.contains('is-active'))
    );
    const target = slides.nth((before + 1) % 3);

    await next.click();
    await expect(target).toHaveClass(/\bis-active\b/);

    // Well past the post-click delay and a full dwell, pointer still over it.
    await page.waitForTimeout(2500);
    await expect(target).toHaveClass(/\bis-active\b/);
    await expect(region).not.toHaveClass(/\bis-playing\b/);
  });

  test(
    'keeps focus on an arrow that reaches the end of a non-looping run',
    { tag: '@webkit' },
    async ({ page }) => {
      const { id, url } = await publishCarousel(page, {
        autoplay: false,
        loop: false,
        transition: 'fade',
      });
      pageId = id;
      await page.goto(url);

      const region = page
        .locator('[data-wp-interactive="aggressive-blocks/hero-carousel"]')
        .first();
      const slides = region.locator('.aa-hero__slide');
      const prev = region.locator('.aa-hero__arrow--prev');
      const next = region.locator('.aa-hero__arrow--next');

      // Disabled on the first slide, but still reachable by keyboard.
      await expect(prev).toBeDisabled();
      await next.focus();
      await page.keyboard.press('Shift+Tab');
      await expect(prev).toBeFocused();

      await page.keyboard.press('Tab');
      await page.keyboard.press('Enter');
      await expect(slides.nth(1)).toHaveClass(/\bis-active\b/);
      await page.keyboard.press('Enter');
      await expect(slides.nth(2)).toHaveClass(/\bis-active\b/);
      await expect(next).toBeDisabled();
      await expect(next).toBeFocused();

      // A press on the disabled arrow does nothing.
      await page.keyboard.press('Enter');
      await expect(slides.nth(2)).toHaveClass(/\bis-active\b/);
      await expect(next).toBeFocused();
    }
  );

  test('keeps slide copy out from under the edge arrows on a phone', async ({
    page,
  }) => {
    const { id, url } = await publishCarousel(page, {
      autoplay: false,
      transition: 'fade',
    });
    pageId = id;
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(url);

    const region = page
      .locator('[data-wp-interactive="aggressive-blocks/hero-carousel"]')
      .first();
    const copy = region
      .locator('.aa-hero__slide.is-active .wp-block-cover__inner-container > *')
      .first();
    await expect(copy).toBeVisible();

    const text = await copy.boundingBox();
    for (const arrow of ['prev', 'next']) {
      const box = await region
        .locator(`.aa-hero__arrow--${arrow}`)
        .boundingBox();
      expect(text && box, `${arrow} arrow and copy are laid out`).toBeTruthy();
      if (!text || !box) continue;
      const overlaps =
        text.x < box.x + box.width &&
        box.x < text.x + text.width &&
        text.y < box.y + box.height &&
        box.y < text.y + text.height;
      expect(overlaps, `copy overlaps the ${arrow} arrow`).toBe(false);
    }
  });

  test('lets Cover padding control the copy inset above the arrow lane', async ({
    page,
  }) => {
    // Lane = gap (1rem) + icon button (2.75rem) + 1em of the Cover's font.
    const lane = (em: number) => 16 + 44 + em;
    const cases = [
      { padding: '8px', inset: lane },
      { padding: '160px', inset: () => 160 },
    ];
    for (const { padding, inset } of cases) {
      const { id, url } = await publishCarousel(
        page,
        { autoplay: false, transition: 'fade' },
        { style: { spacing: { padding: { left: padding, right: padding } } } }
      );
      pageId = id;
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(url);

      const slide = page.locator('.aa-hero__slide.is-active').first();
      const cover = await slide.locator('> .wp-block-cover').boundingBox();
      const copy = await slide
        .locator('.wp-block-cover__inner-container > *')
        .first()
        .boundingBox();
      const em = await slide
        .locator('> .wp-block-cover')
        .evaluate(el => parseFloat(getComputedStyle(el).fontSize));
      expect(cover && copy, `${padding}: slide is laid out`).toBeTruthy();
      if (!cover || !copy) continue;
      const expected = inset(em);
      expect(copy.x - cover.x, `${padding}: left inset`).toBeCloseTo(
        expected,
        0
      );
      expect(
        cover.x + cover.width - (copy.x + copy.width),
        `${padding}: right inset`
      ).toBeCloseTo(expected, 0);

      await deletePage(page, pageId);
      pageId = 0;
    }
  });
});
