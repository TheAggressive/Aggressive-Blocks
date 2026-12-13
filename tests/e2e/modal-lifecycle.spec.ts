import { test, expect } from '@playwright/test';
import { readAnimationAsset } from './animation-assets';

declare global {
  interface Window {
    modalFixture: {
      mount: (scrollDepthTrigger: boolean) => void;
      unmount: () => void;
    };
  }
}

test('rearms a replaced modal and cancels triggers from unmounted dialogs @webkit', async ({
  page,
  baseURL,
}) => {
  await page.setContent(`
    <style>body { min-height: 300vh; }</style>
    <button class="modal-trigger-reused-modal" aria-haspopup="false">Open</button>
  `);
  const adapter = `
    const id = 'reused-modal';
    let root;
    let cleanup;
    export const getContext = () => ({ id });
    export const getElement = () => ({ ref: root });
    export const store = (_name, config) => {
      window.modalFixture = {
        mount(scrollDepthTrigger) {
          root = document.createElement('div');
          root.innerHTML = '<dialog id="' + id + '" class="wp-block-aggressive-apparel-modal__dialog" tabindex="-1">Modal content</dialog>';
          document.body.append(root);
          config.state.modals[id] = { isOpen: false, scrollDepthTrigger, scrollDepthPercent: 50 };
          cleanup = config.actions.init();
        },
        unmount() {
          root.remove();
          cleanup?.();
        }
      };
      return config;
    };
  `;
  await page.addScriptTag({
    type: 'importmap',
    content: JSON.stringify({
      imports: {
        '@wordpress/interactivity':
          'data:text/javascript,' + encodeURIComponent(adapter),
      },
    }),
  });
  await page.addScriptTag({
    type: 'module',
    content: await readAnimationAsset(page, baseURL, 'view.js', 'modal'),
  });
  await page.waitForFunction(() => !!window.modalFixture);

  const dialog = page.locator('#reused-modal');
  const trigger = page.locator('button.modal-trigger-reused-modal');

  await page.evaluate(() => {
    window.modalFixture.mount(true);
    window.scrollTo(0, document.documentElement.scrollHeight);
  });
  await expect(dialog).toHaveJSProperty('open', true);
  await expect(trigger).toHaveAttribute('aria-controls', 'reused-modal');

  await page.evaluate(() => {
    window.modalFixture.unmount();
    window.scrollTo(0, 0);
  });
  await expect(trigger).toHaveAttribute('aria-haspopup', 'false');
  await expect(trigger).not.toHaveAttribute('aria-controls');

  await page.evaluate(() => window.modalFixture.mount(true));
  await expect(dialog).toHaveJSProperty('open', false);
  await page.evaluate(() =>
    window.scrollTo(0, document.documentElement.scrollHeight)
  );
  await expect(dialog).toHaveJSProperty('open', true);

  await page.evaluate(async () => {
    window.modalFixture.unmount();
    window.scrollTo(0, 0);
    window.modalFixture.mount(true);
    window.modalFixture.unmount();
    window.modalFixture.mount(false);
    window.scrollTo(0, document.documentElement.scrollHeight);
    // Allow the scroll event and any queued initial scroll check to run.
    await new Promise(resolve =>
      requestAnimationFrame(() => requestAnimationFrame(resolve))
    );
  });
  await expect(dialog).toHaveJSProperty('open', false);
  await trigger.click();
  await expect(dialog).toHaveJSProperty('open', true);
});
