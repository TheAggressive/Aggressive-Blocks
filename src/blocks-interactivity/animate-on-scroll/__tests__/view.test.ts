/**
 * Tests for animate-on-scroll stagger math and observer wiring.
 *
 * @jest-environment jsdom
 */

interface StoreConfig {
  callbacks: {
    initObserver: () => (() => void) | undefined;
  };
}

interface MockHolder {
  config: StoreConfig | undefined;
  ctx: Record<string, unknown>;
  ref: HTMLElement | null;
}

// State lives inside the mocked module: the hoisted `import '../view'`
// runs store() before any test-file variable initializers would.
jest.mock(
  '@wordpress/interactivity',
  () => {
    const holder: MockHolder = { config: undefined, ctx: {}, ref: null };
    return {
      __holder: holder,
      store: (_name: string, config: StoreConfig) => {
        holder.config = config;
        return config;
      },
      getContext: () => holder.ctx,
      getElement: () => ({ ref: holder.ref }),
    };
  },
  { virtual: true }
);

const holder = jest.requireMock('@wordpress/interactivity')
  .__holder as MockHolder;

// Capture IntersectionObserver instances so tests can drive entries.
type ObserverCallback = (entries: Partial<IntersectionObserverEntry>[]) => void;
const observers: Array<{
  callback: ObserverCallback;
  options: IntersectionObserverInit;
  disconnect: jest.Mock;
  observe: jest.Mock;
}> = [];

class MockIntersectionObserver {
  callback: ObserverCallback;
  options: IntersectionObserverInit;
  disconnect = jest.fn();
  observe = jest.fn();
  unobserve = jest.fn();

  constructor(
    callback: ObserverCallback,
    options: IntersectionObserverInit = {}
  ) {
    this.callback = callback;
    this.options = options;
    observers.push(this);
  }
}

Object.defineProperty(window, 'IntersectionObserver', {
  writable: true,
  value: MockIntersectionObserver,
});

Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: jest.fn().mockReturnValue({
    matches: false,
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
  }),
});

// jsdom has no layout. Give the page room to scroll, so no block counts as
// stuck at the end of the page unless a test moves it there.
const page = { scrollTop: 0, scrollHeight: 10_000 };
Object.defineProperty(document.documentElement, 'scrollTop', {
  configurable: true,
  get: () => page.scrollTop,
});
Object.defineProperty(document.documentElement, 'scrollHeight', {
  configurable: true,
  get: () => page.scrollHeight,
});

import {
  calculateRandomDelay,
  calculateSequentialDelay,
  calculateWaveDelay,
  getExitHoldMs,
  getMaxChildStaggerDelaySeconds,
  parseCssTimeSeconds,
} from '../view';
import { isAtScrollEnd } from '../page-end';

const mounted = new Set<() => void>();

function mountObserver(): (() => void) | undefined {
  const cleanup = holder.config!.callbacks.initObserver();
  if (!cleanup) return;
  mounted.add(cleanup);
  return () => {
    if (mounted.delete(cleanup)) cleanup();
  };
}

afterEach(() => {
  mounted.forEach(cleanup => cleanup());
  mounted.clear();
});

describe('parseCssTimeSeconds', () => {
  it('parses seconds and milliseconds', () => {
    expect(parseCssTimeSeconds('0.5s', 0)).toBeCloseTo(0.5);
    expect(parseCssTimeSeconds('200ms', 0)).toBeCloseTo(0.2);
  });

  it('falls back for empty or invalid values', () => {
    expect(parseCssTimeSeconds('', 0.5)).toBe(0.5);
    expect(parseCssTimeSeconds('nope', 0.5)).toBe(0.5);
  });
});

describe('getExitHoldMs', () => {
  it('adds duration, initial delay, and max stagger', () => {
    expect(getExitHoldMs(0.5, 0.1, 0.4)).toBe(1000);
  });
});

describe('getMaxChildStaggerDelaySeconds', () => {
  it('reads the largest inline stagger delay', () => {
    const wrap = document.createElement('div');
    const a = document.createElement('p');
    const b = document.createElement('p');
    a.style.setProperty('--wp-block-animate-on-scroll-stagger-delay', '0.2s');
    b.style.setProperty('--wp-block-animate-on-scroll-stagger-delay', '0.6s');
    wrap.append(a, b);
    expect(getMaxChildStaggerDelaySeconds(wrap)).toBeCloseTo(0.6);
  });
});

describe('calculateWaveDelay', () => {
  it('produces distinct delays for three children (old sine formula collapsed them)', () => {
    const delays = [0, 1, 2].map(i => calculateWaveDelay(i, 0.2, 1, false, 3));
    expect(new Set(delays).size).toBeGreaterThan(1);
  });

  it('starts the wave at zero delay', () => {
    expect(calculateWaveDelay(0, 0.2, 1, false, 5)).toBe(0);
  });

  it('scales the spread with the number of children', () => {
    const smallMax = Math.max(
      ...[0, 1, 2].map(i => calculateWaveDelay(i, 0.2, 1, false, 3))
    );
    const largeMax = Math.max(
      ...Array.from({ length: 9 }, (_, i) =>
        calculateWaveDelay(i, 0.2, 1, false, 9)
      )
    );
    expect(largeMax).toBeGreaterThan(smallMax);
  });

  it('reverses the ramp for exit animations', () => {
    const forward = calculateWaveDelay(0, 0.2, 1, false, 4);
    const reversed = calculateWaveDelay(3, 0.2, 1, true, 4);
    expect(reversed).toBe(forward);
  });
});

describe('calculateSequentialDelay', () => {
  it('increments per child and reverses cleanly', () => {
    expect(calculateSequentialDelay(2, 0.2, false, 4)).toBeCloseTo(0.4);
    expect(calculateSequentialDelay(2, 0.2, true, 4)).toBeCloseTo(0.2);
  });
});

describe('calculateRandomDelay', () => {
  it('is stable for the same seed and index', () => {
    const a = calculateRandomDelay(1, 0, 0.5, 42, false, 3);
    const b = calculateRandomDelay(1, 0, 0.5, 42, false, 3);
    expect(a).toBe(b);
  });

  it('differs across child indices', () => {
    const delays = [0, 1, 2].map(i =>
      calculateRandomDelay(i, 0, 0.5, 99, false, 3)
    );
    expect(new Set(delays.map(d => d.toFixed(6))).size).toBe(3);
  });

  it('reverse reuses the peer child’s delay', () => {
    const forwardLast = calculateRandomDelay(2, 0, 0.5, 7, false, 3);
    const reverseFirst = calculateRandomDelay(0, 0, 0.5, 7, true, 3);
    expect(reverseFirst).toBe(forwardLast);
  });
});

describe('initObserver stagger children', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('writes sequential stagger delays onto each direct child', () => {
    observers.length = 0;
    holder.ref = document.createElement('div');
    holder.ref.className = 'wp-block-animate-on-scroll';
    holder.ref.dataset.staggerChildren = 'true';
    for (let i = 0; i < 3; i++) {
      holder.ref.appendChild(document.createElement('p'));
    }
    document.body.appendChild(holder.ref);
    holder.ctx = {
      isVisible: false,
      hasAnimated: false,
      isExiting: false,
      debugMode: false,
      visibilityTrigger: '0.3',
      detectionBoundary: {
        top: '0%',
        right: '0%',
        bottom: '0%',
        left: '0%',
      },
      id: 'stagger-test',
      reverseOnScrollBack: false,
      staggerPattern: 'sequential',
      staggerDelay: 0.2,
    };

    mountObserver();

    const delays = [...holder.ref.children].map(child =>
      (child as HTMLElement).style.getPropertyValue(
        '--wp-block-animate-on-scroll-stagger-delay'
      )
    );
    expect(delays).toEqual(['0s', '0.2s', '0.4s']);
  });
});

describe('initObserver reverse-on-scroll-back', () => {
  const setup = (ctxOverrides: Record<string, unknown> = {}) => {
    observers.length = 0;
    holder.ref = document.createElement('div');
    holder.ref.className = 'wp-block-animate-on-scroll';
    document.body.appendChild(holder.ref);
    holder.ctx = {
      isVisible: false,
      hasAnimated: false,
      isExiting: false,
      debugMode: false,
      visibilityTrigger: '0.3',
      detectionBoundary: {
        top: '100%',
        right: '0%',
        bottom: '-25%',
        left: '0%',
      },
      id: 'test',
      reverseOnScrollBack: true,
      ...ctxOverrides,
    };
    const cleanup = mountObserver();
    return { observer: observers[0], cleanup };
  };

  afterEach(() => {
    document.body.innerHTML = '';
    jest.useRealTimers();
  });

  it('registers exit hysteresis thresholds alongside the entry threshold', () => {
    const { observer } = setup();
    expect(observer.options.threshold).toEqual([0, 0.15, 0.3]);
  });

  it('exits while the element is still partially visible', () => {
    const { observer } = setup();

    observer.callback([{ intersectionRatio: 0.4, isIntersecting: true }]);
    expect(holder.ctx.isVisible).toBe(true);
    expect(holder.ctx.hasAnimated).toBe(true);

    // Scrolling away: ratio drops to the exit threshold but the element
    // is still intersecting — the reverse animation must start NOW, not
    // after it has fully left the screen.
    observer.callback([{ intersectionRatio: 0.1, isIntersecting: true }]);
    expect(holder.ctx.isVisible).toBe(false);
    expect(holder.ctx.isExiting).toBe(true);
  });

  it('does not exit in the hysteresis band between the two thresholds', () => {
    const { observer } = setup();
    observer.callback([{ intersectionRatio: 0.4, isIntersecting: true }]);
    observer.callback([{ intersectionRatio: 0.2, isIntersecting: true }]);
    expect(holder.ctx.isVisible).toBe(true);
    expect(holder.ctx.isExiting).toBe(false);
  });

  it('clears a pending exit when the element re-enters quickly', () => {
    jest.useFakeTimers();
    const { observer } = setup();

    observer.callback([{ intersectionRatio: 0.4, isIntersecting: true }]);
    observer.callback([{ intersectionRatio: 0.1, isIntersecting: true }]);
    expect(holder.ctx.isExiting).toBe(true);

    observer.callback([{ intersectionRatio: 0.4, isIntersecting: true }]);
    expect(holder.ctx.isExiting).toBe(false);
    expect(holder.ctx.isVisible).toBe(true);

    // The stale exit timeout must not strip anything later.
    jest.runAllTimers();
    expect(holder.ctx.isVisible).toBe(true);
  });

  it('never exits when reverseOnScrollBack is disabled', () => {
    const { observer } = setup({ reverseOnScrollBack: false });
    observer.callback([{ intersectionRatio: 0.4, isIntersecting: true }]);
    observer.callback([{ intersectionRatio: 0, isIntersecting: false }]);
    expect(holder.ctx.isVisible).toBe(true);
  });

  it('holds is-exiting until duration plus max stagger elapses', () => {
    jest.useFakeTimers();
    observers.length = 0;
    holder.ref = document.createElement('div');
    holder.ref.className = 'wp-block-animate-on-scroll';
    holder.ref.dataset.staggerChildren = 'true';
    holder.ref.style.setProperty(
      '--wp-block-animate-on-scroll-animation-duration',
      '0.5s'
    );
    holder.ref.style.setProperty(
      '--wp-block-animate-on-scroll-initial-delay',
      '0s'
    );
    for (let i = 0; i < 3; i++) {
      holder.ref.appendChild(document.createElement('p'));
    }
    document.body.appendChild(holder.ref);
    holder.ctx = {
      isVisible: false,
      hasAnimated: false,
      isExiting: false,
      debugMode: false,
      visibilityTrigger: '0.3',
      detectionBoundary: {
        top: '0%',
        right: '0%',
        bottom: '0%',
        left: '0%',
      },
      id: 'exit-stagger',
      reverseOnScrollBack: true,
      staggerPattern: 'sequential',
      staggerDelay: 0.2,
    };

    mountObserver();
    const observer = observers[0];

    observer.callback([{ intersectionRatio: 0.4, isIntersecting: true }]);
    observer.callback([{ intersectionRatio: 0.1, isIntersecting: true }]);
    expect(holder.ctx.isExiting).toBe(true);

    // Duration alone (0.5s) must not clear exit — last child waits 0.4s more.
    jest.advanceTimersByTime(500);
    expect(holder.ctx.isExiting).toBe(true);

    jest.advanceTimersByTime(400);
    expect(holder.ctx.isExiting).toBe(false);
  });
});

describe('initObserver reduced motion', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    (window.matchMedia as jest.Mock).mockReturnValue({
      matches: false,
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
    });
  });

  it('shows content immediately and skips the observer', () => {
    (window.matchMedia as jest.Mock).mockReturnValue({
      matches: true,
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
    });
    observers.length = 0;
    holder.ref = document.createElement('div');
    holder.ref.className = 'wp-block-animate-on-scroll';
    document.body.appendChild(holder.ref);
    holder.ctx = {
      isVisible: false,
      hasAnimated: false,
      isExiting: false,
      debugMode: false,
      visibilityTrigger: '0.3',
      detectionBoundary: {
        top: '0%',
        right: '0%',
        bottom: '0%',
        left: '0%',
      },
      id: 'reduced',
      reverseOnScrollBack: false,
      respectReducedMotion: true,
    };

    mountObserver();

    expect(holder.ctx.isVisible).toBe(true);
    expect(holder.ctx.hasAnimated).toBe(true);
    expect(observers).toHaveLength(0);
  });
});

describe('initObserver arming and entry', () => {
  const cleanups: Array<() => void> = [];
  const inViewport = (el: HTMLElement) => {
    el.getBoundingClientRect = () =>
      ({
        top: 100,
        bottom: 300,
        left: 0,
        right: 800,
        width: 800,
        height: 200,
      }) as DOMRect;
  };

  const setup = (
    ctxOverrides: Record<string, unknown> = {},
    prepare?: (ref: HTMLElement) => void
  ) => {
    observers.length = 0;
    holder.ref = document.createElement('div');
    holder.ref.className = 'wp-block-animate-on-scroll';
    holder.ref.appendChild(document.createElement('p'));
    prepare?.(holder.ref);
    document.body.appendChild(holder.ref);
    holder.ctx = {
      isVisible: false,
      hasAnimated: false,
      isExiting: false,
      debugMode: false,
      visibilityTrigger: '0.3',
      detectionBoundary: {
        top: '100%',
        right: '0%',
        bottom: '-25%',
        left: '0%',
      },
      id: 'test',
      reverseOnScrollBack: false,
      ...ctxOverrides,
    };
    const cleanup = mountObserver();
    if (cleanup) cleanups.push(cleanup);
    return { ref: holder.ref, observer: observers[0] };
  };

  afterEach(() => {
    cleanups.splice(0).forEach(cleanup => cleanup());
    document.body.innerHTML = '';
    jest.restoreAllMocks();
  });

  it('arms a block that is off screen at hydration', () => {
    const { ref } = setup();
    expect(ref.getAttribute('data-animate-id')).toBe('test');
    expect(holder.ctx.isVisible).toBe(false);
  });

  it('arms an in-view block until it reaches its configured trigger', () => {
    const { ref } = setup({}, inViewport);
    expect(ref.getAttribute('data-animate-id')).toBe('test');
    expect(ref.hasAttribute('data-aos-preparing')).toBe(false);
    expect(holder.ctx.isVisible).toBe(false);
    expect(holder.ctx.hasAnimated).toBe(false);
  });

  it('never exits an in-view block before its first triggered entrance', () => {
    const { ref, observer } = setup({ reverseOnScrollBack: true }, inViewport);

    observer.callback([{ intersectionRatio: 0.05, isIntersecting: true }]);
    observer.callback([{ intersectionRatio: 0, isIntersecting: false }]);
    expect(holder.ctx.isVisible).toBe(false);
    expect(holder.ctx.isExiting).toBe(false);
    expect(holder.ctx.hasAnimated).toBe(false);
    expect(ref.getAttribute('data-animate-id')).toBe('test');

    observer.callback([{ intersectionRatio: 0.4, isIntersecting: true }]);
    expect(holder.ctx.isVisible).toBe(true);
    expect(holder.ctx.hasAnimated).toBe(true);
    expect(holder.ctx.isExiting).toBe(false);

    observer.callback([{ intersectionRatio: 0.1, isIntersecting: true }]);
    expect(holder.ctx.isVisible).toBe(false);
    expect(holder.ctx.isExiting).toBe(true);
  });

  it('does not enter off-screen at a visibility trigger of 0', () => {
    const { observer } = setup({ visibilityTrigger: '0' });

    // The observer's first report for an off-screen block.
    observer.callback([{ intersectionRatio: 0, isIntersecting: false }]);
    expect(holder.ctx.isVisible).toBe(false);

    observer.callback([{ intersectionRatio: 0, isIntersecting: true }]);
    expect(holder.ctx.isVisible).toBe(true);
  });

  it('rebuilds the observer with a reachable trigger after viewport resizing', () => {
    const { ref, observer } = setup({ visibilityTrigger: '0.6' }, ref => {
      Object.defineProperty(ref, 'offsetHeight', { value: 2000 });
    });
    const originalHeight = window.innerHeight;
    Object.defineProperty(window, 'innerHeight', {
      configurable: true,
      value: 200,
    });
    try {
      window.dispatchEvent(new Event('resize'));
      const resized = observers[observers.length - 1];
      expect(resized).not.toBe(observer);
      expect(observer.disconnect).toHaveBeenCalledTimes(1);
      expect(resized.observe).toHaveBeenCalledWith(ref);
      // Root box: 200px + 100% top - 25% bottom = 350px.
      expect(resized.options.threshold).toEqual([0, 0.07875, 0.1575]);
      resized.callback([{ intersectionRatio: 0.17, isIntersecting: true }]);
      expect(holder.ctx.isVisible).toBe(true);
    } finally {
      Object.defineProperty(window, 'innerHeight', {
        configurable: true,
        value: originalHeight,
      });
    }
  });

  it('tracks content growth and disconnects resize observation on cleanup', () => {
    const originalResizeObserver = window.ResizeObserver;
    let resized: () => void = () => {};
    const disconnect = jest.fn();
    const observe = jest.fn();
    window.ResizeObserver = jest.fn(callback => {
      resized = callback;
      return { observe, disconnect };
    }) as unknown as typeof ResizeObserver;
    let height = 200;
    try {
      const { ref, observer } = setup({ visibilityTrigger: '0.6' }, ref => {
        Object.defineProperty(ref, 'offsetHeight', { get: () => height });
      });
      expect(observe).toHaveBeenCalledWith(ref);
      resized();
      expect(observer.disconnect).not.toHaveBeenCalled();

      height = 8000;
      resized();
      const grown = observers[observers.length - 1];
      expect(observer.disconnect).toHaveBeenCalledTimes(1);
      expect(grown.options.threshold).toEqual([
        0,
        (((window.innerHeight * 1.75) / height) * 0.9) / 2,
        ((window.innerHeight * 1.75) / height) * 0.9,
      ]);
      grown.callback([{ intersectionRatio: 0.17, isIntersecting: true }]);
      expect(holder.ctx.isVisible).toBe(true);

      cleanups.splice(0).forEach(cleanup => cleanup());
      expect(disconnect).toHaveBeenCalledTimes(1);
      expect(grown.disconnect).toHaveBeenCalledTimes(1);
      const count = observers.length;
      height = 16000;
      window.dispatchEvent(new Event('resize'));
      expect(observers).toHaveLength(count);
    } finally {
      window.ResizeObserver = originalResizeObserver;
    }
  });

  it('leaves the content visible when the observer cannot be created', () => {
    const original = window.IntersectionObserver;
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    window.IntersectionObserver = class {
      constructor() {
        throw new SyntaxError(
          'rootMargin must be specified in pixels or percent.'
        );
      }
    } as unknown as typeof IntersectionObserver;

    const { ref } = setup();
    expect(holder.ctx.isVisible).toBe(true);
    expect(ref.hasAttribute('data-animate-id')).toBe(false);

    window.IntersectionObserver = original;
    warn.mockRestore();
  });
});

describe('isAtScrollEnd', () => {
  it('is true once the viewport reaches the bottom of the page', () => {
    expect(isAtScrollEnd(1200, 800, 2000)).toBe(true);
    // Fractional scroll positions land a pixel short.
    expect(isAtScrollEnd(1199.5, 800, 2000)).toBe(true);
  });

  it('is false while the page can still scroll', () => {
    expect(isAtScrollEnd(1000, 800, 2000)).toBe(false);
  });
});

describe('initObserver reveal without reaching the trigger', () => {
  const OFF_SCREEN = { top: 2000, bottom: 2080 };
  // In the viewport, but inside the -25% bottom inset of the boundary.
  const PAGE_BOTTOM = { top: 688, bottom: 768 };

  let rect = OFF_SCREEN;
  let queuedFrame: FrameRequestCallback | undefined;

  function flushFrame(): void {
    const render = queuedFrame;
    queuedFrame = undefined;
    render?.(0);
  }

  const setRect = (next: { top: number; bottom: number }) => {
    rect = next;
  };

  const setup = (ctxOverrides: Record<string, unknown> = {}) => {
    observers.length = 0;
    holder.ref = document.createElement('div');
    holder.ref.className = 'wp-block-animate-on-scroll';
    holder.ref.innerHTML = '<p><a href="#x">link</a></p>';
    holder.ref.getBoundingClientRect = () =>
      ({ ...rect, left: 0, right: 800, width: 800, height: 80 }) as DOMRect;
    document.body.appendChild(holder.ref);
    holder.ctx = {
      isVisible: false,
      hasAnimated: false,
      isExiting: false,
      debugMode: false,
      visibilityTrigger: '0.3',
      detectionBoundary: {
        top: '100%',
        right: '0%',
        bottom: '-25%',
        left: '0%',
      },
      id: 'reveal',
      reverseOnScrollBack: false,
      ...ctxOverrides,
    };
    const cleanup = mountObserver();
    return {
      ref: holder.ref,
      observer: observers[0],
      ctx: holder.ctx,
      cleanup,
    };
  };

  beforeEach(() => {
    queuedFrame = undefined;
    setRect(OFF_SCREEN);
    page.scrollTop = 0;
    page.scrollHeight = 2000 + window.innerHeight;
    jest
      .spyOn(window, 'requestAnimationFrame')
      .mockImplementation((cb: FrameRequestCallback) => {
        queuedFrame = cb;
        return 1;
      });
  });

  afterEach(() => {
    document.body.innerHTML = '';
    page.scrollTop = 0;
    page.scrollHeight = 10_000;
    jest.restoreAllMocks();
  });

  it('reveals an armed block when focus moves into it', () => {
    const { ref } = setup();
    expect(ref.hasAttribute('data-animate-id')).toBe(true);

    ref.querySelector('a')!.focus();

    expect(holder.ctx.isVisible).toBe(true);
    expect(holder.ctx.hasAnimated).toBe(true);
  });

  it('reveals a block left in the bottom inset at the end of the page', () => {
    setup();

    // Scrolled to the end: on screen, but the observer never reports entry.
    page.scrollTop = 2000;
    setRect(PAGE_BOTTOM);
    window.dispatchEvent(new Event('scroll'));
    flushFrame();

    expect(holder.ctx.isVisible).toBe(true);
  });

  it('checks the page end once per frame for multiple hidden blocks', () => {
    const first = setup();
    const second = setup();
    page.scrollTop = 2000;
    setRect(PAGE_BOTTOM);

    window.dispatchEvent(new Event('scroll'));
    window.dispatchEvent(new Event('scroll'));
    expect(window.requestAnimationFrame).toHaveBeenCalledTimes(1);
    flushFrame();

    expect(first.ctx.isVisible).toBe(true);
    expect(second.ctx.isVisible).toBe(true);
    window.dispatchEvent(new Event('scroll'));
    expect(window.requestAnimationFrame).toHaveBeenCalledTimes(1);
  });

  it('leaves a block on screen but short of the page end to the observer', () => {
    setup();

    page.scrollTop = 1500;
    setRect(PAGE_BOTTOM);
    window.dispatchEvent(new Event('scroll'));
    flushFrame();

    expect(holder.ctx.isVisible).toBe(false);
  });

  it('does not hide a block that holds keyboard focus', () => {
    const { ref, observer } = setup({ reverseOnScrollBack: true });
    ref.querySelector('a')!.focus();

    observer.callback([{ intersectionRatio: 0, isIntersecting: false }]);

    expect(holder.ctx.isVisible).toBe(true);
    expect(holder.ctx.isExiting).toBe(false);
  });

  it('does not hide a block stuck at the end of the page', () => {
    const { observer } = setup({ reverseOnScrollBack: true });
    page.scrollTop = 2000;
    setRect(PAGE_BOTTOM);
    window.dispatchEvent(new Event('scroll'));
    flushFrame();
    expect(holder.ctx.isVisible).toBe(true);

    observer.callback([{ intersectionRatio: 0, isIntersecting: false }]);

    expect(holder.ctx.isVisible).toBe(true);
  });

  it('stops listening once cleaned up', () => {
    const { cleanup } = setup();
    cleanup?.();

    page.scrollTop = 2000;
    setRect(PAGE_BOTTOM);
    window.dispatchEvent(new Event('scroll'));
    flushFrame();

    expect(holder.ctx.isVisible).toBe(false);
  });
});
