import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import type { Renderer } from 'pixi.js';
import {
  observeWebGLContext,
  pixiResolution,
  skipRendersOnLostContext,
  WEBGL_CONTEXT_RECOVERY_TIMEOUT_MS,
} from '$cmp/pixiContextRecovery';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('Pixi context recovery', () => {
  it('caps the quadratic high-DPI backing-buffer cost', () => {
    vi.spyOn(window, 'devicePixelRatio', 'get').mockReturnValue(3);
    expect(pixiResolution()).toBe(2);
  });

  it('prevents loss, rebuilds after restoration, and cancels the fallback', () => {
    vi.useFakeTimers();
    const canvas = document.createElement('canvas');
    const onLost = vi.fn();
    const onRestored = vi.fn();
    const onRecoveryTimeout = vi.fn();
    const dispose = observeWebGLContext(canvas, { onLost, onRestored, onRecoveryTimeout });

    const lost = new Event('webglcontextlost', { cancelable: true });
    canvas.dispatchEvent(lost);
    expect(lost.defaultPrevented).toBe(true);
    expect(onLost).toHaveBeenCalledOnce();

    canvas.dispatchEvent(new Event('webglcontextrestored'));
    expect(onRestored).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(WEBGL_CONTEXT_RECOVERY_TIMEOUT_MS);
    expect(onRecoveryTimeout).not.toHaveBeenCalled();

    dispose();
  });

  it('falls back only after an unrestored context has been visible for the full timeout', () => {
    vi.useFakeTimers();
    const canvas = document.createElement('canvas');
    const onRecoveryTimeout = vi.fn();
    const dispose = observeWebGLContext(canvas, {
      onLost: () => {},
      onRestored: () => {},
      onRecoveryTimeout,
    });

    canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    vi.advanceTimersByTime(WEBGL_CONTEXT_RECOVERY_TIMEOUT_MS - 1);
    expect(onRecoveryTimeout).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onRecoveryTimeout).toHaveBeenCalledOnce();

    dispose();
  });
});

/**
 * A WebGL renderer as skipRendersOnLostContext reads it: a context that says whether it is lost,
 * and the render it wraps, which `draw` stands in for.
 */
function webglRenderer(draw: (context: { lost: boolean }) => void) {
  const context = { lost: false };
  const calls: unknown[][] = [];
  const renderer = {
    gl: { isContextLost: () => context.lost },
    render(...args: unknown[]) {
      calls.push(args);
      draw(context);
    },
  };
  skipRendersOnLostContext(renderer as unknown as Renderer);
  return { renderer, context, calls };
}

describe('Renders on a lost WebGL context', () => {
  it('render as before while the context is there, with what they were given', () => {
    const { renderer, calls } = webglRenderer(() => {});
    renderer.render({ container: 'stage' });
    expect(calls).toEqual([[{ container: 'stage' }]]);
  });

  it('render nothing once the context reads lost, before its event has come', () => {
    const { renderer, context, calls } = webglRenderer(() => {});
    context.lost = true;
    renderer.render({ container: 'stage' });
    expect(calls).toEqual([]);
  });

  it('drop the throw of a render the context was lost during', () => {
    const { renderer } = webglRenderer((context) => {
      // As pixi on Android: the context goes while the shader compiles, and reading the uniforms
      // of the program that never linked throws.
      context.lost = true;
      throw new TypeError("Cannot read properties of undefined (reading 'value')");
    });
    expect(() => renderer.render({ container: 'stage' })).not.toThrow();
  });

  it('pass on the throw of a render while the context is there', () => {
    const { renderer } = webglRenderer(() => {
      throw new Error('a bug in the scene');
    });
    expect(() => renderer.render({ container: 'stage' })).toThrow('a bug in the scene');
  });

  it('leave a renderer with no WebGL context as it is', () => {
    const render = vi.fn();
    const renderer = { render };
    skipRendersOnLostContext(renderer as unknown as Renderer);
    expect(renderer.render).toBe(render);
  });
});
