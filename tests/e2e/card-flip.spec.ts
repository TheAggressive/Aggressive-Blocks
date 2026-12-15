import { test, expect, type Page } from '@playwright/test';
import { openPageEditor, publishAndGetUrl, deletePage } from './helpers';

/**
 * Publish a page with one card whose back face holds a link.
 */
async function createCardPage(
  page: Page,
  flipOn: 'hover' | 'click',
  tallFaces = false
) {
  await openPageEditor(page);

  await page.evaluate(
    async ({ mode, tall }) => {
      const { createBlock } = window.wp.blocks;
      const faceContent = (content: string) =>
        tall
          ? createBlock('core/html', {
              content: '<div style="min-height:160px">' + content + '</div>',
            })
          : createBlock('core/paragraph', { content });
      const front = createBlock('aggressive-blocks/card-flip-front', {}, [
        faceContent('FRONT'),
      ]);
      const back = createBlock('aggressive-blocks/card-flip-back', {}, [
        faceContent('<a href="https://example.com">BACK LINK</a>'),
      ]);
      const card = createBlock(
        'aggressive-blocks/card-flip',
        { flipOn: mode },
        [front, back]
      );
      window.wp.data.dispatch('core/block-editor').insertBlock(card);
      await new Promise(r => setTimeout(r, 400));
    },
    { mode: flipOn, tall: tallFaces }
  );

  return publishAndGetUrl(page);
}

async function publishCard(
  page: Page,
  flipOn: 'hover' | 'click'
): Promise<number> {
  const { id, url } = await createCardPage(page, flipOn);
  await page.goto(url);
  await page.locator('.aa-card-flip').first().waitFor();
  return id;
}

function cardParts(page: Page) {
  const card = page.locator('.aa-card-flip').first();
  return {
    card,
    inner: card.locator('.aa-card-flip__inner'),
    front: card.locator('.aa-card-flip__face--front'),
    back: card.locator('.aa-card-flip__face--back'),
    toggle: card.locator('.aa-card-flip__toggle'),
    fallback: card.getByRole('checkbox', { name: 'Show back of card' }),
  };
}

test.describe('Card Flip — front end', () => {
  let pageId = 0;

  test.afterEach(async ({ page }) => {
    await deletePage(page, pageId);
    pageId = 0;
  });

  test('keeps both faces reachable by keyboard when its script fails to load', async ({
    page,
  }) => {
    await page.route('**/card-flip/view.js*', route => route.abort());
    pageId = await publishCard(page, 'click');
    const { card, front, back, toggle, fallback } = cardParts(page);
    const link = back.getByRole('link', { name: 'BACK LINK' });

    await expect(card).not.toHaveClass(/is-interactive/);
    await expect(front).toBeVisible();
    await expect(link).toBeHidden();
    await expect(toggle).toBeHidden();

    await fallback.focus();
    await fallback.press('Space');
    await expect(fallback).toBeChecked();
    await expect(front).toBeHidden();
    await expect(link).toBeVisible();
    await link.focus();
    await expect(link).toBeFocused();
  });

  test(
    'keeps card height, selected face and keyboard focus when a slow script loads',
    { tag: '@webkit' },
    async ({ page }) => {
      const { id, url } = await createCardPage(page, 'click', true);
      pageId = id;
      await page.setViewportSize({ width: 390, height: 844 });

      let releaseModule = () => {};
      const scriptGate = new Promise<void>(resolve => {
        releaseModule = resolve;
      });
      await page.route('**/card-flip/view.js*', async route => {
        await scriptGate;
        await route.continue();
      });

      const { card, back, fallback, toggle } = cardParts(page);
      let before: number;
      try {
        await page.goto(url, { waitUntil: 'commit' });
        await expect(fallback).toBeVisible();
        await fallback.focus();
        await fallback.press('Space');
        await expect(
          back.getByRole('link', { name: 'BACK LINK' })
        ).toBeVisible();
        await expect(fallback).toBeFocused();
        await expect(toggle).toBeHidden();
        before = (await card.boundingBox())!.height;
      } finally {
        releaseModule();
      }

      await expect(card).toHaveClass(/is-interactive/);
      await expect(fallback).toBeHidden();
      await expect(toggle).toHaveAttribute('aria-pressed', 'true');
      await expect(toggle).toBeFocused();
      expect((await card.boundingBox())!.height).toBeCloseTo(before, 0);
    }
  );

  test(
    'flips on click with correct inert + aria-pressed a11y',
    { tag: '@webkit' },
    async ({ page }) => {
      pageId = await publishCard(page, 'click');
      const { card, front, back, toggle } = cardParts(page);

      // Initial: back is inert (out of the tab order), front is not.
      await expect(front).not.toHaveAttribute('inert', /.*/);
      await expect(back).toHaveAttribute('inert', /.*/);
      await expect(toggle).toHaveAttribute('aria-pressed', 'false');

      // Flip.
      await toggle.click();
      await expect(card).toHaveClass(/is-flipped/);
      await expect(card).toHaveClass(/is-interactive/);
      await expect(toggle).toHaveAttribute('aria-pressed', 'true');
      await expect(back).not.toHaveAttribute('inert', /.*/);
      await expect(front).toHaveAttribute('inert', /.*/);

      // Keyboard toggle back.
      await toggle.focus();
      await page.keyboard.press('Enter');
      await expect(card).not.toHaveClass(/is-flipped/);
      await expect(back).toHaveAttribute('inert', /.*/);
    }
  );

  test(
    'Escape turns the card back and keeps focus on the flip control',
    { tag: '@webkit' },
    async ({ page }) => {
      pageId = await publishCard(page, 'click');
      const { card, back, toggle } = cardParts(page);

      await toggle.click();
      // The flip lifts `inert` from the back face a moment after the click, and
      // focus() on an inert element is silently ignored. Wait before focusing.
      await expect(back).not.toHaveAttribute('inert', /.*/);
      const link = back.getByRole('link', { name: 'BACK LINK' });
      await link.focus();
      await expect(link).toBeFocused();

      await page.keyboard.press('Escape');
      await expect(card).not.toHaveClass(/is-flipped/);
      await expect(back).toHaveAttribute('inert', /.*/);
      await expect(toggle).toBeFocused();
    }
  );

  test(
    'hover flip keeps the visible face, inert and aria-pressed in step',
    { tag: '@webkit' },
    async ({ page }) => {
      pageId = await publishCard(page, 'hover');
      const { card, inner, front, back, toggle } = cardParts(page);

      await card.hover();
      await expect(card).toHaveClass(/is-flipped/);
      await expect(toggle).toHaveAttribute('aria-pressed', 'true');
      await expect(back).not.toHaveAttribute('inert', /.*/);

      // Clicking the control while hovered turns the card back for real: the
      // front shows (no leftover :hover rotation) and is the face left open.
      await toggle.click();
      await expect(card).not.toHaveClass(/is-flipped/);
      await expect(toggle).toHaveAttribute('aria-pressed', 'false');
      await expect(front).not.toHaveAttribute('inert', /.*/);
      await expect(back).toHaveAttribute('inert', /.*/);
      await expect
        .poll(() => inner.evaluate(el => getComputedStyle(el).transform))
        .toBe('none');

      // Leaving and re-entering flips it again.
      await page.mouse.move(0, 0);
      await card.hover();
      await expect(card).toHaveClass(/is-flipped/);
      await expect(back.getByRole('link', { name: 'BACK LINK' })).toBeVisible();
    }
  );
});

test.describe('Card Flip — reduced motion', () => {
  let pageId = 0;

  test.afterEach(async ({ page }) => {
    await deletePage(page, pageId);
    pageId = 0;
  });

  /**
   * Computed transition durations of what the block itself animates: the
   * rotating stage and the control's arrow. The control button's own
   * transitions come from the theme, so they are not measured.
   */
  function durations(page: Page) {
    const { inner, toggle } = cardParts(page);
    return Promise.all([
      inner.evaluate(el => getComputedStyle(el).transitionDuration),
      toggle
        .locator('svg')
        .evaluate(el => getComputedStyle(el).transitionDuration),
    ]);
  }

  test('animates the flip by default', async ({ page }) => {
    pageId = await publishCard(page, 'click');
    await page.emulateMedia({ reducedMotion: 'no-preference' });

    expect(await durations(page)).toEqual(['0.6s', '0.3s']);
  });

  test(
    'flips instantly, with the same a11y states, when motion is reduced',
    { tag: '@webkit' },
    async ({ page }) => {
      pageId = await publishCard(page, 'click');
      await page.emulateMedia({ reducedMotion: 'reduce' });
      const { card, inner, back, toggle } = cardParts(page);

      expect(await durations(page)).toEqual(['0s', '0s']);

      await toggle.click();
      await expect(card).toHaveClass(/is-flipped/);
      await expect(toggle).toHaveAttribute('aria-pressed', 'true');
      await expect(back).not.toHaveAttribute('inert', /.*/);
      // No transition was started: the face swap is a jump, not a rotation.
      expect(await inner.evaluate(el => el.getAnimations().length)).toBe(0);
      await expect(back.getByRole('link', { name: 'BACK LINK' })).toBeVisible();
    }
  );
});

test.describe('Card Flip — touch', () => {
  test.use({ hasTouch: true });

  let pageId = 0;

  test.afterEach(async ({ page }) => {
    await deletePage(page, pageId);
    pageId = 0;
  });

  test('tapping the control on a hover card flips it once', async ({
    page,
  }) => {
    pageId = await publishCard(page, 'hover');
    const { card, back, toggle } = cardParts(page);

    await toggle.tap();
    await expect(card).toHaveClass(/is-flipped/);
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect(back).not.toHaveAttribute('inert', /.*/);

    await toggle.tap();
    await expect(card).not.toHaveClass(/is-flipped/);
    await expect(back).toHaveAttribute('inert', /.*/);
  });
});
