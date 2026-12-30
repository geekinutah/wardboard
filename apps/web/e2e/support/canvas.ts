import type { Page } from '@playwright/test';

export const DEFAULT_ANIMATION_TIMEOUT_MS = 500;
export const DEFAULT_FRAME_TIMEOUT_MS = 150;

export interface CanvasSettleOptions {
  animationTimeoutMs: number;
  frameTimeoutMs: number;
}

/**
 * Self-contained browser callback passed to `page.evaluate`.
 * Must not close over outer symbols so Playwright can serialize it cleanly.
 */
export async function settleCanvasInBrowser(options: CanvasSettleOptions): Promise<void> {
  const layers = Array.from(document.querySelectorAll('.wb-canvas-layer'));
  const pending = layers.flatMap((el) =>
    el.getAnimations().map((animation) => animation.finished.catch(() => undefined)),
  );

  if (pending.length > 0) {
    await new Promise<void>((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(finish, options.animationTimeoutMs);
      void Promise.all(pending).then(finish);
    });
  }

  await new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(finish, options.frameTimeoutMs);
    requestAnimationFrame(() => {
      if (settled) return;
      requestAnimationFrame(finish);
    });
  });
}

/** Wait for canvas CSS transform transitions and layout to settle before zooming or dragging. */
export async function waitForCanvasSettled(
  page: Page,
  options?: { animationTimeoutMs?: number; frameTimeoutMs?: number },
): Promise<void> {
  await page.evaluate(settleCanvasInBrowser, {
    animationTimeoutMs: options?.animationTimeoutMs ?? DEFAULT_ANIMATION_TIMEOUT_MS,
    frameTimeoutMs: options?.frameTimeoutMs ?? DEFAULT_FRAME_TIMEOUT_MS,
  });
}
