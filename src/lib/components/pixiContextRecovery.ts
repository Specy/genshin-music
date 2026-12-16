import type { Renderer } from 'pixi.js';

/**
 * A high-DPI WebGL buffer grows with the SQUARE of the device-pixel ratio. iPhones commonly
 * report 3, which makes each Pixi surface nine physical pixels per CSS pixel and makes Safari
 * considerably more likely to reclaim its context while the page is backgrounded. Two keeps the
 * canvas sharp while putting a hard ceiling on that GPU-memory multiplier.
 */
export function pixiResolution(): number {
  return Math.min(window.devicePixelRatio || 1, 2);
}

/**
 * Give Pixi/WebKit a chance to restore the existing context before replacing the renderer. The
 * clock only runs while the page is visible: iOS deliberately suspends background pages, so a
 * timeout spent there says nothing about whether restoration is stuck.
 */
export const WEBGL_CONTEXT_RECOVERY_TIMEOUT_MS = 4_000;

export interface WebGLContextRecoveryCallbacks {
  onLost: () => void;
  onRestored: () => void;
  onRecoveryTimeout: () => void;
}

/**
 * NO RENDER ON A CONTEXT ALREADY LOST, BEFORE ITS EVENT SAYS SO. The browser marks a context lost
 * at once (`gl.isContextLost()`), and fires `webglcontextlost` in a later task; the canvases' own
 * guards wait on that event (observeWebGLContext), so a render in between still runs. On Android
 * that is the page being shown after the GPU was taken away while it was hidden: the first render
 * compiles pixi's batch shader on the dead context, pixi logs "Could not initialize shader." and
 * then throws reading the uniforms of a program that never linked (Beta Error Reports of
 * 2026-12-15: a TypeError on 'value' in updateUniformGroup, at a page shown).
 *
 * So every render of this renderer, the frame's and each generateTexture's (pixi's own bake goes
 * through `renderer.render` too), first asks the context: lost, it renders nothing. A render the
 * context is lost DURING throws from inside pixi, and that throw is dropped once the context reads
 * lost; any other throw is a real error and goes on. Either way the event follows, and the restore
 * it leads to rebuilds every picture a skipped or broken render left wrong, as it does today.
 *
 * Only a WebGL renderer: the canvas fallback has no context to lose. Called once on each new
 * Application, after `init`, which is when pixi gives the renderer its `gl`.
 */
export function skipRendersOnLostContext(renderer: Renderer): void {
  if (!('gl' in renderer)) return;
  const render = renderer.render;
  const lost = () => renderer.gl.isContextLost();
  renderer.render = ((...args: unknown[]) => {
    if (lost()) return;
    try {
      Reflect.apply(render, renderer, args);
    } catch (error) {
      if (!lost()) throw error;
    }
  }) as typeof renderer.render;
}

/**
 * Observe the browser-level context lifecycle that sits below Pixi.
 *
 * Pixi installs its own listeners during Application.init(), before this is called. Its restored
 * listener therefore rebuilds Pixi's renderer systems first; onRestored can then safely recreate
 * application-owned RenderTextures, whose pixels the WebGL specification says are invalid after a
 * restoration.
 */
export function observeWebGLContext(
  canvas: HTMLCanvasElement,
  callbacks: WebGLContextRecoveryCallbacks
): () => void {
  let lost = false;
  let disposed = false;
  let timeout: ReturnType<typeof setTimeout> | null = null;

  const clearRecoveryTimeout = () => {
    if (timeout !== null) clearTimeout(timeout);
    timeout = null;
  };

  const scheduleRecoveryTimeout = () => {
    clearRecoveryTimeout();
    if (disposed || !lost || document.visibilityState !== 'visible') return;
    timeout = setTimeout(() => {
      timeout = null;
      if (!disposed && lost && document.visibilityState === 'visible') {
        callbacks.onRecoveryTimeout();
      }
    }, WEBGL_CONTEXT_RECOVERY_TIMEOUT_MS);
  };

  const handleContextLost = (event: Event) => {
    // Required by WebGL for the user agent to attempt restoration. Pixi also does this, but doing
    // it here makes the recovery contract explicit and keeps it true if Pixi's internals change.
    event.preventDefault();
    if (lost) return;
    lost = true;
    callbacks.onLost();
    scheduleRecoveryTimeout();
  };

  const handleContextRestored = () => {
    if (!lost) return;
    lost = false;
    clearRecoveryTimeout();
    callbacks.onRestored();
  };

  const handleVisibilityChange = () => {
    if (document.visibilityState === 'visible') scheduleRecoveryTimeout();
    else clearRecoveryTimeout();
  };

  const handlePageShow = () => scheduleRecoveryTimeout();

  canvas.addEventListener('webglcontextlost', handleContextLost);
  canvas.addEventListener('webglcontextrestored', handleContextRestored);
  document.addEventListener('visibilitychange', handleVisibilityChange);
  window.addEventListener('pageshow', handlePageShow);

  return () => {
    disposed = true;
    clearRecoveryTimeout();
    canvas.removeEventListener('webglcontextlost', handleContextLost);
    canvas.removeEventListener('webglcontextrestored', handleContextRestored);
    document.removeEventListener('visibilitychange', handleVisibilityChange);
    window.removeEventListener('pageshow', handlePageShow);
  };
}
