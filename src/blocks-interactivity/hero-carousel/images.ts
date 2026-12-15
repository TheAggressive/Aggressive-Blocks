import { nextIndex } from './logic';
import { prefersReducedData } from './prefs';

/** Control image loading for modes whose slides share the same viewport. */
export class StackedCoverImages {
  private activeRequest = 0;

  constructor(private readonly images: Array<HTMLImageElement | null>) {}

  load(index: number): void {
    const image = this.images[index];
    const src = image?.dataset.aaHeroImageUrl;
    if (!image || !src) return;

    const srcset = image.dataset.aaHeroImageCandidates;
    if (srcset) image.srcset = srcset;
    image.src = src;
    delete image.dataset.aaHeroImageUrl;
    delete image.dataset.aaHeroImageCandidates;
  }

  prefetchNext(
    { activeIndex, loop }: { activeIndex: number; loop: boolean },
    visible: boolean
  ): void {
    const request = ++this.activeRequest;
    if (!visible || prefersReducedData()) return;

    const next = nextIndex(activeIndex, this.images.length, loop);
    if (next === activeIndex) return;

    // Let the visible cover finish before starting another download.
    const onSettled = (): void => {
      if (request === this.activeRequest) this.load(next);
    };
    const image = this.images[activeIndex];
    if (image && !image.complete) {
      void image.decode().then(onSettled, onSettled);
    } else {
      onSettled();
    }
  }

  destroy(): void {
    this.activeRequest++;
  }
}
