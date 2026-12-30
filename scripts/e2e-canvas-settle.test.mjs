import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';

import {
  DEFAULT_ANIMATION_TIMEOUT_MS,
  DEFAULT_FRAME_TIMEOUT_MS,
  settleCanvasInBrowser,
} from '../apps/web/e2e/support/canvas.ts';

const root = join(import.meta.dirname, '..');

/**
 * Race a promise against a short failure timer so an unbounded hang fails fast
 * and deterministically instead of stalling the test runner.
 */
function failIfHung(promise, timeoutMs, label) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label} hung past ${String(timeoutMs)}ms`));
    }, timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/**
 * Temporarily stub `globalThis.document` and `globalThis.requestAnimationFrame`
 * and always restore the original descriptors in `finally`.
 */
async function withBrowserStubs({ layers, requestAnimationFrame }, run) {
  const hadDocument = Object.hasOwn(globalThis, 'document');
  const prevDocument = globalThis.document;
  const hadRaf = Object.hasOwn(globalThis, 'requestAnimationFrame');
  const prevRaf = globalThis.requestAnimationFrame;

  globalThis.document = {
    querySelectorAll(selector) {
      assert.equal(selector, '.wb-canvas-layer');
      return layers;
    },
  };
  globalThis.requestAnimationFrame = requestAnimationFrame;

  try {
    return await run();
  } finally {
    if (hadDocument) globalThis.document = prevDocument;
    else delete globalThis.document;

    if (hadRaf) globalThis.requestAnimationFrame = prevRaf;
    else delete globalThis.requestAnimationFrame;
  }
}

describe('waitForCanvasSettled / settleCanvasInBrowser (T-150)', () => {
  it('resolves promptly when animations finish or abort', async () => {
    assert.equal(DEFAULT_ANIMATION_TIMEOUT_MS, 500);
    assert.equal(DEFAULT_FRAME_TIMEOUT_MS, 150);

    let resolveNormal;
    let rejectAborted;
    const normalFinished = new Promise((resolve) => {
      resolveNormal = resolve;
    });
    const abortedFinished = new Promise((_, reject) => {
      rejectAborted = reject;
    });

    const rafQueue = [];
    const layers = [
      { getAnimations: () => [{ finished: normalFinished }] },
      { getAnimations: () => [{ finished: abortedFinished }] },
    ];

    await withBrowserStubs(
      {
        layers,
        requestAnimationFrame(cb) {
          rafQueue.push(cb);
          return rafQueue.length;
        },
      },
      async () => {
        let settled = false;
        const done = settleCanvasInBrowser({
          animationTimeoutMs: 5000,
          frameTimeoutMs: 5000,
        }).then(() => {
          settled = true;
        });

        // Must wait for active animations before requesting animation frames.
        await Promise.resolve();
        await Promise.resolve();
        assert.equal(settled, false, 'must not resolve while animations are still pending');
        assert.equal(rafQueue.length, 0, 'must not enter rAF phase before animations settle');

        // One animation finishes normally, one aborts (cancelled transition).
        resolveNormal();
        rejectAborted(Object.assign(new Error('The user aborted a request.'), { name: 'AbortError' }));

        // Allow Promise.all microtasks to flush into the first rAF.
        await new Promise((resolve) => setTimeout(resolve, 10));
        assert.equal(settled, false, 'must not resolve before two animation frames');
        assert.equal(rafQueue.length, 1, 'should schedule first animation frame after animations settle');

        // First animation frame queues the second, still not settled.
        rafQueue.shift()(16);
        await Promise.resolve();
        assert.equal(settled, false, 'must wait for the second animation frame');
        assert.equal(rafQueue.length, 1, 'should schedule second animation frame');

        // Second animation frame completes settlement.
        rafQueue.shift()(32);
        await failIfHung(done, 250, 'normal settle');
        assert.equal(settled, true);
      },
    );
  });

  it('bounds never-settling animation.finished promises', async () => {
    const neverSettling = new Promise(() => {});
    let rafCalls = 0;

    await withBrowserStubs(
      {
        layers: [{ getAnimations: () => [{ finished: neverSettling }] }],
        requestAnimationFrame(cb) {
          rafCalls += 1;
          setTimeout(() => cb(rafCalls * 16), 0);
          return rafCalls;
        },
      },
      async () => {
        const startedAt = performance.now();
        await failIfHung(
          settleCanvasInBrowser({ animationTimeoutMs: 25, frameTimeoutMs: 100 }),
          250,
          'never-settling animation.finished',
        );
        const elapsedMs = performance.now() - startedAt;

        assert.ok(elapsedMs >= 15, `expected animation timeout wait (>=15ms), got ${elapsedMs.toFixed(1)}ms`);
        assert.equal(rafCalls, 2, 'should still run two animation frames after animation timeout');
      },
    );
  });

  it('bounds stalled requestAnimationFrame callbacks', async () => {
    let rafCalls = 0;

    await withBrowserStubs(
      {
        layers: [{ getAnimations: () => [] }],
        requestAnimationFrame() {
          rafCalls += 1;
          // Simulate WebKitGTK stalled rAF that never invokes its callback.
          return rafCalls;
        },
      },
      async () => {
        const startedAt = performance.now();
        await failIfHung(
          settleCanvasInBrowser({ animationTimeoutMs: 100, frameTimeoutMs: 25 }),
          250,
          'stalled requestAnimationFrame',
        );
        const elapsedMs = performance.now() - startedAt;

        assert.ok(elapsedMs >= 15, `expected frame timeout wait (>=15ms), got ${elapsedMs.toFixed(1)}ms`);
        assert.equal(rafCalls, 1, 'should have attempted to schedule requestAnimationFrame');
      },
    );
  });

  it('resolves cleanly with zero canvas layers or zero active animations', async () => {
    for (const [label, layers] of [
      ['zero canvas layers', []],
      ['zero active animations', [{ getAnimations: () => [] }]],
    ]) {
      let rafCalls = 0;

      await withBrowserStubs(
        {
          layers,
          requestAnimationFrame(cb) {
            rafCalls += 1;
            setTimeout(() => cb(rafCalls * 16), 0);
            return rafCalls;
          },
        },
        async () => {
          const startedAt = performance.now();
          await failIfHung(
            settleCanvasInBrowser({ animationTimeoutMs: 5000, frameTimeoutMs: 5000 }),
            250,
            label,
          );
          const elapsedMs = performance.now() - startedAt;

          assert.ok(
            elapsedMs < 150,
            `${label} should not wait for animationTimeoutMs (took ${elapsedMs.toFixed(1)}ms)`,
          );
          assert.equal(rafCalls, 2, `${label} should complete two animation frames`);
        },
      );
    }
  });

  it('e2e specs and captures use shared bounded waitForCanvasSettled', () => {
    const targets = [
      { file: 'apps/web/e2e/board-views.spec.ts', importPath: './support/canvas.ts' },
      { file: 'apps/web/e2e/board-shell.spec.ts', importPath: './support/canvas.ts' },
      { file: 'apps/web/e2e/gui/editing.capture.ts', importPath: '../support/canvas.ts' },
    ];

    for (const { file, importPath } of targets) {
      const source = readFileSync(join(root, file), 'utf8');
      assert.match(
        source,
        new RegExp(`import\\s*\\{[^}]*\\bwaitForCanvasSettled\\b[^}]*\\}\\s*from\\s*['"]${importPath.replaceAll('.', '\\.')}['"]`),
        `${file} must import waitForCanvasSettled from ${importPath}`,
      );
      assert.match(
        source,
        /\bwaitForCanvasSettled\(/,
        `${file} must still call waitForCanvasSettled()`,
      );
      assert.doesNotMatch(
        source,
        /\.getAnimations\(/,
        `${file} must not keep an inline .getAnimations() helper`,
      );
    }
  });
});
