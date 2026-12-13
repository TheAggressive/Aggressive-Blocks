/// <reference types="@wordpress/interactivity" />
/**
 * Ticker block — Interactivity API store.
 *
 * Pause model mirrors the hero carousel:
 * - `isPaused` — manual play/pause control.
 * - `isHoverHeld` and `isFocusHeld` — independent temporary holds.
 *
 * Accessible control labels live on `context.controlLabel` (not a `state`
 * getter) so SSR directive processing keeps a real name before hydration.
 *
 * @package Aggressive_Blocks
 */

import {
  getContext,
  getElement,
  store,
  withScope,
} from '@wordpress/interactivity';
import { PAUSE_EVENT, PAUSE_STORAGE_KEY } from './constants';
import { isEffectivelyPaused, isTickerPauseControl } from './logic';
import {
  canUseHoverPause,
  readStoredPause,
  whenDocumentFontsReady,
  writeStoredPause,
} from './prefs';
import { destroyTicker, setupTicker } from './runtime';
import type { TickerContext } from './types';

/** Sync the control's accessible name with manual pause / motion lock. */
function syncControlLabel(ctx: TickerContext): void {
  ctx.controlLabel =
    ctx.isPaused || ctx.motionLocked
      ? (ctx.i18n?.play ?? 'Play animation')
      : (ctx.i18n?.pause ?? 'Pause animation');
}

store('aggressive-blocks/ticker', {
  state: {
    get isEffectivelyPaused(): boolean {
      return isEffectivelyPaused(getContext<TickerContext>());
    },
    /** `aria-pressed` reflects the manual control, not a hover hold. */
    get isPausedPressed(): boolean {
      const ctx = getContext<TickerContext>();
      return ctx.isPaused || ctx.motionLocked;
    },
  },
  actions: {
    togglePause() {
      const ctx = getContext<TickerContext>();
      if (ctx.motionLocked) {
        return;
      }

      ctx.isPaused = !ctx.isPaused;
      writeStoredPause(ctx.isPaused);
      document.dispatchEvent(
        new CustomEvent<boolean>(PAUSE_EVENT, { detail: ctx.isPaused })
      );

      // An explicit Play click resumes even while hover or focus holds motion.
      if (!ctx.isPaused) {
        ctx.isHoverHeld = false;
        ctx.isFocusHeld = false;
      }

      syncControlLabel(ctx);
    },
    mouseEnter() {
      const ctx = getContext<TickerContext>();
      if (!ctx.pauseOnHover || !canUseHoverPause()) {
        return;
      }

      ctx.isHoverHeld = true;
    },
    mouseLeave() {
      getContext<TickerContext>().isHoverHeld = false;
    },
    focusIn(event: FocusEvent) {
      // Hold so keyboard users can read moving content — but never when the
      // pause control itself is focused, or Play cannot release the hold.
      getContext<TickerContext>().isFocusHeld = !isTickerPauseControl(
        event.target
      );
    },
    focusOut(event: FocusEvent) {
      const { ref } = getElement();
      const { relatedTarget } = event;
      getContext<TickerContext>().isFocusHeld =
        relatedTarget instanceof Node &&
        !!ref?.contains(relatedTarget) &&
        !isTickerPauseControl(relatedTarget);
    },
  },
  callbacks: {
    init(): (() => void) | void {
      const ctx = getContext<TickerContext>();
      const { ref } = getElement();
      if (!(ref instanceof HTMLElement)) {
        return;
      }

      ctx.isPaused = readStoredPause();
      const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
      const syncMotion = withScope(() => {
        ctx.motionLocked = motionQuery.matches;
        syncControlLabel(ctx);
      });
      syncMotion();
      motionQuery.addEventListener('change', syncMotion);

      // The pause is one site-wide preference: follow it when another ticker
      // on this page (event) or in another tab (storage) is toggled.
      const applyPause = withScope((paused: boolean) => {
        ctx.isPaused = paused;
        syncControlLabel(ctx);
      });
      const handlePauseEvent = (event: Event): void => {
        applyPause((event as CustomEvent<boolean>).detail === true);
      };
      const handleStorage = (event: StorageEvent): void => {
        if (event.key === PAUSE_STORAGE_KEY || event.key === null) {
          applyPause(event.newValue === '1');
        }
      };
      document.addEventListener(PAUSE_EVENT, handlePauseEvent);
      window.addEventListener('storage', handleStorage);

      let cancelled = false;

      whenDocumentFontsReady().then(() => {
        if (!cancelled && ref.isConnected) {
          setupTicker(ref);
        }
      });

      return () => {
        cancelled = true;
        document.removeEventListener(PAUSE_EVENT, handlePauseEvent);
        window.removeEventListener('storage', handleStorage);
        motionQuery.removeEventListener('change', syncMotion);
        destroyTicker(ref);
      };
    },
  },
});
