/// <reference types="@wordpress/interactivity" />

/**
 * Modal Block — Interactivity API store.
 *
 * The panel is a native <dialog>. showModal() owns the top layer, initial
 * focus, focus restore, Escape, and the backdrop. style.css locks background
 * scroll while the dialog is :modal.
 * This store still decides when the dialog opens, plays the exit transition
 * before dialog.close(), and restores the trigger that opened it.
 *
 * @package Aggressive_Blocks
 */

import { store, getContext, getElement } from '@wordpress/interactivity';
import {
  buildExitAnimation,
  calculateScrollDepth,
  canRestoreFocus,
  isExitIntentDismissed,
  markExitIntentDismissed,
  shouldSkipOpenOnLoadOnce,
} from './logic';

// ── Types ────────────────────────────────────────────────────────────────────

interface ModalState {
  isOpen: boolean;
  openOnLoad: boolean;
  openOnLoadOnce: boolean;
  animationDuration: number;
  exitIntentTrigger: boolean;
  exitIntentReshowDays: number;
  scrollDepthTrigger: boolean;
  scrollDepthPercent: number;
}

interface ModalContext {
  id: string;
}

interface ModalStore {
  state: {
    modals: Record<string, ModalState>;
  };
  actions: {
    init: () => (() => void) | void;
    openModal: () => void;
    closeModal: () => void;
  };
}

// ── Module-level references ───────────────────────────────────────────────────

/** Safety buffer added to animationDuration before the finish() fallback fires. */
const FALLBACK_BUFFER_MS = 50;

interface ModalRefs {
  /** Element that had focus before the modal opened; restored on close. */
  triggerElement: HTMLElement | null;
  /** Pending close fallback, cancelled when the modal reopens mid-transition. */
  closeTimer: ReturnType<typeof setTimeout> | null;
  /** Active transition listener, retained so rapid reopen can remove it. */
  transitionEndHandler: ((event: TransitionEvent) => void) | null;
  /** Whether an exit transition is currently in progress. */
  isClosing: boolean;
  /** State collection used by the global Escape handler. */
  modalsState: Record<string, ModalState>;
}

/** Per-modal focus and trap state, keyed by modal ID. */
const modalRefs = new Map<string, ModalRefs>();

/** Open order ensures Escape dismisses only the top-most modal. */
const modalStack: string[] = [];

const mountedModals = new Map<
  string,
  { dialog: HTMLDialogElement; cleanup: () => void }
>();

function getDialog(id: string): HTMLDialogElement | null {
  return mountedModals.get(id)?.dialog ?? null;
}

/** Keep the browser from closing the dialog before the exit transition ends. */
function bindDialogDismiss(
  dialog: HTMLDialogElement,
  signal: AbortSignal
): void {
  const { id } = dialog;
  const requestClose = (): void => {
    const modalsState = modalRefs.get(id)?.modalsState;
    if (modalsState?.[id]?.isOpen) {
      closeModal(id, modalsState);
    }
  };

  dialog.addEventListener(
    'cancel',
    event => {
      event.preventDefault();
      requestClose();
    },
    { signal }
  );

  // A backdrop click is retargeted to the dialog, outside its border box.
  // Ignore clicks on descendants so keyboard activation (clientX 0) is safe.
  // closedby="any" also fires cancel for the same gesture.
  dialog.addEventListener(
    'click',
    event => {
      if (event.target !== dialog) return;
      if (dialog.classList.contains('is-overlay-disabled')) return;
      const rect = dialog.getBoundingClientRect();
      const inside =
        event.clientX >= rect.left &&
        event.clientX <= rect.right &&
        event.clientY >= rect.top &&
        event.clientY <= rect.bottom;
      if (!inside) requestClose();
    },
    { signal }
  );

  // The browser can still close the dialog without our transition: a
  // non-cancelable cancel, or a form with method="dialog" in the content.
  // close fires as a queued task, so after our own dialog.close() it can
  // arrive once the modal has already been reopened. Only a dialog that is
  // still closed needs its state brought in step.
  dialog.addEventListener(
    'close',
    () => {
      if (!dialog.open) requestClose();
    },
    { signal }
  );
}

const TRIGGER_CONTROLS =
  'button, a[href], input[type="button"], input[type="submit"], input[type="reset"]';
const EDITABLE_CONTROLS =
  'input:not([type="button"]):not([type="submit"]):not([type="reset"]), select, textarea, [contenteditable]:not([contenteditable="false"])';

function getExternalTriggers(id: string): HTMLElement[] {
  const classHolders = Array.from(
    document.getElementsByClassName(`modal-trigger-${id}`)
  ).filter((element): element is HTMLElement => element instanceof HTMLElement);
  const targets = new Set<HTMLElement>();

  classHolders.forEach(holder => {
    if (holder.matches(EDITABLE_CONTROLS)) return;
    if (holder.matches(TRIGGER_CONTROLS)) {
      targets.add(holder);
      return;
    }

    const nestedControls =
      holder.querySelectorAll<HTMLElement>(TRIGGER_CONTROLS);
    if (nestedControls.length > 0) {
      nestedControls.forEach(control => targets.add(control));
    } else {
      targets.add(holder);
    }
  });

  return Array.from(targets);
}

/**
 * Bind click / keyboard open behavior and dialog ARIA on external triggers.
 * No aria-expanded: the page is inert while the dialog is open, so the state
 * is never announced, and the dialog pattern does not use it.
 */
function bindExternalTrigger(
  el: HTMLElement,
  id: string,
  modalsState: Record<string, ModalState>,
  signal: AbortSignal
): void {
  const isNativeControl =
    el instanceof HTMLButtonElement ||
    el instanceof HTMLInputElement ||
    (el instanceof HTMLAnchorElement && el.hasAttribute('href'));

  const attributes: Record<string, string> = {
    'aria-haspopup': 'dialog',
    'aria-controls': id,
  };
  if (!isNativeControl && !el.hasAttribute('role')) attributes.role = 'button';
  if (!isNativeControl && !el.hasAttribute('tabindex'))
    attributes.tabindex = '0';

  for (const [name, value] of Object.entries(attributes)) {
    const previous = el.getAttribute(name);
    el.setAttribute(name, value);
    signal.addEventListener(
      'abort',
      () => {
        if (el.getAttribute(name) !== value) return;
        if (previous === null) el.removeAttribute(name);
        else el.setAttribute(name, previous);
      },
      { once: true }
    );
  }

  const open = (event: Event): void => {
    if (
      event.defaultPrevented ||
      (event.target instanceof Element &&
        event.target.closest(EDITABLE_CONTROLS))
    )
      return;
    event.preventDefault();
    openModal(id, modalsState);
  };

  el.addEventListener('click', open, { signal });

  // Anchors use native Enter activation; Space is added for button parity.
  // Custom elements receive both Enter and Space activation.
  if (!(el instanceof HTMLButtonElement) && !(el instanceof HTMLInputElement)) {
    el.addEventListener(
      'keydown',
      event => {
        if (
          event.defaultPrevented ||
          event.isComposing ||
          event.altKey ||
          event.ctrlKey ||
          event.metaKey ||
          event.shiftKey ||
          (event.target instanceof Element &&
            event.target.closest(EDITABLE_CONTROLS))
        )
          return;
        const isSpace = event.key === ' ' || event.key === 'Spacebar';
        const isCustomEnter = !isNativeControl && event.key === 'Enter';
        if ((!isSpace && !isCustomEnter) || event.repeat) {
          return;
        }
        event.preventDefault();
        openModal(id, modalsState);
      },
      { signal }
    );
  }
}

// ── Exit animation engine ─────────────────────────────────────────────────────

let cachedDefaultEase: string | null = null;

/** Read theme motion token (--aa-ease-default) for inline exit transitions. */
function getDefaultEase(): string {
  if (cachedDefaultEase !== null) {
    return cachedDefaultEase;
  }

  const raw = getComputedStyle(document.documentElement)
    .getPropertyValue('--aa-ease-default')
    .trim();

  cachedDefaultEase = raw || 'cubic-bezier(0.4, 0, 0.2, 1)';
  return cachedDefaultEase;
}

function clearExitStyles(dialog: HTMLElement): void {
  dialog.style.removeProperty('transition');
  dialog.style.removeProperty('opacity');
  dialog.style.removeProperty('transform');
  dialog.style.removeProperty('filter');
}

function removeFromModalStack(id: string): void {
  let index = modalStack.lastIndexOf(id);
  while (index !== -1) {
    modalStack.splice(index, 1);
    index = modalStack.lastIndexOf(id);
  }
}

function cancelPendingClose(dialog: HTMLElement | null, refs: ModalRefs): void {
  if (refs.closeTimer !== null) {
    clearTimeout(refs.closeTimer);
    refs.closeTimer = null;
  }
  if (dialog && refs.transitionEndHandler) {
    dialog.removeEventListener('transitionend', refs.transitionEndHandler);
  }
  refs.transitionEndHandler = null;
  refs.isClosing = false;
  if (dialog) clearExitStyles(dialog);
}

// ── Core open / close ─────────────────────────────────────────────────────────

function openModal(id: string, modalsState: Record<string, ModalState>): void {
  if (!id || !modalsState[id]) return;

  // Avoid re-entrancy when already open (e.g. double Space on a trigger).
  if (modalsState[id].isOpen) return;

  const dialogEl = getDialog(id);
  if (!dialogEl?.isConnected) return;
  let refs = modalRefs.get(id);
  if (refs?.isClosing) {
    // The dialog is still modal through the exit transition, so reopening
    // keeps that top layer instead of calling showModal() again.
    cancelPendingClose(dialogEl, refs);
    refs.triggerElement = document.activeElement as HTMLElement | null;
    refs.modalsState = modalsState;
  } else {
    refs = {
      triggerElement: document.activeElement as HTMLElement | null,
      closeTimer: null,
      transitionEndHandler: null,
      isClosing: false,
      modalsState,
    };
    modalRefs.set(id, refs);
  }

  removeFromModalStack(id);
  modalStack.push(id);
  document.dispatchEvent(new CustomEvent('aa:modal:open', { detail: { id } }));

  // Clear any stale exit-animation inline styles from a previous close so
  // the CSS enter animation starts from a clean state.
  clearExitStyles(dialogEl);

  if (!dialogEl.open) {
    dialogEl.showModal();
  }
  void dialogEl.offsetHeight; // Force reflow so the browser captures the "before" state.
  dialogEl.classList.add('is-open');

  modalsState[id].isOpen = true;

  requestAnimationFrame(() => {
    if (getDialog(id) === dialogEl && modalsState[id]?.isOpen) {
      // Focus the dialog so screen readers announce its name before content.
      dialogEl.focus();
    }
  });
}

function closeModal(id: string, modalsState: Record<string, ModalState>): void {
  if (!id || !modalsState[id]?.isOpen) return;

  modalsState[id].isOpen = false;
  document.dispatchEvent(new CustomEvent('aa:modal:close', { detail: { id } }));

  const refs = modalRefs.get(id);
  if (refs) refs.isClosing = true;

  const duration = modalsState[id].animationDuration ?? 300;
  const dialog = getDialog(id);

  // Remove is-open to dismiss backdrop and shell while the exit animation plays.
  dialog?.classList.remove('is-open');

  // Apply exit animation via inline styles — completely independent of the CSS
  // enter-animation classes, so enter and exit can be mixed freely.
  const exitName = dialog?.dataset.exitAnimation ?? 'fade';
  const reducedMotion = window.matchMedia(
    '(prefers-reduced-motion: reduce)'
  ).matches;
  const effectiveDuration = reducedMotion || exitName === 'none' ? 0 : duration;

  if (dialog) {
    const { transition, styles } = buildExitAnimation(
      exitName,
      effectiveDuration,
      getDefaultEase()
    );
    dialog.style.transition = transition;
    Object.assign(dialog.style, styles);
  }

  let done = false;
  const finish = (): void => {
    if (done) return;
    done = true;
    if (refs?.closeTimer !== null && refs?.closeTimer !== undefined) {
      clearTimeout(refs.closeTimer);
      refs.closeTimer = null;
    }
    if (dialog && refs?.transitionEndHandler) {
      dialog.removeEventListener('transitionend', refs.transitionEndHandler);
      refs.transitionEndHandler = null;
    }
    // Clear inline exit styles so the next open starts from clean CSS state.
    if (dialog) clearExitStyles(dialog);
    if (dialog?.open) dialog.close();

    const returnFocus = refs?.triggerElement ?? null;
    if (canRestoreFocus(returnFocus)) {
      returnFocus.focus({ preventScroll: true });
    }

    removeFromModalStack(id);
    if (modalRefs.get(id) === refs) modalRefs.delete(id);
  };

  if (dialog) {
    const handleTransitionEnd = (event: TransitionEvent): void => {
      if (event.target === dialog && event.propertyName === 'opacity') finish();
    };
    if (refs) refs.transitionEndHandler = handleTransitionEnd;
    dialog.addEventListener('transitionend', handleTransitionEnd);
  }

  // Safety fallback: fires if transitionend never occurs (reduced motion, no CSS, etc.).
  const closeTimer = setTimeout(finish, effectiveDuration + FALLBACK_BUFFER_MS);
  if (refs) refs.closeTimer = closeTimer;
}

/**
 * Close the top-most modal on Escape with its exit transition.
 *
 * The native close request would do this through 'cancel', but the browser
 * only lets 'cancel' be prevented once per user activation, so a second
 * Escape (for example, in stacked modals) would skip the transition.
 * Preventing the keydown stops that close request. Runs in the bubble phase
 * and skips keys already handled, so a menu or combobox inside the dialog
 * can use Escape to close itself first.
 */
function handleDocumentKeydown(event: KeyboardEvent): void {
  if (
    event.key !== 'Escape' ||
    event.defaultPrevented ||
    event.isComposing ||
    modalStack.length === 0
  ) {
    return;
  }

  const id = modalStack[modalStack.length - 1];
  const refs = modalRefs.get(id);
  if (!refs) return;

  event.preventDefault();
  if (refs.modalsState[id]?.isOpen) {
    closeModal(id, refs.modalsState);
  }
}

document.addEventListener('keydown', handleDocumentKeydown);

// ── Auto-trigger registry ─────────────────────────────────────────────────────
// Add entries here to wire up new automatic open triggers without touching init().

type TriggerSetup = (
  id: string,
  modals: Record<string, ModalState>,
  signal: AbortSignal
) => void;

const AUTO_TRIGGERS: Array<{ flag: keyof ModalState; setup: TriggerSetup }> = [
  { flag: 'exitIntentTrigger', setup: setupExitIntent },
  { flag: 'scrollDepthTrigger', setup: setupScrollDepthTrigger },
];

// ── Exit intent detection ─────────────────────────────────────────────────────

function setupExitIntent(
  id: string,
  modalsState: Record<string, ModalState>,
  signal: AbortSignal
): void {
  const modal = modalsState[id];
  if (!modal) return;

  if (isExitIntentDismissed(id, modal.exitIntentReshowDays)) return;

  // Arm after 2 seconds to avoid false-triggering on page load.
  let armed = false;
  const timer = setTimeout(() => {
    armed = true;
  }, 2000);
  signal.addEventListener('abort', () => clearTimeout(timer), { once: true });

  // Desktop: cursor leaving the viewport through the top edge (toward browser chrome).
  // relatedTarget === null confirms the cursor left the document entirely.
  const handleMouseOut = (event: MouseEvent): void => {
    if (armed && event.relatedTarget === null && event.clientY <= 0) {
      document.removeEventListener('mouseout', handleMouseOut);
      openModal(id, modalsState);
      markExitIntentDismissed(id);
    }
  };
  document.addEventListener('mouseout', handleMouseOut, { signal });
}

// ── Scroll depth detection ────────────────────────────────────────────────────

function setupScrollDepthTrigger(
  id: string,
  modalsState: Record<string, ModalState>,
  signal: AbortSignal
): void {
  const modal = modalsState[id];
  if (!modal) return;

  const percent = modal.scrollDepthPercent ?? 50;
  let triggered = false;

  const handleScroll = (): void => {
    if (triggered) return;
    const scrollDepth = calculateScrollDepth(
      window.scrollY,
      window.innerHeight,
      document.documentElement.scrollHeight
    );
    if (scrollDepth !== null && scrollDepth >= percent) {
      triggered = true;
      window.removeEventListener('scroll', handleScroll);
      openModal(id, modalsState);
    }
  };

  window.addEventListener('scroll', handleScroll, { passive: true, signal });
  const frame = requestAnimationFrame(handleScroll);
  signal.addEventListener('abort', () => cancelAnimationFrame(frame), {
    once: true,
  });
}

// ── Store ─────────────────────────────────────────────────────────────────────

const { state } = store<ModalStore>('aggressive-blocks/modal', {
  state: {
    modals: {},
  },
  actions: {
    /** Called via data-wp-init. Binds external triggers and handles openOnLoad. */
    init(): (() => void) | void {
      const { id } = getContext<ModalContext>();
      const { ref } = getElement();
      const dialog = ref?.querySelector<HTMLDialogElement>(
        ':scope > dialog.wp-block-aggressive-apparel-modal__dialog'
      );
      const modal = state.modals[id];
      if (!ref || !dialog || dialog.id !== id || !modal) return;

      const existing = mountedModals.get(id);
      if (existing?.dialog === dialog) return;
      existing?.cleanup();

      const controller = new AbortController();
      const { signal } = controller;
      const cleanup = (): void => {
        if (getDialog(id) !== dialog) return;
        controller.abort();
        const refs = modalRefs.get(id);
        if (refs) cancelPendingClose(dialog, refs);
        modalRefs.delete(id);
        removeFromModalStack(id);
        mountedModals.delete(id);
        if (modal.isOpen) {
          modal.isOpen = false;
          document.dispatchEvent(
            new CustomEvent('aa:modal:close', { detail: { id } })
          );
        }
        dialog.classList.remove('is-open');
        if (dialog.open) dialog.close();
      };
      mountedModals.set(id, { dialog, cleanup });

      const triggers = getExternalTriggers(id).filter(
        trigger => !dialog.contains(trigger) && !trigger.matches(':disabled')
      );
      const fallback = ref.querySelector<HTMLButtonElement>(
        ':scope > button[data-modal-fallback]'
      );
      if (fallback) {
        const useFallback = triggers.length === 0;
        fallback.hidden = !useFallback;
        ref.classList.toggle('is-triggerless', !useFallback);
        ref.classList.toggle('has-built-in-trigger', useFallback);
      }

      bindDialogDismiss(dialog, signal);
      for (const trigger of triggers) {
        bindExternalTrigger(trigger, id, state.modals, signal);
      }
      if (
        modal.openOnLoad &&
        !shouldSkipOpenOnLoadOnce(id, modal.openOnLoadOnce)
      ) {
        openModal(id, state.modals);
      }

      for (const { flag, setup } of AUTO_TRIGGERS) {
        if (modal[flag]) setup(id, state.modals, signal);
      }
      return cleanup;
    },

    openModal(): void {
      const { id } = getContext<ModalContext>();
      openModal(id, state.modals);
    },

    closeModal(): void {
      const { id } = getContext<ModalContext>();
      closeModal(id, state.modals);
    },
  },
});
