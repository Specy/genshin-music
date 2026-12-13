import type { Container } from 'pixi.js';

/**
 * Makes a container that SCROLLS AS A WHOLE its own render group (pixi's `isRenderGroup`), so that
 * a frame which only moves it costs one matrix rather than a pass over everything it holds.
 *
 * WHY, as pixi 8 does it (read in its own source, scene/container): every container belongs to the
 * render group of its nearest ancestor that is one, and the vertices pixi uploads for a sprite are
 * in that group's space. Moving a plain container marks it, and the next render recomputes the
 * transform of every container under it and repacks and re-uploads the vertices of every sprite
 * under it (updateRenderGroupTransforms, then updateRenderable), whether or not the sprite itself
 * moved. A render group's own position is instead its `worldTransform`, recomputed once a render
 * from its root's transform and handed to the shader as a uniform when its instructions run
 * (RenderGroupPipe); moving the root marks the root and nothing under it. A scrolling run moves
 * one container on every frame of the display, and repaints its pooled sprites at the same place
 * in that container's space from frame to frame, so most frames now upload nothing.
 *
 * WHAT ELSE IT CHANGES, and why none of it matters to the canvases that use it:
 *  - Draw order: a group's instructions run where its root sits among its siblings, so the order
 *    on screen is the one the scene graph says. It can no longer share a batch with a sibling,
 *    which costs one draw call at each of its edges.
 *  - Pointer events: hit testing walks the scene graph and reads each container's
 *    `worldTransform`, which pixi composes through the group's own; as before, that is where the
 *    last render put it.
 *  - Visibility, `removeChildren` and `destroy` work on a group's root and children as on any
 *    container; a destroyed root destroys its group.
 *  - Precision: a sprite's place is now its group-space position (float32) moved by the group's
 *    matrix on the GPU, where it was the sum taken on the CPU in doubles first. Far into a song
 *    both are hundreds of thousands of pixels and cancel; float32 keeps them to a few hundredths
 *    of a pixel ten minutes in, under what a screen shows.
 */
export function makeScrollingRenderGroup(container: Container): void {
  container.isRenderGroup = true;
}

/**
 * Gives a render group made by {@link makeScrollingRenderGroup} a fresh group, for a container moved
 * from a destroyed Application's stage to a new one's.
 *
 * QUIRK: a render group keeps the instructions its renderer last built for it, with batches that
 * renderer's batcher made, and pixi rebuilds them only when the group's own structure changes.
 * Moving the root to another stage changes the structure of the stage it leaves and the one it
 * joins, not its own, so the new renderer could replay the old one's batches. Turning the group
 * off and on again hands the container a group with nothing built, which the new renderer builds
 * from scratch at its first render. Call it while the container is off every stage.
 */
export function renewRenderGroup(container: Container): void {
  container.isRenderGroup = false;
  container.isRenderGroup = true;
}
