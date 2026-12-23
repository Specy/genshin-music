import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'
import type {ComposerCache} from '$cmp/pages/Composer/ComposerCache'
import {GRID_BAR_LINE_WIDTH, GRID_HATCH_SPACING, GRID_LINE_WIDTH} from '$cmp/pages/Composer/ComposerCache'
//an inert row band stops short of its column's edge line, which is wider on a bar's last column
const isRowBandWidth = (width: number) =>
    width === COLUMN_WIDTH - GRID_LINE_WIDTH || width === COLUMN_WIDTH - GRID_BAR_LINE_WIDTH

/**
 * The composer renderer's column POOL and its update() diff (2026-08-06 reactive-model plan,
 * phase 3). Before this phase, drawNotesStage destroyed and rebuilt every display object in the
 * visible window on every update - ~276 pixi nodes per playback tick at the shipped default - and
 * computeTailsByColumn walked columns 0..visibleEnd, a scan that grew as playback advanced.
 *
 * THE INVARIANT, stated once so the cases below read as instances of it:
 *
 *   update() decides how much to repaint by comparing the state it last PAINTED against the one it
 *   was handed now. That only means anything if each state is a MOMENT - values taken out of the
 *   song when the canvas was told something changed. A field reached through a shared live song is
 *   the same value on both sides, so the branch it gates is permanently false; and `song.columns`
 *   keeps one identity across the edits that mutate columns in place, so an identity comparison of
 *   it does not see those. `structureVersion` is the value that moves on every graph edit - and it
 *   is per-song, so the columns identity is compared beside it for the song-swap case.
 *
 * AND ITS PER-COLUMN HALF (phase 4), which is the same idea one level down. A graph edit repaints
 * only the drawn columns whose own `NoteColumn.version` counter differs from what their view last
 * painted; every other input to a column's pixels forces the whole window instead, and the rows
 * below pin each of those - moving any one of `currentLayer`, `instruments`, `breakpoints`,
 * `selectedColumns`, `beatMarks` or `smoothScroll` onto the narrowed path fails three to five
 * tests.
 *
 * The key a view holds is the PAIR (column object, version). The object half is the one this file
 * has to construct a case for: addColumns/removeColumns/pasteColumns splice the live array in
 * place, so column objects move to new INDEXES without the array's identity moving, and two
 * counters sitting at the same number is an ordinary coincidence - see the two rows that build
 * exactly that and assert it. A version-only key fails them with `!==` and with `>` alike.
 *
 * What this file does NOT distinguish, said here rather than left to be rediscovered: `>` versus
 * `!==` while the object half is present (a given column's counter only increments, so the two
 * cannot differ), and clearing a parked view's key (redundant against the renderer painting every
 * view the pool hands to a new column). Both are pinned only in the forms above, and the renderer
 * says so at each.
 *
 * THE SILENT FAILURE MODE the pool introduces is a reused view showing something its previous
 * occupant left behind - a texture, an alpha, a note sprite that should have been hidden. Nothing
 * about that is visible in HOW MUCH was repainted, so counting repaints cannot see it. The second
 * and third parts below are aimed at it, and each compares against a reference the pooled path had
 * no hand in producing.
 *
 * Eight parts, because they fail on different mistakes:
 *
 *  - the RECALCULATION TABLE drives the real renderer with ONE stable ComposedSong and asserts how
 *    much each kind of change repainted. It fails when a diffed field goes back to being read
 *    through the song, and when a fast path is taken for a change it cannot apply.
 *  - the EQUIVALENCE part re-runs the same table and asserts that the scene an incremental path
 *    left behind is the scene a SECOND RENDERER, freshly mounted at the same final state with its
 *    own pool and its own texture cache, paints in one go. Nothing of the first renderer's history
 *    reaches the second, so a property the incremental path failed to write is a difference rather
 *    than a shared value. What it cannot see is a mistake both renderers make.
 *  - the CONTENT part compares the same scene against the DRAWING RULES, stated here from the song
 *    and the props. The description of the scene, below, is what is in that comparison; among the
 *    decisions it reaches are where the column container is scrolled to, where each view sits,
 *    which cache slot its background comes from, which rows carry a note sprite and with which
 *    texture, position and alpha, which columns carry the selection overlay and the breakpoint
 *    marker, every tail rectangle - the last found by scanning the whole song from column 0, where
 *    the renderer scans backwards from a bound - and the timeline's background, selection band,
 *    breakpoint markers and viewport outline. It fails on a wrong texture, a wrong position, a
 *    wrong alpha, a sprite that is not shown, a wrong tail colour or geometry, and on a scan bound
 *    that reaches too far or not far enough.
 *  - the tests between the tables and PART FIVE are single claims neither table makes on its own,
 *    each stating at its own site what it is there for.
 *  - PART FIVE, THE GLIDE, turns smooth scrolling on and states where the playhead is at fractions
 *    of a column over a driven clock. It fails on a chase-toward-a-target implementation, on
 *    travel that does not start at the tick that announced its column, and on a queue that drops
 *    segments.
 *  - PART SIX, THE FRAME LOOP, reads how often the renderer ASKED to render rather than what it
 *    painted - the half a scene description cannot see. It fails on a loop that runs while idle, on
 *    a cap or a skipped frame, on a second loop (pixi's ticker) beside the renderer's own, and on a
 *    render per tick rather than per frame that moved.
 *  - PART SEVEN, MANUAL SCROLLING, drives a drag, a wheel and the mini-timeline in BOTH scroll
 *    modes. It fails on quantised motion, on a gesture fought by its own selectColumn round-trip,
 *    on one that never settles, and on a gesture nothing ends.
 *  - PART EIGHT, THE MOMENTUM COAST, drives the Flick / Coast / Catch physics a stage-drag
 *    release earns while smooth scrolling is on and the song is stopped. It fails on a landing
 *    the closed form did not fix at release, on a Coast reachable in snap mode or during playback
 *    or a recording, on a Catch whose release clicks, and on a publish stream that sounds a
 *    column or repeats one.
 *
 * BOTH tables read the same description of the scene (Harness.paintedScene), so WHAT THAT
 * DESCRIPTION CARRIES is what either of them can see. It carries, for every child of a pooled
 * column view and of the timeline: the cache slot its texture came from, its x, its y, its alpha
 * and whether it is shown at all. It carries the placement and presentation of every container
 * those children hang off, up to and including the Application's stage - a scene displaced, faded
 * or hidden at its ROOT is a scene every child of which still reads correct. That includes the
 * TIMELINE STRIP, the root carrying the mini-timeline's offset down the shared canvas, which is
 * what says the timeline is drawn on the canvas at all and where. And it carries the two things
 * outside the pixi scene graph that blank the canvas on their own: what the Application clears to
 * behind the columns, and the canvas ELEMENT's whole inline style.
 *
 * Deliberate omissions, each of them somewhere a defect can sit unseen. What a hidden or parked
 * object still holds: a sprite that is hidden or at PARKED_X reads as absent (draws()), which is
 * what lets a pooled view keep more note sprites than its column needs, and the pool keep views
 * for columns that left the window. (The TIMELINE canvas' clear colour used to be one of these and is now
 * COVERED rather than dropped: there is one canvas and one clear colour, stated above, and the
 * strip's own background op states the rest.) Pixels: nothing rasterises, so two textures differ by the cache slot they came
 * from rather than by what they look like. And whatever the fakes below do not model at all - the
 * readers can only report what those objects hold, so a pixi property the fakes never gave them is
 * invisible here by construction.
 *
 * Known unpinned areas, as of the close of phase 3 - written down because a list of what a guard
 * does NOT cover ages better than a claim that it covers everything, and each of these was found by
 * mutating the code and watching this file stay green:
 *  - computeCanvasSize()'s inPreview BRANCH. `canvasWidth` is what the renderer reports through
 *    onGeometryChange and the heights are what it passed to resize(); geometry() cross-checks the
 *    cache against them, so an INCONSISTENCY fails, but a size wrong the same way in all three is
 *    endorsed HERE. The non-preview formula is not unguarded any more: test/composerCanvasCss.test.ts
 *    re-derives `85vw - 45px`, `45vh`, both row-height scales and both roundings against the CSS
 *    placeholder, so mutating any of them fails there (and, through the canvas width, ~200 rows
 *    here). What survives everything is the four PREVIEW factors - 0.8/0.55 on width, 0.8/0.6 on
 *    height, and the 900px body-width they switch on: composerCanvasCssSize returns null in preview
 *    on purpose, so that matrix never reaches the branch, and no harness here mounts with
 *    `inPreview`. Each of the four can be changed with the whole suite green.
 *  - the pixi interaction wiring on the root containers, EXCEPT the two hitareas, which 'what the
 *    notes stage answers a pointer on' and 'which surface a pointer on the merged canvas reaches'
 *    state between them - including both of the timeline's clauses, the one that keeps its own drag
 *    alive outside the canvas and the one that defers to a press on the notes surface. `eventMode`
 *    and `interactiveChildren` are still unread, so a container routing nothing at all reads here
 *    the same as one routing everything. What ORDERS the two hitareas is pixi's own reverse walk,
 *    which the fakes do not model: mount() states the child order that decides it instead.
 *  - the Application constructor options other than `autoStart`, which FakeApplication.init() reads
 *    because whether pixi's ticker starts hangs off it. resolution, autoDensity, antialias and the
 *    initial canvas size are still discarded and so invisible.
 *  - what a render group actually CHANGES. FakeContainer.enableRenderGroup records the call and the
 *    scene it produces is identical either way, which is the point of the real one - so what is
 *    pinned is that the renderer asks for it, not that pixi then moves the transform to the GPU.
 *  - teardown: nothing requires the Application to be destroyed, though destroy()'s own comment
 *    calls that a hard requirement against a WebGL leak on remount.
 *  - the rules this file imports from production rather than restating - nearestEven,
 *    computeGridRowCellMarks, computeGridStrandedMarks, gridRowForNumber, isColumnVisible. A
 *    defect inside one of those is followed by the reference rather than caught, EXCEPT where a
 *    second, independent statement pins it (the closed-form window range does this for
 *    isColumnVisible; 'one Note Id, one row, whatever the track's instrument' does it for the
 *    canonical placement, stating the rows in game.json's own terms instead of the helper's).
 *  - an edit to a column entirely OUTSIDE the drawn window. It is correct because the column is
 *    painted on the way in, but nothing here drives that.
 *  - a wrong skip whose stale content happens to equal the correct content. Invisible by
 *    construction, since the scene is compared as values - and harmless for the same reason.
 *  - over-repainting BEYOND the marked set. Only the counts can see it, and only on the rows that
 *    state an exact painted set rather than 'window'.
 *  - the SPLIT between the notes region and the timeline band is what the renderer REPORTS, and
 *    geometry() cross-checks it against the one resize() and against the cache - so an
 *    inconsistency fails, but a split wrong the same way in all three is endorsed. Before the two
 *    canvases were merged the timeline's height was read off a SECOND resize() call, which was an
 *    independent reading; the report replaces it.
 *  - the strip's background before the FIRST cache exists. drawTimelineStage draws the bar
 *    unconditionally and gates only the selection band and the markers on cacheData, but every
 *    harness here waits the cache out at mount, so no scene is ever read in that window and moving
 *    the bar back inside the gate is endorsed. What that costs in the app is the mini-timeline
 *    showing the Application's clear colour for the ~50ms of the cache debounce.
 *  - WHERE App.css ACTUALLY PUTS THE THREE TIMELINE BUTTONS. They are absolutely positioned HTML
 *    floating over the composer canvas, and the renderer holds the drawn strip clear of them by
 *    reproducing their footprint in px (composerCanvasGeometry's TIMELINE_INSET_LEFT/RIGHT) - so
 *    'which surface a pointer on the merged canvas reaches' does now state that the strip declines
 *    `0..80` and `W-41.6..W`, which is the renderer's half of the claim. What it cannot state is
 *    that the stylesheet lays the buttons out in exactly those bands: jsdom performs no layout.
 *    test/composerCanvasCss.test.ts covers as much of the other half as can be covered without a
 *    browser - the declared `2.2rem`/`0.2rem`/`flex-shrink` against those constants, and the two
 *    inline `margin-left` overrides in ComposerCanvas.svelte, read as text, that the 80px and the
 *    41.6px each rest on.
 *  - the render count was a PAIR (one per Application) and is now one number. Every row asserted
 *    the same value twice, so no row's claim changed - but the equality of the two incidentally
 *    proved the gated timeline render had fired on the rows where it was 1, and nothing states that
 *    now. What replaces it is the gate test in PART SIX, which reads the outline's x per frame.
 *
 * HOW MUCH was repainted, AND WHICH COLUMNS, is observed indirectly, because everything the
 * renderer decides is private. Each counter of Repainted rides on something the class does in one
 * place:
 *  - painting a column writes that view's background texture once, which nothing else does (a
 *    paint no longer has to clear the view's tail Graphics: one that held nothing and gets nothing
 *    is left alone, see ColumnView.tails). `columnPaints` and `paintedColumns` both read those
 *    writes over EVERY view of the pool, parked ones included, which an update never destroys, and
 *    push() asserts that each view counted was painted once and draws;
 *  - rebuilding the timeline content removeChildren()s the timeline content container, which
 *    nothing else in the class calls;
 *  - the class constructs plain Containers in two places - its persistent scene containers, in
 *    field initialisers that run before init(), and the pooled views - so once a harness is mounted,
 *    container constructions and destructions read as "the pool grew" / "the pool was thrown away".
 *    A Sprite and a Graphics each un-count themselves in their own constructor.
 *  - Application.render() is the "did this update do anything at all" channel, and the rows where
 *    it is 0 are what make the rest mean something. ONE number: the composer has one Application
 *    since the mini-timeline moved onto the notes canvas. The canvas renders only in a frame
 *    (ADR-0029): an update paints at once and asks for one frame, which push() delivers before it
 *    counts (deliverAskedFrame), so a row's count is still the update's own.
 *  - and, for the parts that drive a MOTION rather than an update, the renderer's FrameLoop, watched
 *    through `frameLoops`: whether it is running and how many frames have called it back. Those
 *    are what "the idle case does no per-frame work" is stated in, since a loop that runs and paints
 *    nothing moves no other counter here.
 *
 * Textures are named by the CACHE SLOT they came from (`standardLarger[1]`, `notes[33]`), which is
 * what lets two renderers with two separate ComposerCaches be compared at all, and what lets the
 * content part say which slot it expects instead of which object. The mock below records every
 * ComposerCache the renderers build so the harness can read those slots; the sizes that cache was
 * handed are read too, but as something to CHECK a derived geometry against rather than as the
 * geometry itself - see Geometry, which is also where the canvas sizes and the reported width come
 * in.
 */

const counters = vi.hoisted(() => ({
    constructed: {containers: 0, sprites: 0, graphics: 0, texts: 0, meshes: 0},
    destroyed: {containers: 0, sprites: 0, graphics: 0, texts: 0, meshes: 0},
    graphicsClears: 0,
    /**
     * THE CHANGES OF STRUCTURE made under `watched` (a node and everything below it), by kind - each
     * of them is what makes pixi rebuild a render group's whole instruction set on its next render
     * (RenderGroup.structureDidChange: a child added, removed or swapped, a `visible` flipped).
     * Counted only while `watched` is set, which is how a test points it at the notes group.
     */
    watched: null as unknown,
    structure: {added: 0, removed: 0, swapped: 0, visibleFlips: 0},
    /**
     * Calls under `watched` that change a Graphics' shapes (a clear, a rect, a fill): pixi rebuilds
     * the render group's instructions for any change to a batchable Graphics, so these count as
     * much as a change of structure does (GraphicsPipe.validateRenderable).
     */
    graphicsRedrawn: 0,
    /**
     * Band meshes under `watched` given a geometry of another size: pixi rebuilds the group's
     * instructions for a batched mesh whose count of vertices changed (MeshPipe.validateRenderable).
     */
    meshResizes: 0,
    reset() {
        this.watched = null
        this.graphicsRedrawn = 0
        this.meshResizes = 0
        this.structure.added = 0
        this.structure.removed = 0
        this.structure.swapped = 0
        this.structure.visibleFlips = 0
        this.constructed.containers = 0
        this.constructed.sprites = 0
        this.constructed.graphics = 0
        this.constructed.texts = 0
        this.constructed.meshes = 0
        this.destroyed.containers = 0
        this.destroyed.sprites = 0
        this.destroyed.graphics = 0
        this.destroyed.texts = 0
        this.destroyed.meshes = 0
        this.graphicsClears = 0
    },
}))

const pixi = vi.hoisted(() => {
    let nextTextureId = 0

    //ids, not bare objects: two distinct `{}` textures would compare EQUAL under a structural
    //comparison, and the harness identifies a texture by looking it up in the cache it came from
    class FakeTexture {
        readonly textureId = nextTextureId++
        /**
         * The draw ops the Graphics this texture was rasterised FROM carried, snapshotted at
         * generateTexture. Nothing in the scene descriptions reads it - a sprite is still named by
         * the cache slot its texture sits in - and it exists for the one claim a slot name cannot
         * make: that two slots hold DIFFERENT PICTURES. The off-scale ♯/♭ variants are the case
         * (ADR-0007 phase D): they differ from the plain icon only by the glyph drawn into them.
         */
        readonly ops: unknown[]
        /**
         * The size of what it was rasterised into, which the renderer reads of one texture only: the
         * hatch tile its band meshes repeat (GRID_HATCH_SPACING, 7px, the tile's own units).
         */
        readonly source = {width: 7, height: 7}

        constructor(ops: unknown[] = []) {
            this.ops = [...ops]
        }

        destroy() {}

        /** pixi's 1x1 white texture, which a row band repeats where the cache has no hatch tile */
        static readonly WHITE = new FakeTexture()
    }

    type DestroyOptions = boolean | {children?: boolean, context?: boolean, texture?: boolean} | undefined

    /**
     * The one field of pixi's FederatedPointerEvent this renderer's handlers read. Registered
     * handlers are kept rather than dropped so a test can DRIVE one: the click handling is
     * production code that no scene description reaches, and the scroll offset it inverts is
     * otherwise stated in exactly one place - see the offset-inverse test.
     */
    interface FakePointerEvent {
        globalX: number
        globalY?: number
        pointerId?: number
        pointerType?: string
    }

    class FakeContainer {
        readonly kind: 'containers' | 'sprites' | 'graphics' | 'meshes' = 'containers'
        children: FakeContainer[] = []
        parent: FakeContainer | null = null
        eventMode = 'none'
        interactiveChildren = true
        hitArea: unknown
        /**
         * Recorded rather than modelled, exactly like isRenderGroup: what a mask DOES is a stencil
         * pass on the GPU and a prune in pixi's own hit testing, neither of which exists here. What
         * this holds is which node the renderer pointed at, which is the half a defect can move.
         */
        mask: unknown = null
        destroyed = false
        /**
         * Whether enableRenderGroup() was called on this container. Recorded rather than modelled:
         * a render group changes WHERE pixi applies the container's transform (a GPU uniform on the
         * group instead of a CPU rewrite of every descendant's vertices) and nothing about what the
         * scene holds, so there is nothing here for it to change - only the call to pin.
         */
        isRenderGroup = false
        x = 0
        y = 0
        zIndex = 0
        alpha = 1
        /** how a container rebuild is observed: removeChildren() is what a rebuild does first */
        clears = 0
        readonly listeners = new Map<string, ((event: FakePointerEvent) => void)[]>()

        private shown = true

        constructor() {
            counters.constructed.containers++
        }

        /** Whether this node is `watched` or below it - see counters.structure. */
        protected watched(): boolean {
            for (let node: FakeContainer | null = this; node; node = node.parent) {
                if (node === counters.watched) return true
            }
            return false
        }

        //an ACCESSOR so that a flip can be counted: pixi's own setter returns at once on an unchanged
        //value and marks the render group's structure as changed on a real one
        get visible(): boolean {
            return this.shown
        }

        set visible(value: boolean) {
            if (value === this.shown) return
            this.shown = value
            if (this.watched()) counters.structure.visibleFlips++
        }

        //VARIADIC LIKE pixi's own (`addChild(...children)`, returning the first): a renderer that
        //builds a container with one call for several children must not lose all but the first,
        //which a one-argument fake did silently (the add-page button's plus, once)
        addChild<T extends FakeContainer>(child: T, ...more: FakeContainer[]): T {
            for (const each of [child, ...more]) {
                this.children.push(each)
                each.parent = this
                if (this.watched()) counters.structure.added++
            }
            return child
        }

        addChildAt<T extends FakeContainer>(child: T, index: number): T {
            this.children.splice(index, 0, child)
            child.parent = this
            if (this.watched()) counters.structure.added++
            return child
        }

        //pixi's own (childrenHelperMixin): the two trade places, and the group's structure changed
        swapChildren(child: FakeContainer, child2: FakeContainer): void {
            const at = this.children.indexOf(child)
            const at2 = this.children.indexOf(child2)
            this.children[at] = child2
            this.children[at2] = child
            if (this.watched()) counters.structure.swapped++
        }

        //the carried note's layer is put on the stage just above the playhead (mountCarryLayer)
        getChildIndex(child: FakeContainer): number {
            return this.children.indexOf(child)
        }

        removeChild<T extends FakeContainer>(child: T): T {
            const at = this.children.indexOf(child)
            if (at !== -1) {
                if (this.watched()) counters.structure.removed++
                this.children.splice(at, 1)
            }
            child.parent = null
            return child
        }

        removeChildren(): FakeContainer[] {
            this.clears++
            if (this.watched()) counters.structure.removed += this.children.length
            const children = this.children
            this.children = []
            for (const child of children) child.parent = null
            return children
        }

        on(event: string, handler: (event: FakePointerEvent) => void) {
            const registered = this.listeners.get(event)
            if (registered) registered.push(handler)
            else this.listeners.set(event, [handler])
            return this
        }

        enableRenderGroup() {
            this.isRenderGroup = true
        }

        /** Deliver a pointer event to whatever this container registered for it. */
        emit(event: string, payload: FakePointerEvent) {
            for (const handler of this.listeners.get(event) ?? []) handler(payload)
        }

        //recursive, unlike the fake test/composerRenderLoop.test.ts carries: pixi's own
        //destroy({children: true}) tears down the whole subtree, and a no-op destroy would let a
        //pool that DROPS its views on the floor read exactly like one that reuses them
        destroy(options?: DestroyOptions) {
            if (this.destroyed) return
            this.destroyed = true
            counters.destroyed[this.kind]++
            const children = this.removeChildren()
            const destroyChildren = typeof options === 'boolean' ? options : options?.children
            if (destroyChildren) for (const child of children) child.destroy(options)
        }
    }

    class FakeGraphics extends FakeContainer {
        override readonly kind = 'graphics' as const
        /** every draw op since the last clear(), so a snapshot can compare the DRAWING, not just its existence */
        ops: unknown[] = []

        constructor() {
            super()
            counters.constructed.containers--
            counters.constructed.graphics++
        }

        clear() {
            counters.graphicsClears++
            if (this.watched()) counters.graphicsRedrawn++
            this.clears++
            //a NEW array, so a snapshot taken before this call keeps the ops it saw
            this.ops = []
            return this
        }

        rect(x: number, y: number, width: number, height: number) {
            if (this.watched()) counters.graphicsRedrawn++
            this.ops.push(['rect', x, y, width, height])
            return this
        }

        roundRect(x: number, y: number, width: number, height: number, radius: number) {
            this.ops.push(['roundRect', x, y, width, height, radius])
            return this
        }

        poly(points: number[]) {
            this.ops.push(['poly', points])
            return this
        }

        //the path builders, for outlines no primitive states exactly - the Column Ruler's flag is
        //the only one so far (a rectangle rounded at the TOP corners only)
        moveTo(x: number, y: number) {
            this.ops.push(['moveTo', x, y])
            return this
        }

        lineTo(x: number, y: number) {
            this.ops.push(['lineTo', x, y])
            return this
        }

        quadraticCurveTo(cpx: number, cpy: number, x: number, y: number) {
            this.ops.push(['quadraticCurveTo', cpx, cpy, x, y])
            return this
        }

        closePath() {
            this.ops.push(['closePath'])
            return this
        }

        roundShape(points: {x: number, y: number}[], radius: number) {
            this.ops.push(['roundShape', points, radius])
            return this
        }

        circle() {
            return this
        }

        moveTo(x: number, y: number) {
            this.ops.push(['moveTo', x, y])
            return this
        }

        lineTo(x: number, y: number) {
            this.ops.push(['lineTo', x, y])
            return this
        }

        fill(style: unknown) {
            if (this.watched()) counters.graphicsRedrawn++
            this.ops.push(['fill', style])
            return this
        }

        stroke(style: unknown) {
            this.ops.push(['stroke', style])
            return this
        }
    }

    class FakeSprite extends FakeContainer {
        override readonly kind = 'sprites' as const
        private shownTexture: FakeTexture | undefined
        /**
         * How many times `texture` has been WRITTEN since construction, changed or not. A column
         * view's paint writes its background's texture exactly once, so this is how the harness
         * tells which views a push painted (see push()).
         */
        textureWrites = 0
        readonly anchor = {set: () => {}}
        //written by the carried note's paint (drawCarriedNote), which no scene description reads
        readonly scale = {set: () => {}}

        constructor(texture: FakeTexture) {
            super()
            counters.constructed.containers--
            counters.constructed.sprites++
            //the constructor's texture is not a write: a view made during a push is painted by it
            this.shownTexture = texture
        }

        get texture(): FakeTexture | undefined {
            return this.shownTexture
        }

        set texture(texture: FakeTexture | undefined) {
            this.shownTexture = texture
            this.textureWrites++
        }
    }

    /**
     * pixi's MeshGeometry, as the Pro View's band mesh uses it: the arrays it was made with, which
     * the renderer writes in place, and the buffers it says it wrote.
     */
    class FakeMeshGeometry {
        readonly positions: Float32Array
        readonly uvs: Float32Array
        readonly indices: Uint32Array
        batchMode = 'auto'
        bufferUpdates = 0
        destroyed = false

        constructor(options: {positions: Float32Array, uvs: Float32Array, indices: Uint32Array}) {
            this.positions = options.positions
            this.uvs = options.uvs
            this.indices = options.indices
        }

        getBuffer(_name: string) {
            return {
                update: () => {
                    this.bufferUpdates++
                },
            }
        }

        destroy() {
            this.destroyed = true
        }
    }

    /**
     * pixi's Mesh, as the Pro View's row bands are one per view: a geometry drawn with one texture
     * in one tint. Nothing is rasterised; the scene descriptions read the quads off the geometry.
     */
    class FakeMesh extends FakeContainer {
        override readonly kind = 'meshes' as const
        texture: FakeTexture
        tint = 0xffffff
        private shownGeometry: FakeMeshGeometry

        constructor(options: {geometry: FakeMeshGeometry, texture: FakeTexture}) {
            super()
            counters.constructed.containers--
            counters.constructed.meshes++
            this.shownGeometry = options.geometry
            this.texture = options.texture
        }

        get geometry(): FakeMeshGeometry {
            return this.shownGeometry
        }

        set geometry(geometry: FakeMeshGeometry) {
            if (geometry.positions.length !== this.shownGeometry.positions.length && this.watched()) {
                counters.meshResizes++
            }
            this.shownGeometry = geometry
        }
    }

    /**
     * pixi's Text, modelled as the thing the Pro View's row-label strip does to it and nothing more:
     * a container that carries a string, a style object and an anchor. PART NINE never reads a label
     * (nothing rasterises here, so a Text's whole visible output is its own texture), and the earlier
     * parts never construct one - what this exists for is to let a PRO renderer mount at all.
     */
    class FakeText extends FakeContainer {
        override readonly kind = 'text' as const
        text: string
        style: Record<string, unknown>
        readonly anchor = {set: () => {}}

        constructor(options?: {text?: string, style?: Record<string, unknown>}) {
            super()
            counters.constructed.containers--
            counters.constructed.texts++
            this.text = options?.text ?? ''
            this.style = {...options?.style}
        }
    }

    class FakeRectangle {
        constructor(_x: number, _y: number, _width: number, _height: number) {}
    }

    //the hatch fill's tile offset (ComposerRenderer.hatchFill)
    class FakeMatrix {
        tx = 0
        ty = 0
        translate(x: number, y: number) {
            this.tx += x
            this.ty += y
            return this
        }
    }

    const applications: FakeApplication[] = []

    /**
     * pixi's Ticker, modelled only as far as the renderer has to leave it alone: who is listening,
     * whether it was started, and whether it ever asked the browser for a frame. The renderer's
     * frames come from its own FrameLoop (see `frameLoops` below), so the one claim this carries is
     * the negative one - the Application's ticker holds no listener and never asks for a frame.
     *
     * `start()` follows pixi's `_requestIfNeeded`: a started ticker requests a frame only while it has
     * a listener (node_modules/pixi.js/lib/ticker/Ticker.mjs), which is why removing pixi's render
     * listener leaves even an accidental start asking for nothing.
     */
    class FakeTicker {
        started = false
        framesRequested = 0
        destroyed = false
        readonly listeners: {fn: unknown, context: unknown, priority: number}[] = []

        add(fn: unknown, context: unknown, priority = 0) {
            this.listeners.push({fn, context, priority})
            if (this.started) this.requestIfNeeded()
            return this
        }

        remove(fn: unknown, context: unknown) {
            for (let i = this.listeners.length - 1; i >= 0; i--) {
                const listener = this.listeners[i]
                if (listener.fn === fn && listener.context === context) this.listeners.splice(i, 1)
            }
            return this
        }

        start() {
            this.started = true
            this.requestIfNeeded()
        }

        stop() {
            this.started = false
        }

        //Ticker.destroy() begins with this.stop()
        destroy() {
            this.stop()
            this.destroyed = true
            this.listeners.length = 0
        }

        private requestIfNeeded() {
            if (this.listeners.length > 0) this.framesRequested++
        }
    }

    class FakeApplication {
        renders = 0
        /**
         * The column container's x AS EACH RENDER SAW IT. One line, and it is what lets a test say
         * that the offset a frame computed is the offset that frame rendered - a claim no position
         * assertion can make, because they all read the container after the fact.
         */
        readonly renderedX: number[] = []
        readonly ticker = new FakeTicker()
        readonly canvas = document.createElement('canvas')
        readonly stage = new FakeContainer()
        /**
         * Every (width, height) this Application's renderer was resized to, in call order. It is
         * the only record of the size the CANVAS was actually given: init()'s options are handed to
         * a no-op below, and every later size arrives through resize().
         */
        readonly resizes: [number, number][] = []
        readonly renderer = {
            background: {color: 0},
            resize: (width: number, height: number) => {
                this.resizes.push([width, height])
            },
            generateTexture: (options?: {target?: {ops?: unknown[]}}) =>
                new FakeTexture(options?.target?.ops ?? []),
        }

        constructor() {
            applications.push(this)
        }

        /**
         * TickerPlugin.init's two load-bearing lines, in the order it runs them: the `ticker` setter
         * registers `this.render` at UPDATE_PRIORITY.LOW UNCONDITIONALLY, and only then does
         * `autoStart` decide whether `start()` is called. Modelling that is what makes it possible
         * for this file to see the renderer removing that listener, which would otherwise render on
         * every frame of a ticker that anything started.
         */
        async init(options?: {autoStart?: boolean}) {
            this.initOptions = options
            this.ticker.add(this.render, this, -25)
            if (options?.autoStart) this.ticker.start()
        }

        initOptions: {autoStart?: boolean} | undefined

        start() {
            this.ticker.start()
        }

        stop() {
            this.ticker.stop()
        }

        render = () => {
            this.renders++
            this.renderedX.push(this.stage.children[0]?.x ?? Number.NaN)
        }

        //Application.destroy runs the plugin destroy hooks, and TickerPlugin.destroy destroys the
        //ticker - which stops it first
        destroy() {
            this.ticker.destroy()
        }
    }

    return {
        Application: FakeApplication,
        Container: FakeContainer,
        Graphics: FakeGraphics,
        Matrix: FakeMatrix,
        Rectangle: FakeRectangle,
        Sprite: FakeSprite,
        Text: FakeText,
        Texture: FakeTexture,
        Mesh: FakeMesh,
        MeshGeometry: FakeMeshGeometry,
        applications,
    }
})

vi.mock('pixi.js', () => pixi)

/**
 * THE RENDERER'S FRAME LOOP, observed. The real FrameLoop is used - its frames come off the fake
 * clock's requestAnimationFrame, which vi.useFakeTimers fires every 16ms with performance.now() -
 * and only its construction and its callback are watched. Each loop is recorded with the frames
 * that called it back, in two kinds: `frames`, those of the RUNNING loop - the frame rule's, which
 * step a motion - with the time the last one was handed, and `singleFrames`, the single frames a
 * change asked for while it was not running, which only render (ADR-0029). That is what the
 * harness's frameLoop() and msSinceLastFrame() read; `loop.isRunning` is the frame rule's state.
 */
interface RecordedFrameLoop {
    /** null only inside the loop's own constructor, before super() has returned it */
    loop: FrameLoop | null
    frames: number
    singleFrames: number
    lastFrameMs: number
}

const frameLoops = vi.hoisted((): RecordedFrameLoop[] => [])

vi.mock('$core/FrameLoop', async importOriginal => {
    const actual = await importOriginal<typeof import('$core/FrameLoop')>()
    class RecordingFrameLoop extends actual.FrameLoop {
        constructor(...[callback, options]: ConstructorParameters<typeof actual.FrameLoop>) {
            const record: RecordedFrameLoop = {
                loop: null,
                frames: 0,
                singleFrames: 0,
                lastFrameMs: Number.NaN,
            }
            super(frameTimeMs => {
                if (record.loop?.isRunning) {
                    record.frames++
                    record.lastFrameMs = frameTimeMs
                } else {
                    record.singleFrames++
                }
                callback(frameTimeMs)
            }, options)
            record.loop = this
            frameLoops.push(record)
        }
    }
    return {...actual, FrameLoop: RecordingFrameLoop}
})

/**
 * A PAGE THAT CAN BE HIDDEN, AND A FRAME THAT CAN BE RUN AT A CHOSEN TIME, over the fake clock's
 * requestAnimationFrame. The stand-in installed in beforeEach hands every request to the fake clock
 * as before, so advancing the timers still fires the frames on the clock's 16ms grid. On top of it:
 *  - `hidden`: a browser delivers no animation frame to a hidden page, and the fake clock would. While
 *    it is set, a frame that comes due is held instead of delivered, until show() asks the clock for
 *    the next frame on its behalf - the first frame after the page comes back;
 *  - runFrame(time): delivers every frame now pending at once, handing it `time` - which is how a
 *    test states a frame that BEGAN before the moment its callback runs (a browser's frame time is
 *    when the frame started, and input handled in that frame stamps a later performance.now()).
 */
const page = {
    hidden: false,
    held: new Map<number, FrameRequestCallback>(),
    show: () => {},
    runFrame: (_frameTimeMs: number) => {},
}

function installHideablePage() {
    const clockRequest = globalThis.requestAnimationFrame
    const clockCancel = globalThis.cancelAnimationFrame
    let nextId = 1
    //our id -> the clock's id and the callback, for every request neither delivered, held nor
    //cancelled
    const scheduled = new Map<number, {clockId: number, callback: FrameRequestCallback}>()
    const schedule = (id: number, callback: FrameRequestCallback) => {
        const clockId = clockRequest(frameTimeMs => {
            scheduled.delete(id)
            if (page.hidden) page.held.set(id, callback)
            else callback(frameTimeMs)
        })
        scheduled.set(id, {clockId, callback})
    }
    page.hidden = false
    page.held.clear()
    page.show = () => {
        page.hidden = false
        const held = [...page.held]
        page.held.clear()
        for (const [id, callback] of held) schedule(id, callback)
    }
    page.runFrame = (frameTimeMs: number) => {
        const due = [...scheduled.values()]
        scheduled.clear()
        for (const {clockId} of due) clockCancel(clockId)
        for (const {callback} of due) callback(frameTimeMs)
    }
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
        const id = nextId++
        schedule(id, callback)
        return id
    })
    vi.stubGlobal('cancelAnimationFrame', (id: number) => {
        const entry = scheduled.get(id)
        if (entry) clockCancel(entry.clockId)
        scheduled.delete(id)
        page.held.delete(id)
    })
}

/**
 * THE FRAME A CHANGE ASKED FOR, delivered now. The renderer renders only in a frame (ADR-0029): a
 * change paints the scene at once and asks for one frame to render it, which in a browser runs
 * before the next paint. A harness's push() stands for an update AND the paint after it, so it
 * delivers that frame at once - and so does any test that wants to read what a handler rendered.
 * While the loop runs it delivers nothing: the loop's own next frame, on the clock's 16ms grid, is
 * the one that renders, exactly as in a browser, and delivering it early would add a frame the
 * glide rows below do not expect.
 */
function deliverAskedFrame(record: RecordedFrameLoop | undefined) {
    if (!record?.loop?.isRunning) page.runFrame(performance.now())
}

/**
 * Every ComposerCache a renderer builds, in construction order, tagged with the pixi Application it
 * was handed - which is how a cache is attributed to one of two renderers alive at the same time.
 * The real class is used; only its construction is observed.
 */
interface RecordedCache {
    cache: ComposerCache
    app: unknown
}

const caches = vi.hoisted((): RecordedCache[] => [])

vi.mock('$cmp/pages/Composer/ComposerCache', async importOriginal => {
    const actual = await importOriginal<typeof import('$cmp/pages/Composer/ComposerCache')>()
    class RecordingComposerCache extends actual.ComposerCache {
        constructor(props: ConstructorParameters<typeof actual.ComposerCache>[0]) {
            super(props)
            caches.push({cache: this, app: props.app})
        }
    }
    return {...actual, ComposerCache: RecordingComposerCache}
})

import {
    CANONICAL_NOTE_IDS,
    COMPOSER_NOTE_POSITIONS,
    ComposedSong,
    ComposerSettings,
    INSTRUMENTS,
    INSTRUMENTS_DATA,
    NOTES_PER_COLUMN,
    TEMPO_CHANGERS,
    ThemeProvider,
} from './imports'
//the renderer's own rounding helper, used here to DERIVE the column geometry rather than read it
//back off the ComposerCache the renderer built - see Geometry
import {formatMs, nearestEven} from '$core/utils/Utilities'
//the CANVAS placement rules (ADR-0004 under ADR-0007): a row is gridRowForNumber's answer for the
//note's OWN track at its own Basepoint, so the oracles below take the *Grid* helpers.
//computeButtonCellMarks, keyed by the Buttons of the keyboard on screen, belongs to the composer
//KEYBOARD and deliberately does not appear in this file.
//
//Every song here sits at the default Basepoint C, so a note's number equals the Sounding Pitch of
//the button it is entered from; the helpers below still go through the real conversion rather than
//assuming that, because "C makes the two axes coincide" is a property of the fixture, not a rule.
import {
    computeGridRowCellMarks,
    computeGridStrandedMarks,
    effectiveTrackPitch,
    gridRowForNumber,
    nominalToNumber,
    numberToButton,
} from '$core/Songs/noteIds'
//a cell picture's key, which is where the OFF-SCALE hint lives: one picture per (marks, accidental),
//the marks carrying each mark's Track Colour, so the sprite that carries the ♯/♭ is the note's own
import {notePictureKey} from '$cmp/pages/Composer/ComposerCache'
import {NO_MARKS, withBlock, withMark} from '$core/Songs/cellMarks'
import {
    ComposerRenderer,
    COMPOSER_NOTE_PREFILL_CONFIG,
    COMPOSER_PLAYHEAD_CONFIG,
    isColumnVisible,
    type ColumnWindowGeometry,
    type ComposerRendererState,
} from '$cmp/pages/Composer/ComposerRenderer'
//the colours a cell picture's marks are drawn in (ADR-0031), as the theme in use works them out
import {currentTrackPalette} from '$core/theme/trackPalette'
//the slicing thresholds themselves, so the timing rows below state the CONTRACT (work is yielded,
//the sprite appears once the slices have run) instead of hard-coding whatever the knobs are today
import {COMPOSER_TIMELINE_MINIMAP_CONFIG} from '$cmp/pages/Composer/composerTimelineMinimap'
import {PARKED_X} from '$cmp/pixiSpriteSlots'
//the wait before a lost context is given up on and the Application replaced
import {WEBGL_CONTEXT_RECOVERY_TIMEOUT_MS} from '$cmp/pixiContextRecovery'
//the type of what the mock above records: the real class, through its recording subclass
import type {FrameLoop} from '$core/FrameLoop'
//the two ends of the canvas the three DOM timeline buttons stand on, which the renderer holds the
//drawn strip clear of. Imported rather than restated for the same reason nearestEven is: they are
//the definition, and test/composerCanvasCss.test.ts is what pins them against App.css.
import {
    CANVAS_SIDE_BUTTON_WIDTH,
    COLUMN_RULER_HEIGHT,
    TIMELINE_INSET_LEFT,
    TIMELINE_INSET_RIGHT,
    composerColumnRulerY,
    composerNotesRegionY,
} from '$cmp/pages/Composer/composerCanvasGeometry'
//PART TEN's cadence, imported for the same reason the insets are: the ladder IS the definition and
//test/columnRuler.test.ts is what pins it against the spec. What PART TEN checks is the DRAWING
//that reads it - which mark each column gets, where it lands, and what it says.
import {
    COLUMN_RULER_BASE_LABEL_STEP,
    RULER_EDGE_SCROLL_MAX_COLUMNS_PER_SECOND,
    RULER_EDGE_SCROLL_MIN_COLUMNS_PER_SECOND,
    columnRulerBarLength,
    columnRulerLabelStep,
    isColumnRulerLabel,
} from '$cmp/pages/Composer/columnRuler'
//PART NINE's rules, imported for the same reason nearestEven and the insets are: they ARE the axis
//and the framing, pinned in test/proViewGeometry.test.ts against the spec, so restating them here
//would be restating a definition rather than checking one. What PART NINE checks is the INPUT
//machinery that reads them - which cell a pointer resolves to, and what moves the camera.
import {
    PRO_ZOOM_MAX,
    PRO_ZOOM_MIN,
    editableZone,
    lockedCameraY,
    proRowHeight,
    numberAtY,
    numberForRow,
    proStripWidth,
    proViewAxis,
    rowForNumber,
    type ProScroll,
    type ProViewAxis,
} from '$cmp/pages/Composer/proViewGeometry'
import {songNumberSpan} from '$cmp/pages/Composer/proViewNotes'
//the ONE long-press timing, shared by the composer keyboard and the Pro View canvas (spec §12), and
//the wheel's own zoom rate - PART NINE drives a ctrl+wheel and states what one notch comes to
import {COMPOSER_LONG_PRESS_MS, PRO_ZOOM_WHEEL_RATE} from '$cmp/pages/Composer/composerInput'

/**
 * 20, not the shipped default of 35, purely so the window (n/2 + 2 per side, strictly - so n + 3
 * columns for an even n) is 23 rather than 39 and the counts below stay readable. The window MATH
 * is pinned against isColumnVisible for every shipped option in its own test.
 */
const COLUMNS_PER_CANVAS = 20
/** Far enough from both ends of a 100-column song that the window is never clipped. */
const SELECTED = 40

/**
 * The pointerId every single-gesture row here presses with, and the one a SECOND concurrent pointer
 * presses with.
 *
 * They exist because the two canvases became one: pixi dispatches per pointerId and per mouse button
 * against a single EventBoundary now, so a second finger - or a right-button press during a
 * left-button drag - is delivered to the same containers as the gesture already running. Two ids are
 * the whole of what tells "this move continues my drag" from "this move belongs to somebody else".
 */
const PRIMARY_POINTER = 1
const SECOND_POINTER = 2

/** The body rect beforeEach mocks, jsdom measuring nothing on its own. */
const BODY_WIDTH = 1920

/**
 * The notes region's pixel geometry, by ComposerRenderer.computeCanvasSize's own rule over that
 * rect, and the playhead at its centre. The canvas is exactly this wide and TALLER: it carries the
 * mini-timeline band below the notes region, which Geometry states.
 *
 * It is stated here rather than read off a renderer because the window definition is a function of
 * PIXELS now (see ColumnWindowGeometry: a canvas does not hold exactly columnsPerCanvas columns),
 * and several of the expectations below need to evaluate it with no renderer in hand. mount()'s
 * geometry() asserts the renderer reports this same width and derives this same column width, so
 * the duplication fails loudly there instead of quietly moving every window in this file.
 */
//1920 is a DESKTOP body (> COMPOSER_MOBILE_MAX_WIDTH), so this is the desktop half of
//composerCanvasSize's formula: the canvas fills the window - `100vw` less `.tool`'s own `4vw`
//column - rather than the `85vw - 45px` card the layout used before the sidebar became permanent.
//Restated rather than imported, like every other number in this block, so that changing the
//formula fails here instead of moving the whole file's window definition with it.
const CANVAS_WIDTH = nearestEven(BODY_WIDTH * 0.96 - 177.6)
const COLUMN_WIDTH = nearestEven(CANVAS_WIDTH / COLUMNS_PER_CANVAS)
const WINDOW_GEOMETRY: ColumnWindowGeometry = {
    width: CANVAS_WIDTH,
    columnWidth: COLUMN_WIDTH,
    playheadX: CANVAS_WIDTH / 2,
}

/** Nominal Id of a button on the game's default instrument — a Song-Grid row name, never a stored value. */
function idOf(button: number): number {
    return INSTRUMENTS_DATA[INSTRUMENTS[0]].notes[button].nominal
}

/** What a track of `instrument` STORES for that grid row at Basepoint C (ADR-0007 §4). */
function numberOn(instrument: (typeof INSTRUMENTS)[number], nominal: number): number {
    return nominalToNumber(instrument, 'C', nominal)
}

/** numberOn for the two-track songs below: track 0 is INSTRUMENTS[0], track 1 is INSTRUMENTS[1]. */
function numberOf(button: number, track: 0 | 1): number {
    return numberOn(INSTRUMENTS[track], idOf(button))
}

/**
 * Two notes on two tracks in every column, on distinct display rows, plus a span every 8th column,
 * a tempo changer and two breakpoints. Uniform on purpose: every pooled view ends up needing the
 * same two note sprites, so the allocation test's warm-up saturates rather than trickling.
 */
function makeSong(): ComposedSong {
    const song = new ComposedSong('composer renderer', [INSTRUMENTS[0], INSTRUMENTS[1]])
    for (let column = 0; column < song.columns.length; column++) {
        song.addNoteAt(column, 0, numberOf(column % 7, 0), column % 8 === 0 ? 3 : 1)
        song.addNoteAt(column, 1, numberOf((column % 5) + 7, 1))
    }
    song.setTempoChangerAt(5, TEMPO_CHANGERS[1])
    song.breakpoints = [0, 42]
    song.selected = SELECTED
    return song
}

/**
 * A DIFFERENT song with the SAME NUMBER of graph mutations, so both sit at the same
 * structureVersion. That is what makes the song-swap row a test of the `columns` identity
 * comparison rather than of the version one - two freshly loaded songs really can both be at 0,
 * and a version-only diff would report "nothing changed" and keep painting the previous song.
 * The equal-version precondition is asserted in the row itself, so a drift in the counts fails
 * loudly instead of quietly turning this back into a version test.
 */
function makeOtherSong(): ComposedSong {
    const song = new ComposedSong('other song', [INSTRUMENTS[0], INSTRUMENTS[1]])
    for (let column = 0; column < song.columns.length; column++) {
        song.addNoteAt(column, 0, numberOf((column + 3) % 7, 0), 1)
        song.addNoteAt(column, 1, numberOf(((column + 2) % 5) + 7, 1))
    }
    song.setTempoChangerAt(9, TEMPO_CHANGERS[2])
    song.breakpoints = [0]
    song.selected = SELECTED
    return song
}

/**
 * Another song at the SAME structureVersion as makeSong's (asserted where it is used), differing in
 * the one quantity the maxSpan cache holds: makeSong's longest span is 3, this one's is 90. The
 * long note replaces one of the loop's per-column calls rather than being added after it, because
 * every graph mutation bumps the version and the two songs have to end up equal.
 *
 * Button 12 is outside both the track-0 (0..6) and track-1 (7..11) button ranges the loop uses, so
 * nothing later in the song truncates the span.
 */
function makeEquallyVersionedLongSpanSong(): ComposedSong {
    const song = new ComposedSong('long span', [INSTRUMENTS[0], INSTRUMENTS[1]])
    for (let column = 0; column < song.columns.length; column++) {
        song.addNoteAt(column, 0, numberOf(column % 7, 0), 1)
        if (column === 0) song.addNoteAt(0, 1, numberOf(12, 1), 90)
        else song.addNoteAt(column, 1, numberOf((column % 5) + 7, 1))
    }
    song.setTempoChangerAt(5, TEMPO_CHANGERS[1])
    song.breakpoints = [0, 42]
    song.selected = SELECTED
    return song
}

/**
 * An instrument plus one of the default instrument's note ids that lands on NO button of that
 * instrument's own table - the pair that produces a STRANDED note, drawn at the canonical fallback
 * row and dimmed there. Searched for rather than named so this file carries no per-game list; both
 * shipped games have percussion whose table is narrower than the melodic default's.
 */
function strandingPair(): {instrument: (typeof INSTRUMENTS)[number], number: number, row: number} {
    const buttons = INSTRUMENTS_DATA[INSTRUMENTS[0]].notes.length
    for (const instrument of INSTRUMENTS) {
        for (let button = 0; button < buttons; button++) {
            //the number the DEFAULT track stores for that button; the question is whether the
            //candidate instrument can voice it, which is what "stranded on its own track" means
            const number = numberOf(button, 0)
            const placement = gridRowForNumber(instrument, 'C', number)
            if (placement.row !== -1 && placement.stranded) {
                return {instrument, number, row: placement.row}
            }
        }
    }
    throw new Error('no instrument in this game strands any of the default instrument Note Numbers')
}

/**
 * AN OFF-SCALE NUMBER and where it lands (ADR-0007 phase D): a Note Number whose virtual nominal
 * falls BETWEEN two Song-Grid rows, so gridRowForNumber puts it on the nearest one and signs the
 * accidental. `sign` picks which way it sits off that row.
 *
 * Derived from the grid's own ends rather than from a note table, and game-agnostically so: one
 * semitone past the lowest canonical id can only be flat of the lowest row, one past the highest can
 * only be sharp of the highest, whatever ladder the game's grid is. The strandedness is asserted
 * rather than assumed - a game whose instruments sounded past the grid would break the premise, and
 * the row is worth nothing if the note is voiced.
 */
function offScalePair(sign: -1 | 1): {
    instrument: (typeof INSTRUMENTS)[number]
    number: number
    row: number
} {
    const virtual = sign < 0
        ? Math.min(...CANONICAL_NOTE_IDS) - 1
        : Math.max(...CANONICAL_NOTE_IDS) + 1
    for (const instrument of INSTRUMENTS) {
        const placement = gridRowForNumber(instrument, 'C', virtual)
        if (placement.row === -1 || !placement.stranded || placement.accidental !== sign) continue
        return {instrument, number: virtual, row: placement.row}
    }
    throw new Error(`no instrument in this game leaves ${virtual} off-scale`)
}

/** The first drawn column with no note on `row`, so a note added there is the row's only one. */
function drawnColumnWithoutRow(song: ComposedSong, row: number): number {
    for (let index = 0; index < song.columns.length; index++) {
        if (!isColumnVisible(index, song.selected, WINDOW_GEOMETRY)) continue
        //by the canvas' own placement rule: the note's row on ITS OWN track
        const taken = song.columns[index].notes.some(note => {
            const instrument = song.instruments[note.trackIndex]
            return gridRowForNumber(
                instrument?.name ?? '',
                effectiveTrackPitch(instrument, song.pitch),
                note.id
            ).row === row
        })
        if (!taken) return index
    }
    throw new Error(`every drawn column already carries a note on row ${row}`)
}

/**
 * THE PAIR OF NOTE IDS ADR-0004 IS ABOUT, on the game's widest SUB-GRID instrument - one whose own
 * table is narrower than the Song Grid, so its buttons pack against 0 instead of lining up with the
 * grid's rows:
 *  - `playableId`, an id it CAN play whose own button index is NOT the id's canonical row. This one
 *    value is the whole defect: placing by own button drew it at COMPOSER_NOTE_POSITIONS[ownButton],
 *    a different row from the one the same id takes on a full-size track, and one that could collide
 *    with - or silently un-dim - this same instrument's stranded ids;
 *  - `strandedId`, an id it cannot play at all, which the canvas draws dimmed at the id's own row.
 *
 * WIDEST rather than first so this lands on the melodic sub-grid instrument the ADR was written
 * from (genshin NightwindHorn, 14 notes: id 60 sits at its own button 0 rather than canonical row 7,
 * and ids 72-83 strand) rather than on the 8-note drums, while still being a SEARCH - this file
 * carries no per-game instrument list. Sky resolves it to Bells.
 */
function subGridPair(): {
    instrument: (typeof INSTRUMENTS)[number]
    playableId: number
    ownButton: number
    strandedId: number
} {
    const candidates = INSTRUMENTS.map(instrument => ({
        instrument,
        //index INTO CANONICAL_NOTE_IDS is the canonical row, by game.json's positional pairing -
        //stated here rather than taken from gridRowForNumber, which is what production places by
        playableId: CANONICAL_NOTE_IDS.find(
            (id, row) => ![-1, row].includes(numberToButton(instrument, 'C', numberOn(instrument, id)))
        ),
        strandedId: CANONICAL_NOTE_IDS.find(
            id => numberToButton(instrument, 'C', numberOn(instrument, id)) === -1
        ),
        width: INSTRUMENTS_DATA[instrument].notes.length,
    }))
        //Untuned as well as sub-grid: on a register-anchored instrument the probes above
        //conflate the two axes (a grid id it lacks as a NOMINAL can still match a SOUNDING),
        //so "playableId" would name a row the canvas never draws that note on.
        .filter(candidate => candidate.playableId !== undefined && candidate.strandedId !== undefined
            && INSTRUMENTS_DATA[candidate.instrument].notes.every(n => n.sounding === n.nominal))
        //stable, so instruments of equal width keep INSTRUMENTS order and the pick is deterministic
        .sort((a, b) => b.width - a.width)
    const best = candidates[0]
    if (!best) throw new Error('no instrument in this game has a sub-grid table')
    return {
        instrument: best.instrument,
        playableId: best.playableId!,
        ownButton: numberToButton(best.instrument, 'C', numberOn(best.instrument, best.playableId!)),
        strandedId: best.strandedId!,
    }
}

/** The canvas's own props - everything on the renderer state that is not read off the song. */
interface Props {
    isPlaying: boolean
    /** performance.now()-domain start of the selected playback column */
    playbackColumnStartMs: number
    /** unchanged for transport ticks; incremented for play/manual re-anchors */
    playbackAnchorGeneration: number
    isRecordingAudio: boolean
    currentLayer: number
    beatMarks: number
    selectedColumns: number[]
    /**
     * CONTEXT.md: Cut - the band's columns. One array per context, replaced and never edited, for
     * the reason the hoisted `selectedColumns` arrays below give: the renderer compares it by
     * identity, so a fresh literal per update would repaint on every push.
     */
    cutColumns: number[]
    /**
     * WHICH OF THE TWO PLAYBACK SCROLLS the renderer is in, and with it whether the playhead line
     * or the selected-column overlay marks the position. It is an AXIS the parts below choose a
     * value on rather than a section boundary:
     *  - OFF for the repaint table, the equivalence table and most of the content table, because
     *    with it off a playback tick applies itself inside update(), synchronously, which is what
     *    those measure - the diff, the pool and the per-column skip, none of which the glide
     *    changes. It is also the only mode where a selected overlay exists to be read.
     *  - ON for the glide part, where a tick only SCHEDULES and what reaches the screen does so on a
     *    frame; that part drives the clock itself.
     *  - BOTH for the mutual-exclusion part and the manual-scroll part. Those rows state each mode's
     *    own motion rules explicitly rather than assuming that manual input is always continuous.
     */
    smoothScroll: boolean
    bpm: number
}

/**
 * The composer's shipped default bpm, so the glide section exercises the shipped arrangement
 * rather than a convenient one: one column at tempo 1 lasts 273ms, a 1/4 column 68ms, a 1/8
 * column 34ms - the last being where ticks outpace the emitted frames consuming them.
 */
const BPM = 220
/**
 * ComposerRenderer's SCROLL_EASE_MS, restated rather than imported - it is not exported, and a
 * shared constant would move both sides of every expectation together.
 */
const SCROLL_EASE_MS = 140
/** ComposerRenderer's hardware-idle wheel settle timeout, independently restated like the ease. */
const WHEEL_SETTLE_IDLE_MS = 100
/**
 * ComposerRenderer's Flick/Coast constants, restated rather than imported for the same reason as
 * SCROLL_EASE_MS above. PART EIGHT also restates the two closed forms built from them - where a
 * release LANDS and when the Coast ARRIVES - so a drift in any one of these fails there as a
 * wrong destination or a wrong arrival instant rather than moving both sides of the expectation
 * together.
 */
const FLICK_WINDOW_MS = 100
const FLICK_MIN_SPEED_PX_PER_MS = 0.4
const FLICK_MAX_SPEED_PX_PER_MS = 3
const COAST_DECAY_PER_MS = 0.0035
const COAST_ARRIVAL_PX = 0.5

interface Context {
    song: ComposedSong
    props: Props
}

function makeContext(): Context {
    return {
        song: makeSong(),
        props: {
            isPlaying: true,
            playbackColumnStartMs: performance.now(),
            playbackAnchorGeneration: 0,
            isRecordingAudio: false,
            currentLayer: 0,
            beatMarks: 3,
            selectedColumns: [],
            cutColumns: NO_CUT_COLUMNS,
            smoothScroll: false,
            bpm: BPM,
        },
    }
}

/**
 * The song's cumulative ms grid at BPM, exact, accumulated one column at a time as the renderer and
 * the transport build it (ADR-0008) - restated here so that a test can name the instant a column
 * begins and how long its rounded slot lasts: `Math.round(prefix[c + 1]) - Math.round(prefix[c])`.
 */
function columnPrefixMs(song: ComposedSong): number[] {
    const prefix = [0]
    let exact = 0
    for (const column of song.columns) {
        exact += (60000 / BPM) * (TEMPO_CHANGERS[column.tempoChanger]?.changer ?? 1)
        prefix.push(exact)
    }
    return prefix
}

/** The cut band while no cut pends: ONE array, as Composer.svelte hands over (see Props.cutColumns). */
const NO_CUT_COLUMNS: number[] = []

/** What one update() repainted. See this file's header for what observes each of these. */
interface Repainted {
    /**
     * How many times the Application was asked to render, which is the did-this-update-do-anything-
     * at-all channel. It was a PAIR while the timeline had a canvas of its own, and every row of
     * every table asserted the same number twice - so nothing is lost by collapsing it, except the
     * incidental proof that the gated timeline render had fired (recorded in the header's list of
     * what is not pinned).
     */
    renders: number
    /** how many columns' content was repainted */
    columnPaints: number
    /**
     * WHICH columns' content was repainted, ascending. The count above cannot see a repaint set
     * that is the right SIZE and the wrong SET, which is exactly the mistake a per-column skip
     * makes: an off-by-one on the touched range, a tail range dropped, the wrong side of a window
     * shift. Both readings come off the same channel (a paint writes that view's background
     * texture once) walked over every view of the pool, and push() asserts that each view it
     * counts was painted once and draws.
     */
    paintedColumns: number[]
    /** timeline content container rebuilds */
    timelineRebuilds: number
    /** pooled views constructed (the pool grew) and destroyed (the pool was thrown away) */
    viewsCreated: number
    viewsDestroyed: number
}

/**
 * The pixi fakes, structurally. Everything the harness reads off the scene goes through this, so
 * the readers below need no casts and a shape change in the fakes fails at the reader.
 */
interface SceneNode {
    kind: string
    children: SceneNode[]
    visible: boolean
    x: number
    y: number
    alpha: number
    clears: number
    ops?: unknown[]
    texture?: {textureId: number}
    /** a Sprite's count of `texture` writes (FakeSprite) */
    textureWrites?: number
    /** the band mesh's quads and tint (FakeMesh) */
    geometry?: {positions: Float32Array, uvs: Float32Array}
    /** a tail sprite's size and tint, written by the renderer onto the fake as plain properties */
    width?: number
    height?: number
    tint?: number
    /** what pixi would stencil this node against, set by production code and never by the fakes */
    mask?: unknown
    emit: (event: string, payload: {globalX: number}) => void
}

/**
 * The geometry the drawing rules below are stated in.
 *
 * `canvasWidth` is the one value here that the renderer says about itself: it comes from the
 * onGeometryChange callback, the channel the Svelte template takes it from, because it is derived
 * from a DOM measurement this file does not re-do. Everything else is DERIVED from it, by the rule
 * the renderer states - `nearestEven(width / columnsPerCanvas)` for a column, `height /
 * NOTES_PER_COLUMN` for a display row - and then CROSS-CHECKED, in geometry() below, against the
 * two places the renderer put its own numbers: the sizes it resized each canvas to, and the sizes
 * it handed the ComposerCache the views draw from. A value read back off the cache and fed straight
 * into the reference would be endorsed rather than checked - a doubled column width, for instance,
 * shows 10 columns of a 20-column setting with the playhead pinned to the right edge, and every
 * comparison stated in terms of that same doubled width still agrees.
 *
 * The limit: this file does not re-derive computeCanvasSize, so a canvas width that is wrong in the
 * same way in the report, in the resize and in the cache is outside what these tests see. What is
 * inside is any DISAGREEMENT between those three, and anything derived from the reported width by a
 * rule stated here.
 *
 * `stripWidth` is the one field with no second reading at all: the renderer does NOT report the
 * strip's insets through onGeometryChange - App.css positions the buttons and the renderer derives
 * the strip's bounds from the same two constants - so this is derived from the reported canvas width
 * and those constants, and nothing here can catch both sides moving together. What can is
 * test/composerCanvasCss.test.ts, which checks those constants against the stylesheet's own
 * `2.2rem`/`0.2rem`.
 */
interface Geometry {
    /** the canvas' width - the notes region spans all of it */
    canvasWidth: number
    /** the DRAWN STRIP's width: the canvas less the two ends the three DOM buttons stand on */
    stripWidth: number
    /** the canvas' whole height: `height + timelinePadding * 2 + timelineHeight` */
    canvasHeight: number
    /** the height of the NOTES REGION, which is the top part of the canvas */
    height: number
    columnWidth: number
    /** one display row, i.e. height / NOTES_PER_COLUMN */
    rowHeight: number
    /** the band of app background above and below the strip - one row of it sits under the notes */
    timelinePadding: number
    timelineHeight: number
}

/** A sprite that draws: the cache slot its texture came from, and where and how it draws it. */
interface PaintedSpriteData {
    /** cache slot, e.g. 'standard[0]' or 'notes[33]' (a cell picture, by notePictureKey) */
    texture: string
    x: number
    y: number
    alpha: number
}

/**
 * A sprite slot of a column view. A hidden or parked sprite draws nothing and reads as null - which
 * is what lets a pooled view keep a parked overlay, or more note sprites than its current column
 * needs, without that being part of the scene.
 */
type PaintedSprite = PaintedSpriteData | null

/** A Graphics: where it sits, how it presents, and every op issued since its last clear(). */
interface PaintedGraphics {
    x: number
    y: number
    alpha: number
    visible: boolean
    ops: unknown[]
}

/**
 * One drawn column, in the terms the drawing rules are stated in rather than in pixi terms: the
 * view's own placement and presentation, then each of the children it owns.
 */
interface PaintedColumn {
    index: number
    /** the view container's placement - the rule is `columnWidth * index`, at y 0 */
    x: number
    y: number
    /**
     * The container's own presentation. A pooled view is parked and handed to another column
     * rather than rebuilt, so these are where a park that hid or faded a view - without a paint
     * that undoes it - shows up.
     */
    alpha: number
    visible: boolean
    background: PaintedSprite
    overlay: PaintedSprite
    breakpoint: PaintedSprite
    /** one entry per SHOWN note sprite, in paint order */
    notes: PaintedSpriteData[]
    /** one entry per SHOWN row band (the Pro View's inert rows), in paint order - see PaintedBand */
    bands: PaintedBand[]
    tails: PaintedGraphics
}

/**
 * A Pro View row band: one quad of its view's band mesh, which is everything pixi draws it from -
 * where it is, how big, in what colour, and the tile coordinates of its top-left corner (`u`, `v`,
 * the hatch tile's own size being 1). Stored as 32-bit floats, as the mesh stores them.
 */
interface PaintedBand {
    texture: string
    x: number
    y: number
    width: number
    height: number
    tint: number
    u: number
    v: number
}

/**
 * A child of the timeline: a Graphics (its background, the tools-selection band, the viewport
 * outline) or a breakpoint marker Sprite. One shape for both kinds, since the timeline holds them
 * in one list and rebuilds it from scratch - there is no pool here, and so no hidden child to skip.
 */
interface PaintedTimelineChild {
    kind: string
    texture: string | null
    x: number
    y: number
    alpha: number
    visible: boolean
    /** empty for a Sprite */
    ops: unknown[]
}

/**
 * A container carrying no drawing of its own: one of the roots the drawn scene hangs off. Each
 * Application's stage is one, and so is the timeline's content container. Describing them is what
 * catches the whole scene being displaced, faded or hidden AT THE ROOT - a failure none of the
 * children below can show, because every one of them still reads correct relative to a parent that
 * is no longer where it was.
 */
interface PaintedRoot {
    x: number
    y: number
    alpha: number
    visible: boolean
}

/**
 * Everything on screen, as values - see this file's header for what this description carries and
 * what it leaves out, which is what decides what BOTH tables below can see.
 */
interface PaintedScene {
    notes: {
        /** the notes Application's stage, which the column container below hangs off */
        stage: PaintedRoot
        /** the column container's scroll offset - which column the canvas shows, and where */
        x: number
        y: number
        alpha: number
        visible: boolean
        /** what the notes Application clears to behind the scene */
        clearColor: number
        /**
         * The notes canvas element's whole inline style declaration - DOM rather than anything in
         * the pixi scene. Taken whole rather than one property at a time, so a declaration this
         * class did not use to write is a difference here as much as a changed opacity is.
         */
        canvasStyle: string
        /**
         * Which element the canvas is actually a child of, or DETACHED. The scene graph says what
         * would be drawn; this says whether it reaches the page at all. There is ONE canvas since
         * the timeline moved onto it, so this covers the timeline too - the strip's own place on
         * that canvas is `timeline.strip` below.
         */
        canvasParent: string
        /** ascending column order; empty while the stage is hidden, which draws nothing */
        columns: PaintedColumn[]
        /**
         * The playhead: the fixed vertical line the columns scroll under, and the thing that makes
         * the scroll offset legible - a container x is only meaningful against where the line it is
         * positioning columns relative to actually is. A sibling of the column container on the
         * stage, so it is described beside the columns rather than among them.
         */
        playhead: PaintedTimelineChild
    }
    timeline: {
        /** the shared stage, the same object notes.stage describes - the strip hangs off it */
        stage: PaintedRoot
        /**
         * THE STRIP'S PLACE ON THE CANVAS: the root carrying the whole mini-timeline's offset, so
         * everything below it stays in strip-local coordinates. It is what says the timeline is on
         * the canvas at ALL, and where - the reading that replaced the timeline canvas' own
         * `canvasParent` when the two canvases were merged.
         */
        strip: PaintedRoot
        /** the container the content below hangs off */
        container: PaintedRoot
        /** in draw order: the background, the tools-selection band if any, then the markers */
        content: PaintedTimelineChild[]
        /** the window outline, a persistent Graphics drawn over the content */
        viewport: PaintedTimelineChild
    }
}

interface Harness {
    context: Context
    /** Push the current song + props at the renderer and report what it repainted. */
    push(): Repainted
    /** The column indices isColumnVisible says are drawn right now, ascending. */
    drawnColumns(): number[]
    /** How many columns isColumnVisible says are drawn right now. */
    windowSize(): number
    /** The column indices the pool currently has on screen, derived from the containers' x. */
    attachedColumns(): number[]
    /** How many views the column pool holds, drawn and parked: its whole ring (OrdinalSlots). */
    poolSize(): number
    /** The notes group itself, the render group the column pool lives in. */
    notesGroup(): SceneNode
    /** The renderer, for the rows that have to reach the pool's own room (columnSlots). */
    renderer: ComposerRenderer
    /** Everything on screen, as values. */
    paintedScene(): PaintedScene
    /** The kind of every child of every drawn column view, in the order pixi draws them. */
    columnChildKinds(): string[][]
    /**
     * WHERE THE CANVAS IS SCROLLED TO, in fractional columns: the container offset read back off
     * the scene and inverted through the same rule expectedNotesOffset states. Reading it this way
     * rather than off the renderer is what makes it a claim about what is drawn - the renderer's
     * own scrollPosition is private, and a schedule that advanced without moving the container
     * would be invisible to a reading that trusted it.
     */
    scrollPosition(): number
    /** How many times the Application has been asked to render, ever. */
    renders(): number
    /** Texture of the completed static sprite nested under the timeline background. */
    timelineMinimapTexture(): object | null
    /**
     * The column container's x as each render saw it - see FakeApplication.renderedX. Read through
     * the harness rather than by indexing pixi.applications, so a test cannot silently pick up a
     * leaked Application instead of this one's.
     */
    renderedX(): number[]
    /**
     * The renderer's frame loop (see `frameLoops`): whether it is running - the Motion type's frame
     * rule - how many of its frames have called it back, and how many single frames changes asked
     * for between motions. This is the whole of what "no per-frame work" is stated in.
     */
    frameLoop(): {started: boolean, frames: number, singleFrames: number}
    /** The Application's own pixi ticker, which the renderer must leave inert (see FakeTicker). */
    pixiTicker(): {started: boolean, listeners: number, framesRequested: number}
    /**
     * HOW STALE THE SCROLL POSITION IS: milliseconds since the frame time the running loop's last
     * frame was handed (a single frame steps no motion, so it moves no position).
     * The position can only be where that frame put it, so this is exactly the interval an
     * expectation stated at the current instant has to allow, whatever the spacing of the frames.
     */
    msSinceLastFrame(): number
    /**
     * renderer.update() with the current state and NOTHING ELSE: the frame it asks for is left to
     * the clock, where push() delivers it at once. What the rows about coalescing drive.
     */
    updateWithoutAFrame(): void
    /** Whether the renderer asked for the column container to be its own render group. */
    columnsAreARenderGroup(): boolean
    /**
     * A RIGHT PRESS on the notes stage (CONTEXT.md: Carried Note), and the moves and release that
     * follow it - which go to WINDOW listeners in client coordinates, jsdom placing the canvas at
     * the client origin so that a client x is a canvas x.
     */
    rightPressOverNotes(globalX: number, globalY: number): void
    moveRightPointer(clientX: number, clientY: number): void
    releaseRightPointer(): void
    /** The geometry this renderer computed. */
    geometry(): Geometry
    /** The ComposerCache the views currently hold textures from. */
    currentCache(): ComposerCache
    /**
     * WHETHER A POINT ON THE NOTES CANVAS IS ROUTED to the stage's three handlers at all, by asking
     * the hitarea the renderer installed. Everything else here reaches those handlers by emitting
     * straight at the container, which is the shape of a pointer that has ALREADY been routed - so
     * this is the only reading that can see the margins where the song has run out being dead.
     *
     * Canvas coordinates in, the same as every other pointer helper takes; the container's own
     * offset is subtracted here because that is what pixi does to produce the local point it hands
     * to `contains`.
     */
    pointerReachesNotesStage(canvasX: number, canvasY?: number): boolean
    /**
     * The twin of the above for the mini-timeline strip, which shares the canvas and is hit-tested
     * FIRST. Canvas coordinates in; both the strip's own offset onto the canvas and the content
     * container's are subtracted here, because that is what pixi's hitPruneFn does (it inverts the
     * container's world transform before calling `contains`). Defaults to the middle of the strip.
     */
    pointerReachesTimelineStrip(canvasX: number, canvasY?: number): boolean
    /**
     * Press a pointer onto the notes stage at a canvas x.
     *
     * `pointerId` defaults to PRIMARY_POINTER, so every row that is about ONE gesture reads as it
     * always did; passing SECOND_POINTER is how the concurrent-pointer rows put a second finger (or
     * a second mouse button - pixi dispatches a pointerdown for each) on the canvas.
     */
    pressPointerOverNotes(globalX: number, pointerId?: number): void
    /** Move a pressed pointer across the notes stage to a canvas x. */
    movePointerOverNotes(globalX: number, pointerId?: number): void
    /** Release a pointer over the notes stage at a canvas x, the way a click on a column arrives. */
    releasePointerOverNotes(globalX: number, pointerId?: number): void
    /**
     * A cancelable wheel event on the notes canvas ELEMENT, which is where that listener is
     * registered. Returns whether the renderer prevented the browser's parallel page scroll.
     */
    wheelOverNotes(deltaY: number, deltaMode?: number): boolean
    /**
     * The mini-timeline's own drag, which is a SECOND pointer surface with its own three handlers
     * and its own rule (absolute rather than anchored - see ComposerRenderer.handleTimelineSlide).
     * Everything else in this file reaches the timeline as scene description only.
     */
    pressPointerOverTimeline(globalX: number, pointerId?: number): void
    movePointerOverTimeline(globalX: number, pointerId?: number): void
    releasePointerOverTimeline(globalX: number, pointerId?: number): void
    /**
     * A window-level pointerup, which is how a release outside the canvas reaches the renderer.
     *
     * With NO id it dispatches a plain Event, which names no pointer - the shape a `blur` has, and
     * the one that must cancel whatever is running. With an id it names that pointer, which is how
     * the concurrent rows state that a second finger's release does not end the first one's drag.
     */
    releasePointerOutsideTheCanvas(pointerId?: number): void
    /**
     * A native pointercancel: the OS taking the gesture away (an edge swipe, palm rejection). pixi
     * delivers no event of its own for it, so this is the window listener's alone to handle.
     */
    cancelPointer(): void
    /** Every selectColumn the renderer has asked for, in call order. */
    selectColumnCalls: {index: number, ignoreAudio?: boolean}[]
    /** Gesture releases which must re-anchor playback even when they restate the same floor. */
    forceAnchorCalls: number[]
    resize(body?: {width: number, height: number}): Promise<void>
    /**
     * The geometry as it stood the instant init() resolved - BEFORE the 50ms cache debounce, which
     * is the other thing that reports it. It is the only reading that can tell the two apart.
     */
    geometryAtInit(): {width: number, height: number, timelinePadding: number, timelineHeight: number}
    /**
     * Where the strip sat the instant init() resolved, for the same reason as the above: init()
     * positions it, and recalculateCacheAndSizes positions it again 50ms later, so this is the only
     * reading that can tell the two apart.
     */
    stripYAtInit(): number
    destroy(): void
}

/** Every texture the cache holds, by the slot it sits in. */
function textureSlots(cache: ComposerCache): Map<unknown, string> {
    const slots = new Map<unknown, string>()
    const lists: [string, unknown[]][] = [
        ['columns', cache.cache.columns],
        ['standard', cache.cache.standard],
        ['columnsLarger', cache.cache.columnsLarger],
        ['standardLarger', cache.cache.standardLarger],
        ['breakpoints', cache.cache.breakpoints],
        ['cut', cache.cache.cut],
    ]
    for (const [name, list] of lists) list.forEach((texture, i) => slots.set(texture, `${name}[${i}]`))
    //the cell pictures the cache has baked so far, by key (notePictureKey): every one a sprite can
    //hold, since the paint bakes a picture into the cache before it hands it to a sprite
    for (const [key, texture] of cache.notePictures) slots.set(texture, `notes[${key}]`)
    if (cache.cache.hatch) slots.set(cache.cache.hatch, 'hatch')
    return slots
}

/**
 * What a texture that belongs to no slot of the CURRENT cache reads as. A view holding one is
 * pointing at a texture the renderer has stopped maintaining (and, 500ms after a regeneration,
 * at a destroyed one).
 */
const NOT_IN_THE_CURRENT_CACHE = 'not-in-the-current-cache'

function nameTexture(slots: Map<unknown, string>, texture: {textureId: number} | undefined): string | null {
    if (!texture) return null
    return slots.get(texture) ?? NOT_IN_THE_CURRENT_CACHE
}

/**
 * WHETHER A NODE OF THE COLUMN POOL DRAWS: shown and not PARKED. The pool takes a view off the
 * canvas, and a view takes a child it does not need, by moving it to PARKED_X rather than by hiding
 * it (src/lib/components/pixiSpriteSlots.ts: a hidden node rebuilds the render group's instructions,
 * a moved one does not), so a parked node draws nothing exactly as a hidden one does and reads the
 * same here. Nothing weaker: a node at any other x, hidden or not, is read as it is.
 */
function draws(node: SceneNode): boolean {
    return node.visible && node.x !== PARKED_X
}

/**
 * Every view of the column pool, drawn or parked, in the order pixi draws them. The notes group
 * holds the pool's two half-containers (OrdinalSlots), each holding its views in slot order, so the
 * flattened walk is the draw order - which is what the scene's ascending column order is read off.
 */
function poolViews(notesColumns: SceneNode): SceneNode[] {
    const views: SceneNode[] = []
    for (const half of notesColumns.children) for (const view of half.children) views.push(view)
    return views
}

/** The pool's views that draw, in draw order: the columns of the scene. */
function drawnViews(notesColumns: SceneNode): SceneNode[] {
    return poolViews(notesColumns).filter(draws)
}

/** A sprite of a column view. Hidden or parked reads as null - see PaintedSprite and draws(). */
function describeSprite(child: SceneNode, slots: Map<unknown, string>): PaintedSprite {
    if (!draws(child)) return null
    return {
        texture: nameTexture(slots, child.texture) ?? 'none',
        x: child.x,
        y: child.y,
        alpha: child.alpha,
    }
}

function describeRoot(container: SceneNode): PaintedRoot {
    return {x: container.x, y: container.y, alpha: container.alpha, visible: container.visible}
}

function describeGraphics(child: SceneNode): PaintedGraphics {
    return {x: child.x, y: child.y, alpha: child.alpha, visible: child.visible, ops: [...(child.ops ?? [])]}
}

function describeTimelineChild(child: SceneNode, slots: Map<unknown, string>): PaintedTimelineChild {
    return {
        kind: child.kind,
        texture: nameTexture(slots, child.texture),
        x: child.x,
        y: child.y,
        alpha: child.alpha,
        visible: child.visible,
        ops: [...(child.ops ?? [])],
    }
}

function describeColumn(
    column: SceneNode,
    slots: Map<unknown, string>,
    columnWidth: number
): PaintedColumn {
    //the fixed slots ColumnView gives every view, in the order it adds them - background, selection
    //overlay, breakpoint marker - then the row bands it holds (none in the Compressed View), the
    //tail Graphics, and the note sprites it grows on demand. The kind assertion is what makes a
    //reordering fail HERE rather than silently shifting every field of the record by one.
    const [background, overlay, marker, ...rest] = column.children
    const bandMesh = rest[0]?.kind === 'meshes' ? rest[0] : null
    const [tails, ...sprites] = bandMesh ? rest.slice(1) : rest
    //the held notes' tails are sprites of pixi's white texture, between the tail Graphics and the
    //note sprites, which never take that texture
    const tailCount = sprites.findIndex(sprite => sprite.texture !== pixi.Texture.WHITE)
    const tailSprites = tailCount === -1 ? sprites : sprites.slice(0, tailCount)
    const notes = tailCount === -1 ? [] : sprites.slice(tailCount)
    expect([background.kind, overlay.kind, marker.kind, tails.kind]).toEqual([
        'sprites',
        'sprites',
        'sprites',
        'graphics',
    ])
    expect(notes.every(note => note.kind === 'sprites')).toBe(true)
    const shownNotes: PaintedSpriteData[] = []
    for (const note of notes) {
        const described = describeSprite(note, slots)
        if (described) shownNotes.push(described)
    }
    const shownBands = bandMesh ? describeBands(bandMesh, slots) : []
    return {
        index: Math.round(column.x / columnWidth),
        x: column.x,
        y: column.y,
        alpha: column.alpha,
        visible: column.visible,
        background: describeSprite(background, slots),
        overlay: describeSprite(overlay, slots),
        breakpoint: describeSprite(marker, slots),
        notes: shownNotes,
        bands: shownBands,
        tails: describeTails(tails, tailSprites),
    }
}

/**
 * The tails a column view draws, as the ops of the tail Graphics they used to be drawn into - a
 * rect and its fill for each SHOWN tail sprite, in its order - after whatever the Graphics itself
 * holds (the row bands, on pixi's Canvas renderer only). So a tail is stated as the rect it is,
 * whatever object draws it.
 */
function describeTails(graphics: SceneNode, tails: SceneNode[]): PaintedGraphics {
    const described = describeGraphics(graphics)
    for (const tail of tails) {
        if (!draws(tail)) continue
        described.ops.push(
            ['rect', tail.x, tail.y, tail.width ?? Number.NaN, tail.height ?? Number.NaN],
            ['fill', {color: tail.tint ?? Number.NaN, alpha: tail.alpha}]
        )
    }
    return described
}

/** The quads a band mesh shows, in paint order; a quad collapsed to a point shows nothing. */
function describeBands(mesh: SceneNode, slots: Map<unknown, string>): PaintedBand[] {
    const bands: PaintedBand[] = []
    const positions = mesh.geometry?.positions ?? new Float32Array(0)
    const uvs = mesh.geometry?.uvs ?? new Float32Array(0)
    for (let at = 0; at < positions.length; at += 8) {
        if (positions.subarray(at, at + 8).every(value => value === 0)) continue
        bands.push({
            texture: nameTexture(slots, mesh.texture) ?? 'none',
            x: positions[at],
            y: positions[at + 1],
            width: positions[at + 2] - positions[at],
            height: positions[at + 5] - positions[at + 1],
            tint: mesh.tint ?? Number.NaN,
            u: uvs[at],
            v: uvs[at + 1],
        })
    }
    return bands
}

/**
 * Mount a renderer over the pixi fakes. Pass a context to mount a SECOND renderer at the state
 * another one is already in - that is the equivalence part's independent reference, and it shares
 * nothing with the first but the song and props objects it reads its state out of.
 */
async function mount(context: Context = makeContext()): Promise<Harness> {
    const canvasEl = document.createElement('div')
    document.body.append(canvasEl)
    const state = (): ComposerRendererState => ({
        columns: context.song.columns,
        structureVersion: context.song.structureVersion,
        isPlaying: context.props.isPlaying,
        playbackColumnStartMs: context.props.playbackColumnStartMs,
        playbackAnchorGeneration: context.props.playbackAnchorGeneration,
        isRecordingAudio: context.props.isRecordingAudio,
        instruments: context.song.instruments,
        songPitch: context.song.pitch,
        selected: context.song.selected,
        currentLayer: context.props.currentLayer,
        beatMarks: context.props.beatMarks,
        columnsPerCanvas: COLUMNS_PER_CANVAS,
        breakpoints: context.song.breakpoints,
        selectedColumns: context.props.selectedColumns,
        cutColumns: context.props.cutColumns,
        smoothScroll: context.props.smoothScroll,
        bpm: context.props.bpm,
    })
    const appsBefore = pixi.applications.length
    //the canvas geometry, taken from the callback the Svelte template takes it from - see Geometry.
    //The template needs all four: the width sizes the wrapper, and the other three are where it
    //absolutely positions the three timeline buttons over the strip the canvas draws.
    let reportedWidth = 0
    let reportedHeight = 0
    let reportedPadding = 0
    let reportedTimelineHeight = 0
    const selectColumnCalls: {index: number, ignoreAudio?: boolean}[] = []
    const forceAnchorCalls: number[] = []
    const loopsBefore = frameLoops.length
    const renderer = new ComposerRenderer(canvasEl, state(), {
        selectColumn: (index, ignoreAudio, forceAnchor) => {
            selectColumnCalls.push({index, ignoreAudio})
            if (forceAnchor) forceAnchorCalls.push(index)
        },
        toggleBreakpoint: () => {},
        onGeometryChange: reported => {
            reportedWidth = reported.width
            reportedHeight = reported.height
            reportedPadding = reported.timelinePadding
            reportedTimelineHeight = reported.timelineHeight
        },
        //a right press's writes go to Composer.svelte; nothing here reads them, and the only rows
        //that press the right button are about the edge creep it starts
        rightPress: {sound: () => {}, toggle: () => {}, drop: () => {}, endDrag: () => {}},
    })
    //ONE loop per renderer, made with it and kept for its life
    expect(frameLoops.length - loopsBefore).toBe(1)
    const frameLoop = frameLoops[loopsBefore]
    await renderer.init()
    //TAKEN BEFORE THE DEBOUNCE BELOW, which is the whole point of it: recalculateCacheAndSizes
    //reports the same four numbers 50ms later, so a reading taken after the wait cannot tell
    //init()'s own notifyGeometry() from that one. The Svelte template renders the timeline controls
    //only once this report has arrived, so what this pins is that they arrive with the canvas
    //rather than 50ms after it.
    const reportedAtInit = {
        width: reportedWidth,
        height: reportedHeight,
        timelinePadding: reportedPadding,
        timelineHeight: reportedTimelineHeight,
    }
    //...and WHAT THE CANVAS LOOKS LIKE at that same instant, for the same reason. Three separate
    //things now decide this 50ms window and no reading taken after it can see any of them: init()
    //reports the geometry the three DOM buttons are placed from, drawTimelineStage paints the
    //strip's background bar whether or not a cache exists, and init() positions the strip. Drop the
    //last of those and the bar and the viewport outline paint across the TOP of the canvas until
    //the debounce fires - on every mount and every {#key columnsPerCanvas} remount - while the
    //buttons sit correctly 489px lower. See 'the strip is under the notes region before the cache
    //debounce'.
    const [appAtInit] = pixi.applications.slice(appsBefore)
    const stripYAtInit = appAtInit.stage.children[4].y
    //REQUIRED: init()'s theme callback schedules the ComposerCache behind a 50ms debounce. Without
    //waiting it out there is no cache, drawNotesStage early-returns, and every counter here reads
    //0 - which looks exactly like a perfectly optimised renderer.
    //50ms cache debounce plus six 16ms minimap callbacks: five bounded 64-column slices for the
    //three 100-column passes, then one separate texture-install callback.
    await vi.advanceTimersByTimeAsync(180)

    //ONE Application, whose stage carries the whole composer in THIS order, every index of which is
    //load-bearing:
    //  [0] the column container, because FakeApplication.render pushes children[0].x into renderedX
    //      - the only channel for "the frame rendered the offset it computed" - and because it has
    //      to be UNDER the playhead;
    //  [1] the ADD-PAGE BUTTON past the last column, a container of one Graphics (the page card)
    //      right over the columns it continues. `eventMode: 'none'` - a tap on it is the notes
    //      container's, decided by the renderer's own hit test - so its index decides only that it
    //      draws over the columns and under the playhead;
    //  [2] the add-page button's PLUS, a container of one Graphics, on its own layer so that in the
    //      Pro View it draws over the zone's dim; here, with no zone, it lands right over the card;
    //  [3] the playhead, a persistent Graphics added AFTER the columns so it draws over them; a line
    //      under the columns is invisible;
    //  [4] the timeline strip, LAST, because pixi's EventBoundary walks children in REVERSE and
    //      returns on the first hit - so being last is what makes the strip decide a pointer before
    //      the notes container sees it. Draw order is free (the two regions never overlap in y), so
    //      hit order is the whole of why it is here.
    //THE PRO VIEW ADDS A SECOND CONTAINER TO THAT RULE and no third region to this one: the Column
    //Ruler's band is a later child than the columns and an earlier one than the strip, which is what
    //lets a press on it win over a press on a note while leaving the mini-timeline deciding first
    //(mountPro states the nine, PART ELEVEN presses them). Nothing of it exists in THIS view - the
    //stage is these five - which is the whole of the Compressed View's no-op claim.
    const [app] = pixi.applications.slice(appsBefore)
    expect(app.stage.children).toHaveLength(5)
    const notesColumns = app.stage.children[0]
    const addPage: SceneNode = app.stage.children[1]
    expect(addPage.kind).toBe('containers')
    expect(addPage.children.map(child => child.kind)).toEqual(['graphics'])
    const addPagePlus: SceneNode = app.stage.children[2]
    expect(addPagePlus.kind).toBe('containers')
    expect(addPagePlus.children.map(child => child.kind)).toEqual(['graphics'])
    const playhead: SceneNode = app.stage.children[3]
    expect(playhead.kind).toBe('graphics')
    const strip = app.stage.children[4]
    expect(strip.kind).toBe('containers')
    expect(strip.children).toHaveLength(3)
    const timelineContent = strip.children[0]
    //the viewport outline is the strip's SECOND child, a persistent Graphics; it is one of the
    //Graphics outside the pool that get cleared (with the playhead and the add-page button's two),
    //and columnPaints subtracts each of them by identity
    const viewport: SceneNode = strip.children[1]
    expect(viewport.kind).toBe('graphics')
    //...and [2] is the outline's CLIP - a Graphics that never renders, because pixi takes a mask out
    //of the build while it is one. A sibling and not a child of the outline, which is moved every
    //frame; see initViewportClip. What this file can see of it is the shape it is cut to and that
    //the outline points at it - not that pixi then stencils anything, which needs a GPU.
    const viewportClip: SceneNode = strip.children[2]
    expect(viewportClip.kind).toBe('graphics')
    expect(viewport.mask).toBe(viewportClip)
    //jsdom measures nothing, so the canvas width comes from a mocked body rect through the
    //renderer's own computeCanvasSize. A zero here would make every timeline expectation below
    //compare zero against zero.
    expect(reportedWidth).toBeGreaterThan(0)

    const currentCache = (): ComposerCache => {
        for (let i = caches.length - 1; i >= 0; i--) {
            if (caches[i].app === app) return caches[i].cache
        }
        throw new Error('this renderer has built no ComposerCache')
    }

    /** The size the renderer last gave this Application's canvas. */
    const lastResize = (app: {resizes: [number, number][]}): [number, number] => {
        const resize = app.resizes[app.resizes.length - 1]
        if (!resize) throw new Error('this Application was never resized')
        return resize
    }

    const geometry = (): Geometry => {
        const [canvasWidth, canvasHeight] = lastResize(app)
        //THE CANVAS THE RENDERER SIZED, against the width it REPORTED. Every timeline rule below
        //is stated in terms of the reported width; a scene drawn full-width onto a narrower canvas
        //is a disagreement here rather than a scene that happens to look right in the description.
        expect(canvasWidth).toBe(reportedWidth)
        //THE SPLIT, reported rather than read back off the one resize. With two canvases the notes
        //height and the timeline height were two independent readings and their disagreement was
        //the check; with one canvas there is a single resize, so the renderer REPORTS where the
        //split falls and this is what puts the reading back to three-numbers-must-agree - the
        //report, the resize, and the cache below.
        const height = reportedHeight
        const timelineHeight = reportedTimelineHeight
        expect(height + reportedPadding * 2 + timelineHeight).toBe(canvasHeight)
        //...and the column geometry, DERIVED from that width by the rule computeCanvasSize states,
        //rather than read back off the cache the renderer built - see Geometry
        const columnWidth = nearestEven(reportedWidth / COLUMNS_PER_CANVAS)
        //the module-level pair the window definition is evaluated against with no renderer in hand
        //(see WINDOW_GEOMETRY), pinned here against the renderer that is actually mounted
        expect([reportedWidth, columnWidth]).toEqual([CANVAS_WIDTH, COLUMN_WIDTH])
        const rowHeight = height / NOTES_PER_COLUMN
        //the cache is what the views actually draw from, so the derivation and the cache agreeing
        //is a claim in its own right: a divergence fails here instead of quietly substituting the
        //renderer's own number for the rule
        const cache = currentCache()
        expect({
            width: cache.width,
            height: cache.height,
            noteHeight: cache.noteHeight,
            timelineHeight: cache.timelineHeight,
        }).toEqual({width: columnWidth, height, noteHeight: rowHeight, timelineHeight})
        return {
            canvasWidth: reportedWidth,
            //DERIVED ONLY - see Geometry. The renderer reports no inset, so this is the reported
            //canvas width less the two constants it draws the strip inside of.
            stripWidth: reportedWidth - TIMELINE_INSET_LEFT - TIMELINE_INSET_RIGHT,
            canvasHeight,
            height,
            columnWidth,
            rowHeight,
            timelinePadding: reportedPadding,
            timelineHeight,
        }
    }

    const measure = () => ({
        renders: app.renders,
        timelineClears: timelineContent.clears,
        containersCreated: counters.constructed.containers,
        containersDestroyed: counters.destroyed.containers,
    })

    const columnIndex = (column: SceneNode) => Math.round(column.x / geometry().columnWidth)

    /**
     * A view's background sprite - the first of the fixed slots ColumnView gives every view,
     * asserted as such - and how many times its texture has been written: once per paint of the
     * view (ColumnView.paint writes it unconditionally, and nothing else does).
     */
    const paintsOf = (column: SceneNode): {background: SceneNode, paints: number} => {
        const background = column.children[0]
        expect(background.kind).toBe('sprites')
        const paints = background.textureWrites
        if (paints === undefined) throw new Error('a column background without a texture count')
        return {background, paints}
    }

    /**
     * How many times each view's background texture had been written - i.e. how many times that
     * VIEW had been painted - as of the start of the last push.
     *
     * Keyed by the Graphics OBJECT and not by column index, because a view outlives its index: it
     * is parked when its column leaves the window and handed to the column that takes its place in
     * the pool's ring later. The baseline is taken over every view of the pool, parked ones
     * included, so a view that comes back reads as "painted" exactly when the update that brought
     * it back painted it.
     */
    const paintsPerView = new WeakMap<SceneNode, number>()

    const drawnColumns = (): number[] => {
        const drawn: number[] = []
        for (let i = 0; i < context.song.columns.length; i++) {
            if (isColumnVisible(i, context.song.selected, WINDOW_GEOMETRY)) drawn.push(i)
        }
        return drawn
    }

    return {
        context,
        push() {
            const before = measure()
            //the baseline, taken over EVERY VIEW OF THE POOL NOW, drawn or parked: it covers
            //repaints that happened outside a push() as well (a resize, a theme change - both
            //debounced timers this file drives forward), which would otherwise read as paints of the
            //update below
            for (const column of poolViews(notesColumns)) {
                const {background, paints} = paintsOf(column)
                paintsPerView.set(background, paints)
            }
            renderer.update(state())
            deliverAskedFrame(frameLoop)
            const after = measure()
            const {columnWidth} = geometry()
            const paintedColumns: number[] = []
            //HOW MANY paints, summed over every view of the pool, and WHICH columns they were. An
            //update destroys no view (only the cache's rebuild does, which is not an update), so
            //every paint it made is on a view the walk reaches - parked ones included.
            let columnPaints = 0
            for (const column of poolViews(notesColumns)) {
                const {background, paints} = paintsOf(column)
                //a view with no entry was not in the pool at the start of a push - it was
                //constructed during this update, and its first paint is the one being measured
                const painted = paints - (paintsPerView.get(background) ?? 0)
                if (painted === 0) continue
                //each view painted ONCE: a column painted twice in one update is a mistake the
                //count alone would hide behind the right number of columns
                expect(painted).toBe(1)
                //and every view this update painted draws: a paint that the same update then
                //parked is a paint of a column outside the window
                expect(draws(column)).toBe(true)
                paintedColumns.push(Math.round(column.x / columnWidth))
                columnPaints += painted
            }
            paintedColumns.sort((a, b) => a - b)
            return {
                renders: after.renders - before.renders,
                columnPaints,
                paintedColumns,
                timelineRebuilds: after.timelineClears - before.timelineClears,
                viewsCreated: after.containersCreated - before.containersCreated,
                viewsDestroyed: after.containersDestroyed - before.containersDestroyed,
            }
        },
        drawnColumns,
        updateWithoutAFrame() {
            renderer.update(state())
        },
        windowSize() {
            return drawnColumns().length
        },
        attachedColumns() {
            return drawnViews(notesColumns).map(columnIndex)
        },
        poolSize: () => poolViews(notesColumns).length,
        notesGroup: () => notesColumns,
        renderer,
        paintedScene() {
            const slots = textureSlots(currentCache())
            const columnWidth = geometry().columnWidth
            return {
                notes: {
                    stage: describeRoot(app.stage),
                    x: notesColumns.x,
                    y: notesColumns.y,
                    alpha: notesColumns.alpha,
                    visible: notesColumns.visible,
                    clearColor: app.renderer.background.color,
                    //READ OUT OF THE DOM, not off the Application. Taking it from app.canvas
                    //describes a canvas that may not be on the page at all: deleting the
                    //appendChild in init() renders the whole composer to a detached element - a
                    //blank screen - and every other assertion in this file still passes, because
                    //they all describe the scene graph rather than where it is mounted.
                    canvasParent: app.canvas.parentElement === canvasEl ? 'canvas' : 'DETACHED',
                    canvasStyle: app.canvas.style.cssText,
                    //a hidden stage draws nothing, so the views it still holds are not part of the
                    //scene. They are also what the pool deliberately keeps around while the audio
                    //recorder has the canvas hidden - see ComposerRenderer.drawNotesStage.
                    columns: !notesColumns.visible
                        ? []
                        : drawnViews(notesColumns).map(column => describeColumn(column, slots, columnWidth)),
                    //the line the columns scroll under. It is NOT gated on notesColumns.visible
                    //above: it hangs off the stage rather than off the column container, so hiding
                    //the columns for an audio recording leaves it drawn, and the rows that hide
                    //them are where a claim to the contrary would go unnoticed.
                    playhead: describeTimelineChild(playhead, slots),
                },
                timeline: {
                    stage: describeRoot(app.stage),
                    strip: describeRoot(strip),
                    container: describeRoot(timelineContent),
                    content: !strip.visible
                        ? []
                        : timelineContent.children.map(child =>
                            describeTimelineChild(child, slots)
                        ),
                    viewport: !strip.visible
                        ? expectedGraphicsChild(0, 0, [])
                        : describeTimelineChild(viewport, slots),
                },
            }
        },
        /**
         * The outline's clip, DELIBERATELY OUTSIDE paintedScene: a mask draws nothing, so a scene
         * description that carried it would be describing pixels that never exist. What it is worth
         * asserting is the shape it cuts and that the outline is the node pointed at it.
         */
        viewportClip: () => ({
            clipsTheOutline: viewport.mask === viewportClip,
            ops: [...(viewportClip.ops ?? [])],
        }),
        columnChildKinds() {
            return drawnViews(notesColumns).map(column => column.children.map(child => child.kind))
        },
        scrollPosition() {
            const {canvasWidth, columnWidth} = geometry()
            return (canvasWidth / 2 - notesColumns.x) / columnWidth
        },
        renders: () => app.renders,
        timelineMinimapTexture() {
            const background = timelineContent.children[0]
            const sprite = background?.children.find(child => child.kind === 'sprites')
            return sprite?.texture ?? null
        },
        renderedX: () => app.renderedX,
        frameLoop: () => ({
            started: frameLoop.loop?.isRunning ?? false,
            frames: frameLoop.frames,
            singleFrames: frameLoop.singleFrames,
        }),
        pixiTicker: () => ({
            started: app.ticker.started,
            listeners: app.ticker.listeners.length,
            framesRequested: app.ticker.framesRequested,
        }),
        msSinceLastFrame() {
            const {lastFrameMs} = frameLoop
            if (Number.isNaN(lastFrameMs)) throw new Error('the frame loop has never called back')
            return performance.now() - lastFrameMs
        },
        columnsAreARenderGroup: () => notesColumns.isRenderGroup,
        rightPressOverNotes(globalX: number, globalY: number) {
            notesColumns.emit('pointerdown', {globalX, globalY, pointerId: PRIMARY_POINTER, button: 2})
        },
        moveRightPointer(clientX: number, clientY: number) {
            window.dispatchEvent(
                new PointerEvent('pointermove', {pointerId: PRIMARY_POINTER, clientX, clientY, buttons: 2})
            )
        },
        releaseRightPointer() {
            window.dispatchEvent(new PointerEvent('pointerup', {pointerId: PRIMARY_POINTER}))
        },
        geometry,
        currentCache,
        pointerReachesNotesStage(canvasX: number, canvasY = geometry().height / 2) {
            const hitArea = notesColumns.hitArea as {contains(x: number, y: number): boolean}
            return hitArea.contains(canvasX - notesColumns.x, canvasY - notesColumns.y)
        },
        pointerReachesTimelineStrip(
            canvasX: number,
            canvasY = strip.y + geometry().timelineHeight / 2
        ) {
            const hitArea = timelineContent.hitArea as {contains(x: number, y: number): boolean}
            return hitArea.contains(
                canvasX - strip.x - timelineContent.x,
                canvasY - strip.y - timelineContent.y
            )
        },
        pressPointerOverNotes(globalX: number, pointerId = PRIMARY_POINTER) {
            notesColumns.emit('pointerdown', {globalX, pointerId})
        },
        movePointerOverNotes(globalX: number, pointerId = PRIMARY_POINTER) {
            notesColumns.emit('pointermove', {globalX, pointerId})
        },
        releasePointerOverNotes(globalX: number, pointerId = PRIMARY_POINTER) {
            notesColumns.emit('pointerup', {globalX, pointerId})
        },
        wheelOverNotes(deltaY: number, deltaMode = WheelEvent.DOM_DELTA_PIXEL) {
            const event = new WheelEvent('wheel', {deltaY, deltaMode, cancelable: true})
            app.canvas.dispatchEvent(event)
            return event.defaultPrevented
        },
        pressPointerOverTimeline(globalX: number, pointerId = PRIMARY_POINTER) {
            timelineContent.emit('pointerdown', {globalX, pointerId})
        },
        movePointerOverTimeline(globalX: number, pointerId = PRIMARY_POINTER) {
            timelineContent.emit('pointermove', {globalX, pointerId})
        },
        releasePointerOverTimeline(globalX: number, pointerId = PRIMARY_POINTER) {
            timelineContent.emit('pointerup', {globalX, pointerId})
        },
        releasePointerOutsideTheCanvas(pointerId?: number) {
            //a plain Event where no id is asked for, which is what the renderer's own `blur` branch
            //receives - an event that names NO pointer must cancel whatever is running
            window.dispatchEvent(
                pointerId === undefined
                    ? new Event('pointerup')
                    : new PointerEvent('pointerup', {pointerId})
            )
        },
        cancelPointer() {
            window.dispatchEvent(new Event('pointercancel'))
        },
        selectColumnCalls,
        forceAnchorCalls,
        geometryAtInit: () => reportedAtInit,
        stripYAtInit: () => stripYAtInit,
        /**
         * A window resize, optionally MOVING THE BODY the renderer measures itself against.
         *
         * Without `body` this only re-runs the path: computeCanvasSize() reads document.body's rect,
         * which beforeEach pins at 1920x1080, so every size it recomputes is the size already in
         * hand and no geometry claim about the resize path means anything. Both of the obligations
         * the merged canvas introduced - assigning width/height BEFORE renderer.resize(), which
         * reads them through canvasHeight(), and repositioning the strip AFTER - survive deletion
         * unless the size actually changes. See 'follows the body it is measured against'.
         */
        async resize(body?: {width: number, height: number}) {
            if (body) {
                vi.spyOn(document.body, 'getBoundingClientRect')
                    .mockReturnValue(new DOMRect(0, 0, body.width, body.height))
            }
            window.dispatchEvent(new Event('resize'))
            //the same 50ms debounce as init()'s, plus room for the draw it ends in
            await vi.advanceTimersByTimeAsync(180)
        },
        destroy() {
            renderer.destroy()
            canvasEl.remove()
        },
    }
}

beforeEach(() => {
    //jsdom reports 0x0 for every element; without a real size the computed column width goes
    //negative and nothing below means anything
    vi.spyOn(document.body, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1920, 1080))
    //waits in this file are of two kinds and the fake clock covers both: the debounces (cache
    //regeneration, the delayed destruction of the previous cache, subscribeTheme's own), and - from
    //PART FIVE on - the renderer's FrameLoop, since vi.useFakeTimers replaces requestAnimationFrame
    //and performance.now together and hands each frame performance.now() as its time. Driven, never
    //slept through.
    vi.useFakeTimers()
    installHideablePage()
})

afterEach(() => {
    //BEFORE the clock goes back to real: a loop left running holds a pending frame on the fake
    //clock, and a test that forgot to destroy its renderer would otherwise leak frames into the next
    //one's timeline. Stopped through the record, which reaches the very loop the renderer holds.
    for (const record of frameLoops.splice(0)) record.loop?.destroy()
    for (const application of pixi.applications) application.ticker.destroy()
    vi.unstubAllGlobals()
    vi.useRealTimers()
    vi.restoreAllMocks()
    pixi.applications.length = 0
    caches.length = 0
    counters.reset()
    document.body.replaceChildren()
})

// ---------------------------------------------------------------------------------------------
// THE DRAWING RULES, stated from the song and the props rather than read off the renderer.
// ---------------------------------------------------------------------------------------------

/** ComposerRenderer's counterLimit: the bar-group size beatMarks is expressed in. */
function barGroupSize(beatMarks: number): number {
    return beatMarks === 0 ? 12 : 4 * beatMarks
}

/**
 * The tail rectangles a column should carry, as draw ops.
 *
 * Deliberately NAIVE where the renderer is bounded: it considers every column from the start of the
 * song, while paintTails scans backwards only as far as the song's longest span. That difference is
 * the point - a bound that reaches one column too few silently drops the last bar of every
 * maximum-length span, and a reference that shared the bound could not see it.
 */
function expectedTails(context: Context, index: number, geometry: Geometry, accent: number): unknown[] {
    const {columnWidth, rowHeight} = geometry
    const {song, props} = context
    const tailHeight = Math.max(2, rowHeight * 0.22)
    const ops: unknown[] = []
    for (let start = 0; start <= index; start++) {
        for (const note of song.columns[start].notes) {
            //a span of 1 is a plain tap, and a span that ends before this column covers nothing here
            if (note.span <= 1) continue
            if (start + note.span <= index) continue
            const instrument = song.instruments[note.trackIndex]
            //a track that is not the current layer draws its tail only while its instrument is
            //visible; the current layer's is not subject to that
            const isCurrentLayer = note.trackIndex === props.currentLayer
            if (!isCurrentLayer && !instrument?.visible) continue
            //a tail sits on the SAME canonical row as the note sprite it leaves - the instrument
            //above decides only whether the tail is drawn at all, never where
            const row = gridRowForNumber(
                instrument?.name ?? '',
                effectiveTrackPitch(instrument, song.pitch),
                note.id
            ).row
            if (row === -1) continue
            //centred in its Song Grid row, and a stub over the right 45% in the column the note
            //STARTS in so the bar reads as leaving the note icon
            const y = COMPOSER_NOTE_POSITIONS[row] * rowHeight + (rowHeight - tailHeight) / 2
            const x = index === start ? columnWidth * 0.55 : 0
            ops.push(
                ['rect', x, y, columnWidth - x, tailHeight],
                ['fill', {
                    color: isCurrentLayer ? accent : 0x888888,
                    alpha: isCurrentLayer ? 0.75 : 0.35,
                }]
            )
        }
    }
    return ops
}

/**
 * What the drawn window should look like: one record per column isColumnVisible calls drawn, in
 * ascending index order (which is the order the pool keeps its views in).
 *
 * The rules, in one place:
 *  - a column view sits at `columnWidth * index`, at y 0, fully opaque and shown - a view that came
 *    back from being parked hidden, faded or displaced fails here;
 *  - its children all draw from the view's own origin, except a note sprite, which takes the y of
 *    the display row it is on;
 *  - every 4th column is drawn from the LARGER texture variants (the beat tick), and a column with
 *    a tempo changer takes that changer's texture instead of a bar one;
 *  - a bar-group's worth of columns takes slot 0 and the next takes slot 1, alternating;
 *  - the selection overlay is one sprite, and WHICH COLUMN IS "SELECTED" DEPENDS ON THE MODE: with
 *    smooth scrolling OFF it is `song.selected`, with it ON no column is (the playhead line marks
 *    the position instead - the two are mutually exclusive). The selected column then takes
 *    standard[2] at 0.8, a column in the tools selection that is NOT the selected one takes
 *    standard[3] at 0.4, and a column in neither shows none. So in ON mode a column that is both the
 *    playhead's and tools-selected takes standard[3] at 0.4, which is this file's statement of that
 *    decision;
 *  - a breakpoint column shows the marker, and the song's FIRST and LAST columns always are
 *    breakpoints whether or not `song.breakpoints` holds them (see expectedBreakpoints);
 *  - one note sprite per Song Grid row that computeGridRowCellMarks gives any mark, at
 *    that row's y, dimmed to 0.45 when every note contributing to the row is stranded on its own
 *    instrument, and taking the ♯/♭ VARIANT of its icon texture when those notes are also OFF-SCALE
 *    (ADR-0007 phase D: the hint is baked into the note's own texture, so it is the sprite's
 *    identity that carries it and not a second child). A row is the note ID's canonical slot on
 *    EVERY track (ADR-0004), so two tracks on differently-sized instruments carrying one id
 *    contribute to one row rather than two;
 *  - and the tails above, in a Graphics that is itself shown and opaque - the per-bar alpha is in
 *    the fill ops, and a transparent Graphics would draw none of them.
 *
 * `accent` is a parameter rather than a live ThemeProvider read because the renderer paints the
 * pool in the accent its LAST REPAINT captured, which is not always the one the theme currently
 * holds - see the theme test at the bottom of this file.
 */
/**
 * WHERE A MARKER GOES, on both surfaces: the breakpoints the song stores, plus the FIXED ones the
 * first and last columns always carry ($core/Songs/breakpoints - derived from the column count,
 * never stored, which is what makes them unremovable). Deduped and ascending, since the timeline
 * draws one rect per entry and a stored `[0]` would otherwise draw twice over the fixed first one.
 *
 * Restated here rather than imported from the helper the renderer uses, like every other drawing
 * rule in this file: a model that asked the production function could not fail when the production
 * function is what broke.
 */
function expectedBreakpoints(song: ComposedSong): number[] {
    const all = new Set(song.breakpoints)
    if (song.columns.length > 0) {
        all.add(0)
        all.add(song.columns.length - 1)
    }
    return [...all].sort((a, b) => a - b)
}

function expectedWindow(
    context: Context,
    geometry: Geometry,
    accent: number = ThemeProvider.get('accent').rgbNumber()
): PaintedColumn[] {
    const {song, props} = context
    const {columnWidth, height} = geometry
    const groupSize = barGroupSize(props.beatMarks)
    const breakpoints = expectedBreakpoints(song)
    const drawn: PaintedColumn[] = []
    for (let index = 0; index < song.columns.length; index++) {
        if (!isColumnVisible(index, song.selected, WINDOW_GEOMETRY)) continue
        const column = song.columns[index]
        const larger = (index + 1) % 4 === 0
        const background =
            column.tempoChanger === 0
                ? `${larger ? 'standardLarger' : 'standard'}[${Number(index % (groupSize * 2) >= groupSize)}]`
                : `${larger ? 'columnsLarger' : 'columns'}[${column.tempoChanger}]`
        const isSelected = !props.smoothScroll && index === song.selected
        const isToolsSelected = props.selectedColumns.includes(index)
        const toolsOnly = isToolsSelected && !isSelected
        //CONTEXT.md: Cut. The band's texture is the run edges the column carries, restated here as
        //a bitmask (1 = no cut column to its left, 2 = none to its right) rather than imported
        const isCut = props.cutColumns.includes(index)
        const cutEdges =
            (props.cutColumns.includes(index - 1) ? 0 : 1) | (props.cutColumns.includes(index + 1) ? 0 : 2)
        const stranded = computeGridStrandedMarks(column.notes, song.instruments, song.pitch)
        const notes: PaintedSpriteData[] = []
        for (const [row, marks] of computeGridRowCellMarks(
            column.notes,
            props.currentLayer,
            song.instruments,
            song.pitch
        )) {
            if (marks === NO_MARKS) continue
            const mark = stranded.get(row)
            notes.push({
                texture: `notes[${notePictureKey(marks, mark ?? 0)}]`,
                x: 0,
                y: (COMPOSER_NOTE_POSITIONS[row] * height) / NOTES_PER_COLUMN,
                alpha: mark === undefined ? 1 : 0.45,
            })
        }
        drawn.push({
            index,
            x: columnWidth * index,
            y: 0,
            alpha: 1,
            visible: true,
            background: {texture: background, x: 0, y: 0, alpha: 1},
            overlay:
                isSelected || isToolsSelected
                    ? {
                          texture: toolsOnly ? 'standard[3]' : 'standard[2]',
                          x: 0,
                          y: 0,
                          alpha: toolsOnly ? 0.4 : 0.8,
                      }
                    : isCut
                      ? {texture: `cut[${cutEdges}]`, x: 0, y: 0, alpha: 1}
                      : null,
            breakpoint: breakpoints.includes(index)
                ? {texture: 'breakpoints[1]', x: 0, y: 0, alpha: 1}
                : null,
            notes,
            //the Compressed View has no inert rows, so a view there shows no band
            bands: [],
            tails: {
                x: 0,
                y: 0,
                alpha: 1,
                visible: true,
                ops: expectedTails(context, index, geometry, accent),
            },
        })
    }
    return drawn
}

/**
 * Where the notes container is scrolled to, from the state.
 *
 * A column view sits at `columnWidth * index` INSIDE the container (see expectedWindow), so the
 * container's own x is what decides which column the canvas shows where. The renderer puts the
 * START of the scrolled-to column under the playhead, and the playhead at the canvas' horizontal
 * centre - so what has been played is left of the line and what is coming is right of it.
 *
 * `song.selected` is the scroll position here because every scenario compared against this is AT
 * REST, and at rest the two are equal: the renderer's position settles onto a whole column, and that
 * column is the index it hands `selectColumn` - see ComposerRenderer's Motion type for the
 * invariant. What breaks the equality is a motion in flight - a glide between two ticks, a pointer
 * mid-drag, a wheel gesture or its settle still running - and every part that drives one reads it off
 * scene (Harness.scrollPosition) and states it directly rather than through this.
 *
 * This is one of two statements the offset has to satisfy. The other is a CONSEQUENCE rather than a
 * restatement: ComposerRenderer.handleStageUp inverts the same offset to turn a click at x
 * into a column, so wherever this puts the selected column on the canvas, a click landing there has
 * to select nothing and a click one column-width right has to select the next column. That is
 * driven through the renderer in its own test below, so a matching mistake here and in the draw
 * path does not pass.
 */
function expectedNotesOffset(context: Context, geometry: Geometry): number {
    return geometry.canvasWidth / 2 - context.song.selected * geometry.columnWidth
}

function expectedSpriteChild(texture: string, x: number, y: number): PaintedTimelineChild {
    return {kind: 'sprites', texture, x, y, alpha: 1, visible: true, ops: []}
}

function expectedGraphicsChild(x: number, y: number, ops: unknown[]): PaintedTimelineChild {
    return {kind: 'graphics', texture: null, x, y, alpha: 1, visible: true, ops}
}

/**
 * Where a root the drawn scene hangs off belongs: the origin, opaque, shown. Every placement stated
 * anywhere else in this file is INSIDE one of these, so a root that has been displaced, faded or
 * hidden moves or blanks its whole subtree while each child of it still reads correct relative to
 * it. Stating the roots is what turns that into a failure instead of a scene that draws nowhere.
 */
const AT_ORIGIN: PaintedRoot = {x: 0, y: 0, alpha: 1, visible: true}

/**
 * The notes canvas element's inline style, built by writing the one declaration the rules put there
 * onto a throwaway element of the same kind. Comparing a whole declaration block, in the DOM's own
 * serialisation, is what makes a SECOND declaration - a display, a visibility, a transform, a
 * filter - a difference here rather than something a single-property reading walks past.
 *
 * The value is the one ComposerRenderer.applyNotesCanvasOpacity writes: the theme's background
 * alpha, floored at 0.8 by handleThemeChange.
 */
function expectedCanvasStyle(): string {
    const probe = document.createElement('canvas')
    probe.style.opacity = String(Math.max(ThemeProvider.get('primary').alpha(), 0.8))
    return probe.style.cssText
}

/**
 * The timeline, from the state. It is the composer's navigation affordance - the outline says which
 * part of the song the canvas is showing, the markers say where the breakpoints are - and it is
 * where a `selected` that the notes stage applied correctly can still end up misreported.
 *
 * The rules:
 *  - its stage and its content container are roots, so both sit AT_ORIGIN and everything below is
 *    stated relative to them;
 *  - the STRIP between them is the one root that is deliberately not at the origin: it carries the
 *    whole mini-timeline down to `height + timelinePadding`, i.e. the padding row below the notes
 *    region, AND right to `TIMELINE_INSET_LEFT`, which is what keeps everything under it - the
 *    content, the hitarea's bounds, the outline's 1.5px inset - written in strip-local coordinates;
 *  - the whole song spans the STRIP, which is the canvas less the two ends the three DOM timeline
 *    buttons stand on (App.css positions them; composerCanvasGeometry states their footprint). So
 *    one song column is `stripWidth / columns.length` wide here - a different quantity from the
 *    notes stage's columnWidth, which is a fixed size per column and scrolls;
 *  - what deliberately stays CANVAS-based even on this stage is anything answering "how much of the
 *    song is the canvas showing": `columnsOnScreen` below, and the `canvasWidth / 2 / columnWidth`
 *    half of the outline's x. Those describe the notes region, and scaling them by the inset too
 *    would make the outline claim a different set of columns than the canvas holds;
 *  - the background covers the whole BAND - the canvas' full width, starting one left inset
 *    before the strip's own origin - in the timeline layer colour, so the three DOM buttons stand
 *    on it rather than on gaps in it;
 *  - a tools selection covers every selected cell, including the final one;
 *  - breakpoints - the stored ones and the two fixed ones, see expectedBreakpoints - are one
 *    timeline column wide with a three-pixel floor, at their columns' leading
 *    edges and clamped at the strip's right edge. Their opaque colour is the exact transformed
 *    composer accent used by the notes canvas' cached breakpoint sprites;
 *  - the viewport outline is as wide as the number of columns the canvas shows, with its left edge
 *    at the FIRST column the canvas shows - the scrolled-to column less the columns that fit
 *    between the canvas' left edge and the playhead - drawn 1.5px down so its 3px stroke sits
 *    inside the strip. Both numbers come off the pixel geometry rather than off columnsPerCanvas,
 *    which is the same span ComposerRenderer.timelineViewport reports to the drag handler, so the
 *    rectangle the user grabs is the rectangle they see.
 */
function expectedTimeline(context: Context, geometry: Geometry): PaintedScene['timeline'] {
    const {canvasWidth, stripWidth, height, columnWidth, timelinePadding, timelineHeight} = geometry
    const {song, props} = context
    const timelineColumnWidth = stripWidth / song.columns.length
    if (context.props.isRecordingAudio) {
        return {
            stage: AT_ORIGIN,
            strip: {
                x: TIMELINE_INSET_LEFT,
                y: height + timelinePadding,
                alpha: 1,
                visible: false,
            },
            container: AT_ORIGIN,
            content: [],
            viewport: expectedGraphicsChild(0, 0, []),
        }
    }
    const content: PaintedTimelineChild[] = [
        //the BAND, which is the canvas' full width and not the strip's: the minimap and everything
        //else in this container are inset by the DOM buttons' footprints, and the background runs
        //under those buttons rather than leaving the clear colour showing in the gaps around them
        expectedGraphicsChild(0, 0, [
            ['rect', -TIMELINE_INSET_LEFT, 0, canvasWidth, timelineHeight],
            ['fill', {color: ThemeProvider.layer('primary', 0.1).rgb().rgbNumber()}],
        ]),
    ]
    if (props.selectedColumns.length) {
        const from = props.selectedColumns[0] * timelineColumnWidth
        const to = (props.selectedColumns[props.selectedColumns.length - 1] + 1) * timelineColumnWidth
        content.push(
            expectedGraphicsChild(0, 0, [
                ['rect', from, 0, to - from, timelineHeight],
                ['fill', {
                    color: ThemeProvider.get('composer_accent').negate().rgb().rgbNumber(),
                    alpha: 0.6,
                }],
            ])
        )
    }
    //CONTEXT.md: Cut - each run of adjacent cut columns a faint band with dashes along its top and
    //bottom, inset 5px to clear the window outline, one Graphics for all of them. Restated here:
    //fill alpha 0.22, 2px lines, 3px dashes every 6px, never narrower than 3px
    const cutRuns: [number, number][] = []
    for (const index of props.cutColumns) {
        const run = cutRuns[cutRuns.length - 1]
        if (run !== undefined && index === run[1] + 1) run[1] = index
        else cutRuns.push([index, index])
    }
    if (cutRuns.length) {
        const color = ThemeProvider.get('composer_accent').negate().rgb().rgbNumber()
        const bands = cutRuns.map(([first, last]) => {
            const width = Math.max(3, (last + 1 - first) * timelineColumnWidth)
            return {x: Math.min(first * timelineColumnWidth, stripWidth - width), width}
        })
        const dashes: unknown[] = []
        for (const {x, width} of bands) {
            for (let dash = x; dash < x + width; dash += 6) {
                const length = Math.min(3, x + width - dash)
                dashes.push(['rect', dash, 5, length, 2], ['rect', dash, timelineHeight - 7, length, 2])
            }
        }
        content.push(
            expectedGraphicsChild(0, 0, [
                ...bands.map(({x, width}) => ['rect', x, 0, width, timelineHeight]),
                ['fill', {color, alpha: 0.22}],
                ...dashes,
                ['fill', {color, alpha: 1}],
            ])
        )
    }
    const breakpoints = expectedBreakpoints(song)
    if (breakpoints.length) {
        const ops: unknown[] = []
        const breakpointWidth = Math.min(Math.max(3, timelineColumnWidth), stripWidth)
        for (const breakpoint of breakpoints) {
            ops.push([
                'rect',
                Math.min(timelineColumnWidth * breakpoint, stripWidth - breakpointWidth),
                0,
                breakpointWidth,
                timelineHeight,
            ])
        }
        //the theme's composer accent taken light or dark, whichever stands out more against
        //`primary` (both views)
        const primary = ThemeProvider.get('primary')
        const accent = ThemeProvider.get('composer_accent')
        const light = accent.lightness(Math.max(accent.lightness(), 60))
        const dark = accent.lightness(Math.min(accent.lightness(), 34))
        ops.push(['fill', {
            color: (primary.contrast(light) >= primary.contrast(dark) ? light : dark).rgbNumber(),
            alpha: 1,
        }])
        content.push(expectedGraphicsChild(0, 0, ops))
    }
    //not COLUMNS_PER_CANVAS: the renderer rounds a column to an even number of pixels, so the canvas
    //shows a fraction more or less than the setting asks for
    const columnsOnScreen = canvasWidth / columnWidth
    return {
        stage: AT_ORIGIN,
        //the one root that is NOT at the origin - see this function's rules. Its x is THE assertion
        //that pins which container carries the inset: every coordinate below is strip-local because
        //this one is not.
        strip: {
            x: TIMELINE_INSET_LEFT,
            y: height + timelinePadding,
            alpha: 1,
            visible: !context.props.isRecordingAudio,
        },
        container: AT_ORIGIN,
        content,
        viewport: expectedGraphicsChild(
            //the first column the canvas shows, in timeline coordinates. Written as ONE
            //multiplication of the difference, matching ComposerRenderer.timelineViewport: the
            //comparison against the renderer is exact and a timeline column is not a whole number
            //of pixels, so how the arithmetic associates moves the last bits of the result.
            //THE TWO SPACES MIX HERE deliberately: the first factor is a STRIP column width, the
            //subtrahend is how many CANVAS columns fit left of the playhead - see the rules above.
            timelineColumnWidth * (song.selected - canvasWidth / 2 / columnWidth),
            1.5,
            [
                [
                    'roundRect',
                    0,
                    0,
                    Math.floor(timelineColumnWidth * columnsOnScreen),
                    timelineHeight - 3,
                    6,
                ],
                [
                    'moveTo',
                    Math.floor(timelineColumnWidth * columnsOnScreen) / 2,
                    0,
                ],
                [
                    'lineTo',
                    Math.floor(timelineColumnWidth * columnsOnScreen) / 2,
                    timelineHeight - 3,
                ],
                ['stroke', {
                    width: 3,
                    color: ThemeProvider.get('composer_accent').rgb().rgbNumber(),
                    alpha: 0.8,
                }],
            ]
        ),
    }
}

/**
 * Everything on screen, from the song and the props.
 *
 * `visible: true` on the column container is a rule, not a formality. ComposerRenderer.drawNotesStage
 * hides it when there is no texture cache and while the audio recorder has the canvas; nothing
 * compared against this reference is in either state, since every harness here waits the cache out
 * at mount and no scenario records audio. A container that goes invisible anyway draws nothing at
 * all - the shape of failure that a scene full of correct-looking columns hides. `AT_ORIGIN` on the
 * two stages says the same thing one level up, about the roots those containers hang off.
 *
 * `clearColor` and `canvasStyle` are the two channels outside the pixi scene graph that blank the
 * notes canvas on their own: what the Application clears to behind the columns
 * (ComposerRenderer.handleThemeChange, from the theme's primary colour), and the canvas ELEMENT's
 * own inline style - see expectedCanvasStyle.
 *
 * `accent` is a parameter rather than a live ThemeProvider read because the renderer paints the pool
 * in the accent its LAST REPAINT captured, which is not always the one the theme currently holds -
 * see the theme test at the bottom of this file.
 */
/**
 * The playhead: a 2px red bar spanning the NOTES REGION's height - which is where the canvas ended
 * before the mini-timeline moved onto it, and running the bar any lower would put it through the
 * strip - centred on the canvas' horizontal middle, at the stage origin and never moved - and SHOWN ONLY WITH SMOOTH SCROLLING ON, which is
 * the other half of the mutual exclusion expectedWindow's overlay rule states.
 *
 * The DRAWING is the same in both SCROLL modes and this says so: the mark is drawn at init and
 * again on every resize, and the mode is carried by `visible` alone. A hidden line that had also
 * been cleared would read the same here as one that was never drawn, and a renderer that toggled
 * the geometry instead of the flag would pay a GraphicsContext rebuild per click.
 *
 * WHICH mark it is, on the other hand, is not the same in both TRANSPORT states: the Compressed
 * View draws the rectangle at standby and the arrowheaded bar while the transport runs
 * (COMPOSER_PLAYHEAD_CONFIG), so this reads the table with `isPlaying` rather than assuming either
 * one. Both shapes are spelled out below because the scenes this feeds are compared at both.
 *
 * `isRecordingAudio` hides it too, and has to: the line is a SIBLING of the columns container
 * rather than a child, so hiding the columns for a recording leaves it standing on an empty
 * background. That is the whole of the second term here.
 *
 * Stating the geometry exactly rather than as "a line somewhere near the middle" is what makes it
 * meaningful beside the scroll offset: expectedNotesOffset says which column sits under this x, so
 * a playhead drawn at the wrong x would leave the offset formula right and the composer wrong.
 *
 * THREE SHAPES AND TWO FILLS, in that order. The bar is centred ON the column boundary, so it
 * straddles it by 1.5px either side; each arrowhead is a triangle with its base flush against a
 * canvas edge and its apex pointing inwards along the bar, on the same centre.
 *
 * The SPLIT is a claim in its own right, and the reason the ops are compared as a sequence rather
 * than as a set: pixi blends two primitives twice where they overlap even when one fill closes
 * both, so the bar filled at 0.9 with the arrowheads queued behind it printed a brighter stripe
 * down each triangle and the line read as standing on top of them. The bar's fill has to come
 * FIRST and the arrowheads' has to be OPAQUE. Merged back into one call, or reordered, or given a
 * translucent second alpha, the stripe returns and every other value in this scene stays right.
 *
 * The COLOUR is the `accent` PARAMETER, the same one expectedWindow paints the current layer's span
 * tails in - not a literal, and not a live read. The line and the tails are recoloured by the same
 * call (recalculateCacheAndSizes), so a theme edit leaves both showing the old colour until that
 * debounce fires, and the theme test drives exactly that window. A literal here would keep passing
 * if the line stopped following the theme at all; a live read would keep passing if it recoloured
 * ahead of the pool.
 */
function expectedPlayhead(
    context: Context,
    geometry: Geometry,
    accent: number
): PaintedTimelineChild {
    const {canvasWidth, columnWidth, height} = geometry
    const centre = canvasWidth / 2
    const variant =
        COMPOSER_PLAYHEAD_CONFIG.variant.compressed[
            context.props.isPlaying ? 'playing' : 'standby'
        ]
    const ops = variant === 'rectangle'
        ? [
            [
                'roundRect',
                centre - 0.5,
                1.5,
                columnWidth,
                height - 3,
                COMPOSER_PLAYHEAD_CONFIG.borderRadius ?? 4,
            ],
            ['stroke', {width: 3, color: accent, alpha: 0.9}],
        ]
        : [
            ['rect', centre - 1.5, 0, 3, height],
            ['fill', {color: accent, alpha: 0.9}],
            ['poly', [centre - 6, 0, centre + 6, 0, centre, 8]],
            ['poly', [centre - 6, height, centre + 6, height, centre, height - 8]],
            ['fill', {color: accent, alpha: 1}],
        ]
    return {
        ...expectedGraphicsChild(0, 0, ops),
        visible: context.props.smoothScroll && !context.props.isRecordingAudio,
    }
}

function expectedScene(
    context: Context,
    geometry: Geometry,
    accent: number = ThemeProvider.get('accent').rgbNumber()
): PaintedScene {
    return {
        notes: {
            stage: AT_ORIGIN,
            x: expectedNotesOffset(context, geometry),
            y: 0,
            alpha: 1,
            visible: true,
            clearColor: ThemeProvider.get('primary').rgb().rgbNumber(),
            canvasStyle: expectedCanvasStyle(),
            //init() appends the one Application's canvas to the element it was constructed with
            canvasParent: 'canvas',
            columns: expectedWindow(context, geometry, accent),
            playhead: expectedPlayhead(context, geometry, accent),
        },
        timeline: expectedTimeline(context, geometry),
    }
}

interface RepaintCase {
    what: string
    /** runs BEFORE the baseline push, so its own repaint is never counted */
    setup?: (context: Context) => void
    /** ONE renderer, and (except for the song-swap row) ONE stable ComposedSong */
    change: (context: Context) => void
    renders: number
    /**
     * The columns repainted, ascending and exactly - or 'window' for "every drawn column", which is
     * what an unnarrowed repaint does.
     *
     * The four rows that state an exact set are the four ComposedSong mutators that mark a RANGE
     * rather than the whole song (#touchColumns: addNoteAt, removeNoteAt, setNoteSpan,
     * setTempoChangerAt), and the indices here are the ranges test/reactivePublish.test.ts's
     * `touches` column states from the model side. That pair is the whole of phase 4's correctness:
     * the model marks the columns a change can be seen on, and the renderer repaints exactly those.
     * Every other mutator ends in #touchAllColumns, so it stays 'window'.
     */
    columnPaints: number[] | 'window'
    timelineRebuilds: number
}

/**
 * A change no per-column counter can localise: the whole drawn window is repainted column by column
 * and the timeline content rebuilt. Either the change is not a graph edit at all (so
 * needsUnconditionalRepaint takes it), or it is one that marks every column.
 */
const FULL: Pick<RepaintCase, 'renders' | 'columnPaints' | 'timelineRebuilds'> = {
    renders: 1,
    columnPaints: 'window',
    timelineRebuilds: 1,
}

const REPAINTS: RepaintCase[] = [
    // ---- the negative rows, which are what make the rest mean anything ----------------------
    {
        what: 'nothing changed',
        change: () => {},
        renders: 0,
        columnPaints: [],
        timelineRebuilds: 0,
    },
    {
        //isPlaying flips on every play/stop and repaints no COLUMN, which is what this table
        //measures. It does swap the playhead's shape (COMPOSER_PLAYHEAD_CONFIG) - but this table
        //runs in snap mode with the mark hidden, so that redraw reaches no screen and asks for no
        //render; the swap is pinned in the playhead-variant part at the bottom of this file.
        what: 'only isPlaying changed',
        change: context => {
            context.props.isPlaying = false
        },
        renders: 0,
        columnPaints: [],
        timelineRebuilds: 0,
    },
    // ---- the playback tick -------------------------------------------------------------------
    {
        //THE case this phase exists for: one column enters the window and is painted, one leaves
        //and is parked, the two columns whose selection flag flipped get their overlay reset, and
        //the timeline content is not touched at all
        what: 'selected moves by one',
        change: context => {
            context.song.selected += 1
        },
        renders: 1,
        //the window is 29..51 at column 40 and 30..52 at 41, so 52 is the one that entered
        columnPaints: [52],
        timelineRebuilds: 0,
    },
    {
        //the same tick with the window already clamped at the song end: a column leaves and NONE
        //enters, so nothing is repainted at all - what is painted is driven by the window, not by
        //the size of the step
        what: 'selected moves by one against the end of the song',
        setup: context => {
            context.song.selected = context.song.columns.length - 5
        },
        change: context => {
            context.song.selected += 1
        },
        renders: 1,
        columnPaints: [],
        timelineRebuilds: 0,
    },
    {
        //a jump larger than the window (wheel, drag, breakpoint navigation): every view is parked
        //or handed to a new column, which is the general form the +1 case is the cheapest instance of
        what: 'selected jumps past the whole window',
        change: context => {
            context.song.selected += 50
        },
        renders: 1,
        columnPaints: 'window',
        timelineRebuilds: 0,
    },
    // ---- edits to the graph ------------------------------------------------------------------
    // The four rows that state an exact set are the four #touchColumns mutators - see
    // RepaintCase.columnPaints. Everything below them marks the whole song and stays 'window'.
    {
        what: 'a note is added',
        change: context => void context.song.addNoteAt(41, 0, numberOf(3, 0)),
        renders: 1,
        //a span of 1 covers only the column that owns the note
        columnPaints: [41],
        timelineRebuilds: 1,
    },
    {
        what: 'a note is removed',
        //column 40, not 41: makeSong gives every 8th column a span of 3, and 41 has span 1 - so
        //[41] would read the same under the range rule and under a column-only one, and the row
        //would state nothing about #touchColumns
        change: context => context.song.removeNoteAt(40, 0, numberOf(40 % 7, 0)),
        renders: 1,
        columnPaints: [40, 41, 42],
        timelineRebuilds: 1,
    },
    {
        what: "a note's span changes",
        //makeSong gives column 40 a span of 3 (every 8th), so this grows it to 4 and the marked
        //range is the UNION of the two - [40, 40 + max(3, 4))
        change: context => void context.song.setNoteSpan(40, 0, numberOf(40 % 7, 0), 4),
        renders: 1,
        columnPaints: [40, 41, 42, 43],
        timelineRebuilds: 1,
    },
    {
        //a tempo changer decides one column's background texture and nothing else, so it marks one
        //column even though the same mutator can take a whole tools selection
        what: 'a tempo changer is set',
        change: context => context.song.setTempoChangerAt(41, TEMPO_CHANGERS[2]),
        renders: 1,
        columnPaints: [41],
        timelineRebuilds: 1,
    },
    {
        //note entry is not gated on isPlaying (the plan says so at its Design decisions), so a
        //keypress during playback produces a structure change and a moved playhead in ONE update.
        //The narrowed repaint has to apply both: the edited column and the entering one are
        //painted, and the two columns whose selection flag moved (40 and 41) get their overlay
        //written - which is not a paint, and so is not in this list. The content half has the
        //matching row.
        what: 'a note is added while selected also moved',
        change: context => {
            context.song.addNoteAt(41, 0, numberOf(3, 0))
            context.song.selected += 1
        },
        renders: 1,
        columnPaints: [41, 52],
        timelineRebuilds: 1,
    },
    {
        what: 'a column is added',
        change: context => context.song.addColumns(1, 40),
        ...FULL,
    },
    {
        what: 'a column is removed',
        change: context => context.song.removeColumns(1, 40),
        ...FULL,
    },
    {
        /**
         * THE VERSION COLLISION, constructed deliberately - `addColumns(1, 40)` above does not
         * produce one, and a version-only, identity-blind skip passes that row.
         *
         * addColumns SPLICES `#columns` in place, so the array identity does not move and
         * needsUnconditionalRepaint's `previous.columns !== next.columns` does not fire: this is a
         * NARROWED repaint over column objects that have shifted one index right, while
         * #touchAllColumns advanced every counter by exactly 1. Both collisions the row is built on
         * are asserted, so a drift in makeSong fails loudly instead of quietly turning this into a
         * row that proves nothing.
         */
        what: 'a column is inserted, colliding two views\' paint keys',
        change: context => {
            const song = context.song
            const paintedAt40 = song.columns[40]
            const paintedVersionAt40 = paintedAt40.version
            const paintedVersionAt41 = song.columns[41].version
            song.addColumns(1, 39)
            //index 40 now holds a BRAND-NEW column, at a version BELOW the one its view painted -
            //which is the case a `>` comparison never repaints, leaving the old occupant's notes on
            //screen for good
            expect(song.columns[40]).not.toBe(paintedAt40)
            expect(song.columns[40].notes).toHaveLength(0)
            expect(paintedAt40.notes.length).toBeGreaterThan(0)
            expect(song.columns[40].version).toBeLessThan(paintedVersionAt40)
            //...and index 41 holds the object that WAS at 40, at exactly the version index 41's
            //view painted: equal numbers, different columns, which is what the object half of the
            //paint key is for
            expect(song.columns[41]).toBe(paintedAt40)
            expect(song.columns[41].version).toBe(paintedVersionAt41)
        },
        ...FULL,
    },
    {
        //the mirror of the row above, so an insert-only implementation cannot pass: index 34 comes
        //to hold the object that was at 35, at exactly the version index 34's view painted
        what: 'a column is removed, colliding a view\'s paint key',
        change: context => {
            const song = context.song
            const paintedAt34 = song.columns[34]
            const paintedVersionAt34 = paintedAt34.version
            song.removeColumns(1, 34)
            expect(song.columns[34]).not.toBe(paintedAt34)
            expect(song.columns[34].version).toBe(paintedVersionAt34)
            expect(song.columns[34].notes).not.toEqual(paintedAt34.notes)
        },
        ...FULL,
    },
    {
        //an Undo Step re-splices the very columns it removed (ADR-0013: by reference) and then
        //repaints coarsely - one touch-all plus one structure bump, whatever the Step held
        what: 'an Undo Step is walked back',
        setup: context => {
            context.song.attachHistory()
            context.song.deleteColumns([10, 11, 12])
        },
        change: context => void context.song.undo(),
        ...FULL,
    },
    // ---- everything else the painted output depends on ----------------------------------------
    {
        what: 'a breakpoint is toggled',
        change: context => context.song.toggleBreakpoint(41),
        ...FULL,
    },
    {
        //decides note-icon textures (bit 0 of the layer status) and which tails get the accent
        what: 'the current layer changes',
        change: context => {
            context.props.currentLayer = 1
        },
        ...FULL,
    },
    {
        //InstrumentSettingsPopup edits the live InstrumentData IN PLACE and setInstrument publishes
        //a clone of it, so a value comparison between two captures compares the mutated object
        //against its own copy. The array identity is the only thing that moves.
        what: 'an instrument is hidden',
        change: context => {
            context.song.setInstrument(1, context.song.instruments[1].set({visible: false}))
        },
        ...FULL,
    },
    {
        what: "an instrument's icon changes",
        change: context => {
            context.song.setInstrument(1, context.song.instruments[1].set({icon: 'border'}))
        },
        ...FULL,
    },
    {
        //no structure bump, no song change - only the tools panel's own array moves
        what: 'the tools selection changes',
        change: context => {
            context.props.selectedColumns = [38, 39, 40, 41]
        },
        ...FULL,
    },
    {
        //CONTEXT.md: Cut. The band is the third state of the same overlay, handed over as an array
        //replaced on every change, so it repaints the window as the tools selection does
        what: 'the cut band changes',
        change: context => {
            context.props.cutColumns = [38, 39, 40, 41]
        },
        ...FULL,
    },
    {
        //the bar-group grouping. It reached the draw path only through the settings OBJECT before
        //this phase, whose identity never changes on a settings edit - so a diffing update() could
        //not have seen it, and the canvas's $effect would have stopped depending on it entirely
        what: 'the beat marks setting changes',
        change: context => {
            context.props.beatMarks = 4
        },
        ...FULL,
    },
    {
        //R1's live toggle, from the STOPPED state and on an exact column, which is the case that
        //moves neither the scroll position nor any per-column counter. Without smoothScroll in
        //needsUnconditionalRepaint, update()'s tail returns here and the canvas keeps showing the
        //mode it is no longer in - the line stays drawn and the overlay stays missing. The mode's
        //two visible consequences are compared in the content part; this is how much it repainted.
        what: 'smooth scrolling is turned on while stopped',
        setup: context => {
            context.props.isPlaying = false
        },
        change: context => {
            context.props.smoothScroll = true
        },
        ...FULL,
    },
    {
        //...and back off again, from a renderer that has been in the other mode from the start, so
        //neither direction can be the one that happens to work
        what: 'smooth scrolling is turned off while stopped',
        setup: context => {
            context.props.isPlaying = false
            context.props.smoothScroll = true
        },
        change: context => {
            context.props.smoothScroll = false
        },
        ...FULL,
    },
    {
        what: 'the whole song is replaced',
        change: context => {
            context.song = makeOtherSong()
        },
        ...FULL,
    },
    {
        //ISOLATES the `columns` identity comparison, which the row above does not: a real song load
        //also swaps the instrument roster and the breakpoints, and either of those identities would
        //catch it on its own. Here the replacement BORROWS both arrays and is built to the same
        //structureVersion (see makeOtherSong), leaving the column graph as the only thing that
        //moved - the state two freshly loaded songs are in, where the version says 0 on both sides.
        what: 'only the column graph is swapped, at an equal structure version',
        change: context => {
            const other = makeOtherSong()
            expect(other.structureVersion).toBe(context.song.structureVersion)
            other.instruments = context.song.instruments
            other.breakpoints = context.song.breakpoints
            context.song = other
        },
        ...FULL,
    },
    // ---- the stage that paints nothing --------------------------------------------------------
    {
        //the audio recorder hides the canvas. Nothing is painted, every view goes back to the free
        //list, and the baseline is dropped - which is what the row below depends on
        what: 'audio recording starts',
        change: context => {
            context.props.isRecordingAudio = true
        },
        renders: 1,
        columnPaints: [],
        timelineRebuilds: 0,
    },
    {
        //the first paintable update after a non-painting one must be a FULL repaint: there is no
        //moment to diff against, because the last thing update() was handed never reached the screen
        what: 'audio recording ends',
        setup: context => {
            context.props.isRecordingAudio = true
        },
        change: context => {
            context.props.isRecordingAudio = false
        },
        ...FULL,
    },
]

function expectedColumnPaints(testCase: RepaintCase, harness: Harness): number[] {
    return testCase.columnPaints === 'window' ? harness.drawnColumns() : testCase.columnPaints
}

describe('ComposerRenderer repaints from a diff of two moments, on one stable song', () => {
    for (const testCase of REPAINTS) {
        const columns = Array.isArray(testCase.columnPaints)
            ? `[${testCase.columnPaints.join(',')}]`
            : testCase.columnPaints
        const expected =
            `renders=${testCase.renders} columns=${columns}`
            + ` timeline=${testCase.timelineRebuilds}`
        it(`${testCase.what}: ${expected}`, async () => {
            const harness = await mount()
            try {
                testCase.setup?.(harness.context)
                //the baseline push: whatever init() and setup did is behind us, and the renderer's
                //painted state now holds the pre-change moment
                harness.push()
                testCase.change(harness.context)
                const repainted = harness.push()
                const paintedColumns = expectedColumnPaints(testCase, harness)
                expect(repainted).toEqual({
                    renders: testCase.renders,
                    columnPaints: paintedColumns.length,
                    paintedColumns,
                    timelineRebuilds: testCase.timelineRebuilds,
                    //the pool is warm after the baseline push, so no row may grow it or throw it
                    //away - a parked view is reused, never destroyed
                    viewsCreated: 0,
                    viewsDestroyed: 0,
                })
            } finally {
                harness.destroy()
            }
        })
    }
})

/**
 * The reference is a SECOND ComposerRenderer, mounted at the state the first one reached by being
 * driven through the change. It has its own pool, its own ComposerCache and no history at all, so
 * anything the incremental path left behind on a reused view is a difference here rather than a
 * value both sides happen to share. (Textures compare across the two caches because the scene names
 * them by cache slot - see textureSlots.)
 *
 * An earlier version of this part produced its reference by toggling isRecordingAudio on the SAME
 * renderer, which hides the stage without releasing or destroying the pool - so the "rebuild"
 * repainted through the very views the incremental path had just left behind, and every stale
 * property compared equal to itself. Measured: with ColumnView.paint no longer parking the note
 * sprites a shorter column does not need, that version passed every test in this file.
 */
describe('every repaint leaves the scene a freshly mounted renderer paints in one go', () => {
    for (const testCase of REPAINTS) {
        it(testCase.what, async () => {
            const harness = await mount()
            let reference: Harness | null = null
            try {
                testCase.setup?.(harness.context)
                harness.push()
                testCase.change(harness.context)
                harness.push()
                const incremental = harness.paintedScene()
                //the window the pool acquired against, re-derived from the exported definition
                //rather than from the renderer's own closed form
                const visible: number[] = []
                for (let i = 0; i < harness.context.song.columns.length; i++) {
                    if (isColumnVisible(i, harness.context.song.selected, WINDOW_GEOMETRY)) visible.push(i)
                }
                if (!harness.context.props.isRecordingAudio) {
                    expect(harness.attachedColumns()).toEqual(visible)
                }
                reference = await mount(harness.context)
                expect(incremental).toEqual(reference.paintedScene())
            } finally {
                reference?.destroy()
                harness.destroy()
            }
        })
    }
})

/**
 * WHAT was painted, against the rules rather than against another run of the same code.
 *
 * The scenarios drive the renderer INCREMENTALLY - through playback ticks, scrolls and edits - and
 * then compare the scene it arrived at against expectedScene(), which knows only the song and the
 * props. Every content decision in the draw path is in that comparison: where the container is
 * scrolled to, where each view sits and whether it is shown, the cache slot each background comes
 * from, which rows carry a note sprite and with which texture, position and alpha, the selection
 * overlay, the breakpoint marker, every tail rectangle's geometry and colour, and the timeline's
 * markers and viewport outline.
 */
interface WindowCase {
    what: string
    /**
     * The scroll mode to mount in, defaulting to OFF - see Props.smoothScroll for why that is the
     * default and which rows are worth running the other way round.
     */
    smoothScroll?: boolean
    /** drives the renderer to the state under test; every push here is a real update() */
    drive: (harness: Harness) => void
}

/**
 * A column LEAVES the drawn window, something that is not the column graph changes while it is
 * parked, and an edit brings it back - i.e. through the narrowed repaint, where the per-column skip
 * is the thing deciding whether it is painted.
 *
 * This is the sequence the phase-4 skip is easiest to get wrong on, and none of the scrolling rows
 * below reach it. A parked view keeps every pixel it painted and waits off the canvas, where an
 * unconditional repaint - which repaints the WINDOW - cannot reach it. Its column's own counter has
 * not moved either, so a skip that could consult a parked view's key would skip it on the way back
 * in and leave the old layer's note textures, the old roster's dimming, a missing breakpoint
 * marker, a stale overlay or the wrong bar grouping on screen indefinitely. Two things rule that
 * out, and these rows pass against either alone: the pool holds no view for a returning column
 * (OrdinalSlots.holding), so it is painted before any key is consulted, and ColumnView.park nulls
 * the key as well. The whole scene is compared against the
 * rules afterwards, so whichever kind of staleness it would be shows up.
 */
function parkedAcross(what: string, change: (harness: Harness) => void): WindowCase {
    return {
        what: `after a drawn column was parked across a change to ${what}`,
        drive: harness => {
            const song = harness.context.song
            const returnTo = song.selected
            //away, far enough that no view of the original window survives in the on-screen map
            song.selected += 50
            harness.push()
            change(harness)
            harness.push()
            //...and back, on an update that also edits the graph: that is what selects the narrowed
            //repaint rather than the playback fast path
            song.selected = returnTo
            song.addNoteAt(returnTo, 0, numberOf(3, 0))
            harness.push()
        },
    }
}

const WINDOWS: WindowCase[] = [
    {
        what: 'as mounted',
        drive: () => {},
    },
    {
        what: 'after one playback tick',
        drive: harness => {
            harness.context.song.selected += 1
            harness.push()
        },
    },
    {
        what: 'after twenty playback ticks',
        drive: harness => {
            for (let tick = 0; tick < 20; tick++) {
                harness.context.song.selected += 1
                harness.push()
            }
        },
    },
    {
        //The narrowed repaint's selection fix-up, from the side that bites. An edit arrives in the
        //same update() as a moved playhead (note entry is not gated on isPlaying), and the loop
        //repaints only the edited column - so both the column that LOST the selection and the one
        //that GAINED it are painted by paintSelectionOverlay afterwards, not by the loop. Deleting
        //either call leaves the whole suite green without this row: the REPAINTS counters do not
        //move (an overlay is not a column paint), so only a content comparison can see it.
        what: 'after an edit arrived in the same update as a moved playhead',
        drive: harness => {
            const edited = harness.context.song.selected + 3
            harness.context.song.addNoteAt(edited, 0, numberOf(edited % 7, 0))
            harness.context.song.selected += 1
            harness.push()
        },
    },
    {
        what: 'after scrolling forward, backward and jumping',
        drive: harness => {
            for (const step of [1, 1, -1, -1, -1, 30, -60, 4]) {
                harness.context.song.selected = Math.max(0, harness.context.song.selected + step)
                harness.push()
            }
        },
    },
    {
        //the row the pool's own bookkeeping is easiest to get wrong on: a column that had two note
        //sprites now needs one, and the surplus sprite has to stop being shown
        what: 'after a note is removed from a drawn column',
        drive: harness => {
            harness.context.song.removeNoteAt(41, 0, numberOf(41 % 7, 0))
            harness.push()
        },
    },
    {
        what: 'after a note is added to a drawn column',
        drive: harness => {
            harness.context.song.addNoteAt(41, 0, numberOf(3, 0))
            harness.push()
        },
    },
    {
        what: 'with a tools selection covering part of the window',
        drive: harness => {
            harness.context.props.selectedColumns = [36, 37, 38, 39, 40, 41]
            harness.push()
        },
    },
    {
        //CONTEXT.md: Cut. Split by a column inserted since the cut (39), so it is two runs with an
        //outline end on either side of the gap, and running under the selected column, which wins
        what: 'with a cut band in two runs, under the selected column',
        drive: harness => {
            const selected = harness.context.song.selected
            harness.context.props.cutColumns = [selected - 4, selected - 3, selected - 2, selected, selected + 1]
            harness.push()
        },
    },
    parkedAcross('the cut band', harness => {
        const selected = harness.context.song.selected
        harness.context.props.cutColumns = [selected - 1, selected, selected + 1]
    }),
    {
        what: 'with the second layer current',
        drive: harness => {
            harness.context.props.currentLayer = 1
            harness.push()
        },
    },
    {
        what: 'with the second instrument hidden',
        drive: harness => {
            const song = harness.context.song
            //a span on the track about to be hidden: a tail belonging to a track that is neither
            //the current layer nor visible is not drawn at all, and makeSong puts spans only on
            //track 0. Painted DIM first (another track's visible tail), then gone.
            song.setNoteSpan(38, 1, numberOf((38 % 5) + 7, 1), 5)
            harness.push()
            song.setInstrument(1, song.instruments[1].set({visible: false}))
            harness.push()
        },
    },
    {
        //a display row whose every contributing note is stranded on its own instrument is DIMMED.
        //Nothing in makeSong strands, so the row has to be built: a third track on an instrument
        //whose table does not carry the id, in a column no other note shares that row in.
        what: 'with a row whose only note is stranded on its own instrument',
        drive: harness => {
            const song = harness.context.song
            const {instrument, number, row} = strandingPair()
            song.addInstrument(instrument)
            const column = drawnColumnWithoutRow(song, row)
            song.addNoteAt(column, 2, number)
            harness.push()
            //the scenario is worth nothing if nothing ended up stranded, and two empty maps compare
            //equal - so the precondition is asserted rather than assumed. 0 is "stranded, but on
            //its own row": this note's number IS a grid id, it simply has no button here
            expect(computeGridStrandedMarks(song.columns[column].notes, song.instruments, song.pitch))
                .toEqual(new Map([[row, 0]]))
        },
    },
    ...([1, -1] as const).map(sign => ({
        //ADR-0007 phase D: a strand whose number falls BETWEEN two grid rows draws on the nearest
        //one with a ♯/♭ hint baked into its icon, so it reads as off the scale rather than merely
        //un-voiced. Both signs, because the two are different textures.
        what: `with a row whose only note is off-scale ${sign > 0 ? 'above' : 'below'} it`,
        drive: (harness: Harness) => {
            const song = harness.context.song
            const {instrument, number, row} = offScalePair(sign)
            song.addInstrument(instrument)
            const column = drawnColumnWithoutRow(song, row)
            song.addNoteAt(column, 2, number)
            harness.push()
            expect(computeGridStrandedMarks(song.columns[column].notes, song.instruments, song.pitch))
                .toEqual(new Map([[row, sign]]))
        },
    })),
    {
        what: 'with the bar groups regrouped',
        drive: harness => {
            harness.context.props.beatMarks = 4
            harness.push()
        },
    },
    {
        what: 'with a breakpoint and a tempo changer on drawn columns',
        drive: harness => {
            harness.context.song.toggleBreakpoint(38)
            harness.context.song.setTempoChangerAt(41, TEMPO_CHANGERS[2])
            harness.push()
        },
    },
    {
        what: 'with a span reaching the window from far off-screen',
        drive: harness => {
            //numberOf(12, 1) is a Note Number makeSong never uses, so nothing truncates the span
            harness.context.song.addNoteAt(0, 1, numberOf(12, 1), 90)
            harness.push()
        },
    },
    {
        what: 'with a span grown after it was first painted',
        drive: harness => {
            harness.context.song.addNoteAt(24, 1, numberOf(12, 1), 1)
            harness.push()
            harness.context.song.setNoteSpan(24, 1, numberOf(12, 1), 30)
            harness.push()
        },
    },
    {
        what: 'after the song was replaced under a warm pool',
        drive: harness => {
            harness.context.song = makeOtherSong()
            harness.push()
        },
    },
    {
        //the structure and the playhead moving in ONE update - a keypress during playback. The
        //repaint table has the matching row for how much it repainted; this is what it looks like,
        //and it is where the two selection overlays the narrowed repaint writes are compared: 40
        //has to have lost the flag without being repainted, 41 to have gained it.
        what: 'after a note was added in the same update that moved the playhead',
        drive: harness => {
            harness.context.song.addNoteAt(41, 0, numberOf(3, 0))
            harness.context.song.selected += 1
            harness.push()
        },
    },
    {
        /**
         * A span edited from OUTSIDE the drawn window, whose bars are inside it.
         *
         * A per-column skip that is right about a column's own notes and wrong about its TAILS is
         * invisible until this happens - which is what a user dragging a duration slider on a note
         * that has scrolled off the left edge does. It works only because
         * ComposedSong.#touchColumns marks the range a span COVERS, the union of the old and the
         * new on a shrink; a narrowing of that rule to "the column that owns the note" leaves every
         * in-window bar of the old span on screen.
         */
        what: 'after a span reaching into the window was shortened from off-screen',
        drive: harness => {
            const song = harness.context.song
            const tailOpsAt = (index: number) =>
                harness.paintedScene().notes.columns.find(column => column.index === index)?.tails
                    .ops.length
            //column 5 is far outside the window (29..51); the span covers 5..44. numberOf(12, 1) is a note
            //id makeSong never uses, so nothing truncates it, and makeSong's own spans (every 8th
            //column, 3 long) reach 42 at the furthest - so column 44's bars come from this note
            //alone.
            song.addNoteAt(5, 1, numberOf(12, 1), 40)
            harness.push()
            expect(tailOpsAt(44)).toBeGreaterThan(0)
            song.setNoteSpan(5, 1, numberOf(12, 1), 1)
            harness.push()
            expect(tailOpsAt(44)).toBe(0)
        },
    },
    {
        //the two index-shifting edits, for their CONTENT: both splice the live array in place, so
        //they reach the narrowed repaint with column objects at new indexes and every counter one
        //higher. The repaint table's two rows assert the collisions they are built on; this is
        //where a column drawn at another column's position shows up as pixels.
        what: 'after a column was inserted mid-song',
        drive: harness => {
            harness.context.song.addColumns(1, 39)
            harness.push()
        },
    },
    {
        what: 'after a column was removed mid-song',
        drive: harness => {
            harness.context.song.removeColumns(1, 34)
            harness.push()
        },
    },
    parkedAcross('the current layer', harness => {
        harness.context.props.currentLayer = 1
    }),
    parkedAcross('the instrument roster', harness => {
        const song = harness.context.song
        song.setInstrument(1, song.instruments[1].set({visible: false}))
    }),
    parkedAcross('the breakpoints', harness => {
        //45 is inside the window that comes back and is not the column the return edits
        harness.context.song.toggleBreakpoint(45)
    }),
    parkedAcross('the tools selection', harness => {
        harness.context.props.selectedColumns = [44, 45, 46]
    }),
    parkedAcross('the bar grouping', harness => {
        harness.context.props.beatMarks = 4
    }),
    {
        //THE MUTUAL EXCLUSION, against the whole scene rather than against either mark separately:
        //expectedScene in this mode expects the playhead visible and NO column carrying standard[2],
        //and it is built from the song and the props alone. One row is enough for the resting scene
        //- the other rows differ from this one in how the renderer was DRIVEN there, which the mode
        //does not change.
        what: 'as mounted, with smooth scrolling on',
        smoothScroll: true,
        drive: () => {},
    },
    {
        //THE BOTH-AT-ONCE CASE, and the only scenario in this file that builds a tools selection.
        //The selection covers the column the playhead is on, so this is where R1's precedence
        //decision is written down: with no selected overlay to win, that column takes the tools
        //overlay (standard[3] at 0.4) and the line crosses it.
        what: 'with a tools selection covering the playhead, with smooth scrolling on',
        smoothScroll: true,
        drive: harness => {
            harness.context.props.selectedColumns = [36, 37, 38, 39, 40, 41]
            expect(harness.context.props.selectedColumns).toContain(harness.context.song.selected)
            harness.push()
        },
    },
]

describe('the painted scene is what the drawing rules say it is', () => {
    for (const testCase of WINDOWS) {
        it(testCase.what, async () => {
            const context = makeContext()
            context.props.smoothScroll = testCase.smoothScroll ?? false
            const harness = await mount(context)
            try {
                testCase.drive(harness)
                const painted = harness.paintedScene()
                //non-vacuous: expectedScene is built from the song and the props alone, so an empty
                //or truncated reading fails against it rather than passing quietly
                expect(painted).toEqual(expectedScene(harness.context, harness.geometry()))
            } finally {
                harness.destroy()
            }
        })
    }
})

/**
 * ADR-0004, stated INDEPENDENTLY of the helper the renderer places with.
 *
 * The table above compares the scene against computeGridRowCellMarks/computeGridStrandedMarks, so
 * a defect inside either is followed rather than caught - the header says so. This states the rows
 * the other way round, from game.json's two positionally-paired lists: row N of the Song Grid holds
 * Note Id CANONICAL_NOTE_IDS[N] and draws at COMPOSER_NOTE_POSITIONS[N]. A canvas that went back to
 * placing by the track's own instrument button fails here even if both helpers agreed with it.
 */
describe('the canvas places every note at its Note Id row, on every track', () => {
    /** Where a Note Id's sprite belongs, by game.json alone. */
    function rowY(id: number, geometry: Geometry): number {
        const row = CANONICAL_NOTE_IDS.indexOf(id)
        expect(row).not.toBe(-1)
        return (COMPOSER_NOTE_POSITIONS[row] * geometry.height) / NOTES_PER_COLUMN
    }

    it('a sub-grid track and a full-size track put one id on ONE row, and a stranded id dims on its own', async () => {
        const {instrument, playableId, ownButton, strandedId} = subGridPair()
        //NON-VACUOUS, and the reason this test exists: the two placement rules DISAGREE about this
        //id. Before ADR-0004 the sub-grid track drew it at its own button's row, which is a
        //different y - so every expectation below held only for the full-size track.
        expect(COMPOSER_NOTE_POSITIONS[ownButton]).not.toBe(
            COMPOSER_NOTE_POSITIONS[CANONICAL_NOTE_IDS.indexOf(playableId)]
        )
        const context = makeContext()
        //track 0 full-size (and the current layer), track 1 the sub-grid instrument. A song of its
        //own rather than makeSong's, so each column below carries only the notes under test.
        const song = new ComposedSong('canonical placement', [INSTRUMENTS[0], instrument])
        song.selected = SELECTED
        //each track stores the number ITS instrument enters that grid row at (ADR-0007)
        song.addNoteAt(SELECTED - 2, 0, numberOn(INSTRUMENTS[0], playableId))
        song.addNoteAt(SELECTED - 1, 1, numberOn(instrument, playableId))
        song.addNoteAt(SELECTED, 0, numberOn(INSTRUMENTS[0], playableId))
        song.addNoteAt(SELECTED, 1, numberOn(instrument, playableId))
        song.addNoteAt(SELECTED + 1, 1, numberOn(instrument, strandedId))
        context.song = song
        const harness = await mount(context)
        try {
            const geometry = harness.geometry()
            const columns = harness.paintedScene().notes.columns
            const notesAt = (index: number): PaintedSpriteData[] => {
                const column = columns.find(painted => painted.index === index)
                if (!column) throw new Error(`column ${index} is not drawn`)
                return column.notes
            }
            const y = rowY(playableId, geometry)
            //the current track's block alone, and the second track's circle in Track Colour 1
            const block = `notes[${notePictureKey(withBlock(NO_MARKS), 0)}]`
            const circle = `notes[${notePictureKey(withMark(NO_MARKS, 2, 1), 0)}]`
            //the full-size track, where own button and canonical row agree - the row both rules give
            expect(notesAt(SELECTED - 2)).toEqual([{texture: block, x: 0, y, alpha: 1}])
            //...and the SAME y from the sub-grid track, whose own button says otherwise: the circle
            //icon of a visible track that is not the current layer
            expect(notesAt(SELECTED - 1)).toEqual([{texture: circle, x: 0, y, alpha: 1}])
            //both tracks in one column: ONE sprite, carrying both marks. Two sprites here would be
            //the two coordinate systems the ADR collapsed, still on screen
            expect(notesAt(SELECTED)).toEqual([
                {texture: `notes[${notePictureKey(withMark(withBlock(NO_MARKS), 2, 1), 0)}]`, x: 0, y, alpha: 1},
            ])
            //an id the sub-grid instrument cannot play: drawn at the row the ID owns, dimmed
            expect(notesAt(SELECTED + 1)).toEqual([
                {texture: circle, x: 0, y: rowY(strandedId, geometry), alpha: 0.45},
            ])
            //a stranded id no longer lands on a row a healthy note of the same track could take
            expect(rowY(strandedId, geometry)).not.toBe(y)
        } finally {
            harness.destroy()
        }
    })

    it('a span tail starts on the same row its note sprite does', async () => {
        const {instrument, playableId} = subGridPair()
        const context = makeContext()
        const song = new ComposedSong('canonical tails', [INSTRUMENTS[0], instrument])
        song.selected = SELECTED
        //on the sub-grid track, where a tail placed by own button would part company with its head
        song.addNoteAt(SELECTED, 1, numberOn(instrument, playableId), 3)
        context.song = song
        const harness = await mount(context)
        try {
            const geometry = harness.geometry()
            const rowHeight = geometry.rowHeight
            const tailHeight = Math.max(2, rowHeight * 0.22)
            const columns = harness.paintedScene().notes.columns
            const head = columns.find(painted => painted.index === SELECTED)!.notes[0]
            //the tail is centred in the row its head sits at the top of
            const tailY = head.y + (rowHeight - tailHeight) / 2
            for (const index of [SELECTED, SELECTED + 1, SELECTED + 2]) {
                const ops = columns.find(painted => painted.index === index)!.tails.ops
                //a stub over the right 45% in the column the note starts in, full width after
                const x = index === SELECTED ? geometry.columnWidth * 0.55 : 0
                expect(ops[0]).toEqual(['rect', x, tailY, geometry.columnWidth - x, tailHeight])
            }
        } finally {
            harness.destroy()
        }
    })
})

/**
 * ADR-0007 PHASE D, the half the scene table cannot state on its own.
 *
 * The table compares the painted texture against `notePictureKey`, so it would follow the production
 * key straight into a variant that drew nothing at all. These rows say the other two things: that
 * the three variants are three DIFFERENT PICTURES (the hint is ink on the canvas, not a second name
 * for the same icon), and that a note which stops being off-scale stops carrying it - the end of the
 * un-strand flow, on the surface the user watches.
 */
describe('an off-scale note draws the accidental hint into its own icon', () => {
    /**
     * The draw ops behind the plain / sharp / flat pictures of one cell's marks, asked of the cache,
     * which bakes the ones this song has not needed yet.
     */
    function variants(harness: Harness, marks: number): {plain: unknown[], sharp: unknown[], flat: unknown[]} {
        const cache = harness.currentCache()
        const at = (accidental: -1 | 0 | 1) => {
            const texture = cache.notePicture(marks, accidental) as unknown as {ops: unknown[]} | null
            if (!texture) throw new Error(`the cache gave no ${notePictureKey(marks, accidental)} picture`)
            return texture.ops
        }
        return {plain: at(0), sharp: at(1), flat: at(-1)}
    }

    it('the sharp and the flat variant each draw MORE than the plain icon, and differ from each other', async () => {
        const harness = await mount()
        try {
            //the current layer's block - the picture nearly every drawn note takes
            const {plain, sharp, flat} = variants(harness, withBlock(NO_MARKS))
            //the glyph goes ON TOP, so each variant opens with every op the plain icon has
            expect(sharp.slice(0, plain.length)).toEqual(plain)
            expect(flat.slice(0, plain.length)).toEqual(plain)
            expect(sharp.length).toBeGreaterThan(plain.length)
            expect(flat.length).toBeGreaterThan(plain.length)
            //...and the two hints are not the same picture, which is what makes the SIGN readable
            expect(sharp).not.toEqual(flat)
        } finally {
            harness.destroy()
        }
    })

    it('draws the hint in the theme\'s own readable ink for the layer colour it sits on', async () => {
        //BOTH THEMES, without mounting two: the canvas takes its colours from the theme, and the
        //ink here is whatever ThemeProvider says is readable over `composer_main_layer` - so a
        //light theme and a dark one get opposite glyph colours from this one expression, and
        //neither can come out as the fill the glyph is drawn over.
        const harness = await mount()
        try {
            const {plain, sharp} = variants(harness, withBlock(NO_MARKS))
            const glyph = sharp.slice(plain.length)
            const strokes = glyph.filter(op => Array.isArray(op) && op[0] === 'stroke')
            expect(strokes.length).toBeGreaterThan(0)
            const ink = (strokes[0] as [string, {color: number}])[1].color
            expect(ink).not.toBe(ThemeProvider.get('composer_main_layer').rgbNumber())
            expect(ink).toBe(
                ThemeProvider
                    .getTextColorFromBackground(ThemeProvider.get('composer_main_layer'))
                    .rgbNumber()
            )
        } finally {
            harness.destroy()
        }
    })

    it('an off-scale note is one sprite, on the nearest row, dimmed and marked', async () => {
        const {instrument, number, row} = offScalePair(1)
        const context = makeContext()
        const song = new ComposedSong('off-scale', [instrument])
        song.selected = SELECTED
        song.addNoteAt(SELECTED, 0, number)
        context.song = song
        const harness = await mount(context)
        try {
            const geometry = harness.geometry()
            const notes = harness.paintedScene().notes.columns
                .find(column => column.index === SELECTED)!.notes
            //ONE sprite: the hint rides the note's own icon, so an off-scale note costs the canvas
            //nothing a voiced one does not
            expect(notes).toEqual([{
                texture: `notes[${notePictureKey(withBlock(NO_MARKS), 1)}]`,
                x: 0,
                y: (COMPOSER_NOTE_POSITIONS[row] * geometry.height) / NOTES_PER_COLUMN,
                alpha: 0.45,
            }])
        } finally {
            harness.destroy()
        }
    })

    it.runIf(INSTRUMENTS.some(name =>
        INSTRUMENTS_DATA[name].notes.some(note => note.pitched && note.sounding !== note.nominal)
    ))('an instrument swap that UN-STRANDS the note takes the hint off it', async () => {
        //THE UN-STRAND FLOW, END TO END ON THE CANVAS, and the composer smoke pass in miniature:
        //a tuned instrument's Sounding Pitch stored on an untuned track is off-scale there - drawn
        //on its nearest row, dimmed, marked. Swapping the track to the instrument that owns that
        //pitch passes the number through untouched and gives it a button, so the same note becomes
        //an ordinary voiced one on the row that button's nominal id prints.
        const tuned = INSTRUMENTS.find(name =>
            INSTRUMENTS_DATA[name].notes.some(note => note.pitched && note.sounding !== note.nominal))!
        const reflavored = INSTRUMENTS_DATA[tuned].notes.find(note =>
            note.pitched && note.sounding !== note.nominal && !CANONICAL_NOTE_IDS.includes(note.sounding))
        if (!reflavored) return
        const host = INSTRUMENTS.find(name => numberToButton(name, 'C', reflavored.sounding) === -1)!
        const before = gridRowForNumber(host, 'C', reflavored.sounding)
        expect(before.stranded).toBe(true)
        expect(before.accidental).not.toBe(0)

        const context = makeContext()
        const song = new ComposedSong('un-strand by swap', [host])
        song.selected = SELECTED
        song.addNoteAt(SELECTED, 0, reflavored.sounding)
        context.song = song
        const harness = await mount(context)
        try {
            const geometry = harness.geometry()
            const rowY = (row: number) => (COMPOSER_NOTE_POSITIONS[row] * geometry.height) / NOTES_PER_COLUMN
            const notesAt = () => harness.paintedScene().notes.columns
                .find(column => column.index === SELECTED)!.notes
            expect(notesAt()).toEqual([{
                texture: `notes[${notePictureKey(withBlock(NO_MARKS), before.accidental)}]`,
                x: 0,
                y: rowY(before.row),
                alpha: 0.45,
            }])

            //the swap, exactly as the layer panel makes it: a fresh entry carrying the new name
            song.setInstrument(0, song.instruments[0].clone().set({name: tuned}))
            harness.push()

            //the stored number survived the swap, which is what makes this an un-strand and not a
            //rewrite - and the sprite is now plain, opaque, and on the tuned button's own row
            expect(song.columns[SELECTED].notes[0].id).toBe(reflavored.sounding)
            expect(notesAt()).toEqual([{
                texture: `notes[${notePictureKey(withBlock(NO_MARKS), 0)}]`,
                x: 0,
                y: rowY(CANONICAL_NOTE_IDS.indexOf(reflavored.nominal)),
                alpha: 1,
            }])
        } finally {
            harness.destroy()
        }
    })
})

/**
 * ADR-0031: CELL PICTURES ARE BAKED ON DEMAND, IN EACH MARK'S TRACK COLOUR, AND PREFILLED.
 *
 * A cell's picture is baked the first time a cell asks for it (ComposerCache.notePicture) and kept;
 * the paint of the columns on screen bakes theirs at once, and the renderer's idle prefill walks the
 * rest of the song and bakes what it finds missing, a few pictures a slice. jsdom has no
 * requestIdleCallback, so the prefill runs on its timer fallback here except where a row installs
 * one; every song below is stopped unless the row is about playback, since a playing song with no
 * idle time to read waits for the canvas to rest.
 *
 * What these rows can see of a picture is its key, its identity and the draw ops it was baked from
 * (FakeTexture.ops), which is where its colours are.
 */
describe('cell pictures are baked on demand and prefilled from idle time', () => {
    const PREFILL = COMPOSER_NOTE_PREFILL_CONFIG

    /**
     * Every picture key the Compressed View paints the song's cells with, by the drawing rules the
     * scene table states (expectedWindow), over every column of the song rather than the window.
     */
    function songPictureKeys(song: ComposedSong, currentLayer: number): Set<number> {
        const keys = new Set<number>()
        for (const column of song.columns) {
            const stranded = computeGridStrandedMarks(column.notes, song.instruments, song.pitch)
            for (const [row, marks] of computeGridRowCellMarks(column.notes, currentLayer, song.instruments, song.pitch)) {
                if (marks !== NO_MARKS) keys.add(notePictureKey(marks, stranded.get(row) ?? 0))
            }
        }
        return keys
    }

    /** How many of `keys` the renderer's current cache does not hold. */
    function missing(harness: Harness, keys: Set<number>): number {
        const cache = harness.currentCache()
        let count = 0
        for (const key of keys) if (!cache.holdsNotePicture(key)) count++
        return count
    }

    /** Runs the prefill's slices until it queues no more. */
    async function settlePrefill(harness: Harness) {
        for (let slice = 0; slice < 2000; slice++) {
            if (harness.renderer['notePrefillSchedule'] === null) return
            await vi.advanceTimersByTimeAsync(PREFILL.fallbackDelayMs)
        }
        throw new Error('the prefill never finished')
    }

    /** Records, for every prefill slice from now on, how many pictures it baked. */
    function watchSlices(harness: Harness): number[] {
        const renderer = harness.renderer as unknown as {runNotePrefillSlice: (...args: unknown[]) => void}
        const run = renderer.runNotePrefillSlice
        const baked: number[] = []
        renderer.runNotePrefillSlice = function (this: unknown, ...args: unknown[]) {
            const cache = harness.currentCache()
            const before = cache.notePictures.size
            run.apply(this, args)
            baked.push(cache.notePictures.size - before)
        }
        return baked
    }

    /** The colours a picture's fills and strokes are drawn in, in drawing order. */
    function inks(texture: unknown): number[] {
        const ops = (texture as {ops: unknown[]}).ops as [string, unknown][]
        return ops
            .filter(op => op[0] === 'fill' || op[0] === 'stroke')
            .map(op => (typeof op[1] === 'number' ? op[1] : (op[1] as {color: number}).color))
    }

    /** A stopped makeSong, with one cell off the screen (column 95) that no other cell looks like. */
    function stoppedContext(): Context {
        const context = makeContext()
        context.props.isPlaying = false
        //track 1's note on track 0's row: the block and track 1's mark on one cell, which makeSong's
        //two rows (column % 7 for track 0, column % 5 + 7 for track 1) never put together
        context.song.addNoteAt(95, 1, numberOf(95 % 7, 1))
        return context
    }

    /**
     * Thirty columns past the screen whose cells take fifteen different pictures: every non-empty
     * set of four tracks on one row, the three non-current ones in colours 2, 3 and 4.
     */
    function manyVariantsSong(): ComposedSong {
        const song = new ComposedSong('many variants', [INSTRUMENTS[0], INSTRUMENTS[0], INSTRUMENTS[0], INSTRUMENTS[0]])
        song.selected = SELECTED
        for (let track = 1; track < 4; track++) {
            song.setInstrument(track, song.instruments[track].clone().set({color: track + 1}))
        }
        for (let column = 70; column < 100; column++) {
            const tracks = (column - 70) % 16
            for (let track = 0; track < 4; track++) {
                if (tracks & (1 << track)) song.addNoteAt(column, track, numberOn(INSTRUMENTS[0], idOf(3)))
            }
        }
        return song
    }

    it('bakes a picture the first time a cell asks for it, and hands the same one after', async () => {
        const harness = await mount(stoppedContext())
        try {
            const cache = harness.currentCache()
            //a line in colour 5, which no track of this song is
            const marks = withMark(NO_MARKS, 3, 5)
            const key = notePictureKey(marks, 0)
            expect(cache.holdsNotePicture(key)).toBe(false)
            const size = cache.notePictures.size
            const first = cache.notePicture(marks, 0)
            expect(first).not.toBeNull()
            expect(cache.holdsNotePicture(key)).toBe(true)
            expect(cache.notePictures.size).toBe(size + 1)
            //...and every later ask is that picture, by the marks or by the key, baking nothing
            expect(cache.notePicture(marks, 0)).toBe(first)
            expect(cache.notePictureByKey(key)).toBe(first)
            expect(cache.notePictures.size).toBe(size + 1)
            //every sprite on the canvas holds a picture this cache baked
            for (const column of harness.paintedScene().notes.columns) {
                for (const note of column.notes) expect(note.texture).toMatch(/^notes\[\d+\]$/)
            }
        } finally {
            harness.destroy()
        }
    })

    it('keys an all-colour-1 cell by its marks alone, and draws it in the colours it always had', async () => {
        //a number, and a plain picture's key is its marks: colour 1 of the border, circle and line
        //at bits 1, 5 and 9, the hint above the marks' 13 bits
        expect(notePictureKey(withBlock(NO_MARKS), 0)).toBe(1)
        expect(notePictureKey(withMark(NO_MARKS, 1, 1), 0)).toBe(2)
        expect(notePictureKey(withMark(NO_MARKS, 2, 1), 0)).toBe(32)
        expect(notePictureKey(withMark(NO_MARKS, 3, 1), 0)).toBe(512)
        const all = withMark(withMark(withMark(withBlock(NO_MARKS), 1, 1), 2, 1), 3, 1)
        expect(notePictureKey(all, 0)).toBe(1 + 2 + 32 + 512)
        expect(notePictureKey(all, 1)).toBe(all + (1 << 13))
        expect(notePictureKey(all, -1)).toBe(all + (2 << 13))
        expect(typeof notePictureKey(all, -1)).toBe('number')

        const harness = await mount(stoppedContext())
        try {
            //the block in the main layer colour, then the border, the circle and the line in the
            //secondary layer colour, the line darkened by 0.15: the picture before Track Colours
            const main = ThemeProvider.get('composer_main_layer').rgb().rgbNumber()
            const second = ThemeProvider.get('composer_secondary_layer').rgb().rgbNumber()
            const line = ThemeProvider.get('composer_secondary_layer').darken(0.15).rgb().rgbNumber()
            expect(inks(harness.currentCache().notePicture(all, 0))).toEqual([main, main, second, second, second, line])
            //...which is colour 1 of the palette, as the palette promises
            expect(currentTrackPalette()[0].rgb().rgbNumber()).toBe(second)
        } finally {
            harness.destroy()
        }
    })

    it('draws two cells that differ only in a mark\'s colour as two pictures, each in its own colour', async () => {
        const context = stoppedContext()
        const harness = await mount(context)
        try {
            const palette = currentTrackPalette()
            const cache = harness.currentCache()
            const one = cache.notePicture(withMark(NO_MARKS, 2, 1), 0)
            const three = cache.notePicture(withMark(NO_MARKS, 2, 3), 0)
            expect(three).not.toBe(one)
            //the circle is filled and stroked in its track's colour
            expect(inks(one)).toEqual([palette[0].rgb().rgbNumber(), palette[0].rgb().rgbNumber()])
            expect(inks(three)).toEqual([palette[2].rgb().rgbNumber(), palette[2].rgb().rgbNumber()])
            expect(palette[2].rgb().rgbNumber()).not.toBe(palette[0].rgb().rgbNumber())
            //...and the line's darkening follows its own colour
            expect(inks(cache.notePicture(withMark(NO_MARKS, 3, 3), 0))).toEqual([
                palette[2].darken(0.15).rgb().rgbNumber(),
            ])

            //ON THE CANVAS: track 1 picks colour 3, and every cell it marks takes the colour-3 picture
            const song = context.song
            const icon = song.instruments[1].toNoteIcon() as 1 | 2 | 3
            song.setInstrument(1, song.instruments[1].clone().set({color: 3}))
            harness.push()
            expect(harness.paintedScene()).toEqual(expectedScene(context, harness.geometry()))
            const recoloured = `notes[${notePictureKey(withMark(NO_MARKS, icon, 3), 0)}]`
            const columns = harness.paintedScene().notes.columns
            expect(columns.every(column => column.notes.some(note => note.texture === recoloured))).toBe(true)
        } finally {
            harness.destroy()
        }
    })

    it('bakes no picture ahead of time: a cache holds exactly the pictures its song is painted with', async () => {
        //an empty song needs none, and its cache bakes none
        const empty = makeContext()
        empty.props.isPlaying = false
        empty.song = new ComposedSong('no notes', [INSTRUMENTS[0], INSTRUMENTS[1]])
        empty.song.selected = SELECTED
        const nothing = await mount(empty)
        try {
            await settlePrefill(nothing)
            expect(nothing.currentCache().notePictures.size).toBe(0)
        } finally {
            nothing.destroy()
        }
        //...and a song's cache, once the prefill is done, holds what its cells are painted with:
        //nothing more (the 48 pictures once baked ahead of every build), and nothing less, the cell
        //off the screen included, which only the prefill can have baked
        const context = stoppedContext()
        const harness = await mount(context)
        try {
            await settlePrefill(harness)
            expect(new Set(harness.currentCache().notePictures.keys())).toEqual(songPictureKeys(context.song, 0))
        } finally {
            harness.destroy()
        }
    })

    it('waits while the song plays with no idle time to read, then bakes the rest a few pictures a slice and stops', async () => {
        const context = makeContext()
        context.song = manyVariantsSong()
        const harness = await mount(context)
        try {
            const keys = songPictureKeys(context.song, 0)
            //the screen's pictures are baked by its paint; the fifteen past it are not, and playing
            //on a timer, with no idle time to read, the prefill leaves them for the canvas to rest
            const offScreen = missing(harness, keys)
            expect(offScreen).toBeGreaterThan(2 * PREFILL.maxBakesPerSlice)
            await vi.advanceTimersByTimeAsync(1000)
            expect(missing(harness, keys)).toBe(offScreen)

            const slices = watchSlices(harness)
            context.props.isPlaying = false
            harness.push()
            await settlePrefill(harness)
            expect(missing(harness, keys)).toBe(0)
            //a few a slice, over several slices
            expect(slices.every(baked => baked <= PREFILL.maxBakesPerSlice)).toBe(true)
            expect(slices.filter(baked => baked > 0).length).toBeGreaterThanOrEqual(
                Math.ceil(offScreen / PREFILL.maxBakesPerSlice)
            )
            //...and done: nothing more is queued, however long the canvas rests
            const ran = slices.length
            await vi.advanceTimersByTimeAsync(1000)
            expect(slices.length).toBe(ran)
            expect(harness.currentCache().notePictures.size).toBe(keys.size)
        } finally {
            harness.destroy()
        }
    })

    it('while the song plays, bakes one picture a slice in real idle time, and none without enough of it', async () => {
        //a requestIdleCallback whose idle time the row sets
        let idleLeft = 0
        const idle = (callback: IdleRequestCallback) =>
            window.setTimeout(() => callback({didTimeout: false, timeRemaining: () => idleLeft} as IdleDeadline), 4)
        Object.defineProperty(window, 'requestIdleCallback', {value: idle, configurable: true, writable: true})
        Object.defineProperty(window, 'cancelIdleCallback', {
            value: (id: number) => window.clearTimeout(id),
            configurable: true,
            writable: true,
        })
        const context = makeContext()
        context.song = manyVariantsSong()
        let harness: Harness | null = null
        try {
            harness = await mount(context)
            const keys = songPictureKeys(context.song, 0)
            const offScreen = missing(harness, keys)
            expect(offScreen).toBeGreaterThan(2)
            //less idle time than a playing slice asks for: nothing is baked
            idleLeft = PREFILL.movingMinIdleMs - 1
            await vi.advanceTimersByTimeAsync(500)
            expect(missing(harness, keys)).toBe(offScreen)
            //enough of it: the song still playing, one picture a slice until the song is done
            const slices = watchSlices(harness)
            idleLeft = PREFILL.movingMinIdleMs + 10
            await vi.advanceTimersByTimeAsync(2000)
            expect(missing(harness, keys)).toBe(0)
            expect(slices.every(baked => baked <= 1)).toBe(true)
            expect(slices.filter(baked => baked === 1).length).toBe(offScreen)
        } finally {
            harness?.destroy()
            delete (window as {requestIdleCallback?: unknown}).requestIdleCallback
            delete (window as {cancelIdleCallback?: unknown}).cancelIdleCallback
        }
    })

    it('starts again on a colour pick, a track switch and a cache rebuild', async () => {
        const context = stoppedContext()
        const song = context.song
        const harness = await mount(context)
        try {
            await settlePrefill(harness)
            expect(harness.renderer['notePrefillSchedule']).toBeNull()

            //A COLOUR PICK: the new colour's pictures, the cell off the screen among them
            song.setInstrument(1, song.instruments[1].clone().set({color: 4}))
            harness.push()
            expect(harness.renderer['notePrefillSchedule']).not.toBeNull()
            await settlePrefill(harness)
            expect(missing(harness, songPictureKeys(song, 0))).toBe(0)

            //A TRACK SWITCH: track 1's notes become the block, track 0's take its icon
            context.props.currentLayer = 1
            harness.push()
            expect(harness.renderer['notePrefillSchedule']).not.toBeNull()
            await settlePrefill(harness)
            expect(missing(harness, songPictureKeys(song, 1))).toBe(0)

            //A CACHE REBUILD: the new cache holds none of them, the screen's are baked by its paint
            //and the rest by the prefill; the old one answers nothing from the moment it is replaced
            const old = harness.currentCache()
            await harness.resize({width: 1600, height: 900})
            const rebuilt = harness.currentCache()
            expect(rebuilt).not.toBe(old)
            expect(old.notePicture(withBlock(NO_MARKS), 0)).toBeNull()
            expect(old.holdsNotePicture(notePictureKey(withBlock(NO_MARKS), 0))).toBe(false)
            await settlePrefill(harness)
            expect(new Set(rebuilt.notePictures.keys())).toEqual(songPictureKeys(song, 1))
        } finally {
            harness.destroy()
        }
    })

    it('bakes nothing while the page is hidden, and the cell shows once the page is', async () => {
        const context = stoppedContext()
        const song = context.song
        const harness = await mount(context)
        const setVisibility = (state: 'hidden' | 'visible') => {
            Object.defineProperty(document, 'visibilityState', {value: state, configurable: true})
            document.dispatchEvent(new Event('visibilitychange'))
        }
        try {
            await settlePrefill(harness)
            const cache = harness.currentCache()
            const size = cache.notePictures.size
            setVisibility('hidden')
            //a colour pick while hidden repaints the window, and no picture of the new colour can be
            //baked: those cells are left empty, and the block alone shows
            song.setInstrument(1, song.instruments[1].clone().set({color: 6}))
            harness.push()
            await vi.advanceTimersByTimeAsync(1000)
            expect(cache.notePictures.size).toBe(size)
            expect(cache.notePicture(withMark(NO_MARKS, 2, 6), 0)).toBeNull()
            const block = `notes[${notePictureKey(withBlock(NO_MARKS), 0)}]`
            const hidden = harness.paintedScene().notes.columns
            expect(hidden.every(column => column.notes.every(note => note.texture === block))).toBe(true)

            //shown: the window is painted again with the pictures it lacked, and the prefill bakes
            //the rest of the song
            setVisibility('visible')
            expect(harness.paintedScene()).toEqual(expectedScene(context, harness.geometry()))
            await settlePrefill(harness)
            expect(missing(harness, songPictureKeys(song, 0))).toBe(0)
        } finally {
            //back to jsdom's own answer, which is 'visible'
            delete (document as unknown as {visibilityState?: unknown}).visibilityState
            harness.destroy()
        }
    })

    it('bakes nothing after the context is lost, and the cell shows once the context is back', async () => {
        const context = stoppedContext()
        const song = context.song
        const harness = await mount(context)
        try {
            await settlePrefill(harness)
            const app = pixi.applications.at(-1)!
            const cache = harness.currentCache()
            const size = cache.notePictures.size
            app.canvas.dispatchEvent(new Event('webglcontextlost', {cancelable: true}))
            song.setInstrument(1, song.instruments[1].clone().set({color: 5}))
            harness.push()
            await vi.advanceTimersByTimeAsync(1000)
            expect(cache.notePictures.size).toBe(size)
            expect(cache.notePicture(withMark(NO_MARKS, 2, 5), 0)).toBeNull()
            expect(harness.renderer['notePrefillSchedule']).toBeNull()

            //restored: the rebuild's cache paints the window with them and prefills the rest
            app.canvas.dispatchEvent(new Event('webglcontextrestored'))
            await vi.advanceTimersByTimeAsync(180)
            expect(harness.currentCache()).not.toBe(cache)
            expect(harness.paintedScene()).toEqual(expectedScene(context, harness.geometry()))
            await settlePrefill(harness)
            expect(missing(harness, songPictureKeys(song, 0))).toBe(0)
        } finally {
            harness.destroy()
        }
    })

    it('leaves nothing behind when the renderer is destroyed, a prefill running or not', async () => {
        const context = stoppedContext()
        const harness = await mount(context)
        const cache = harness.currentCache()
        const pictures = [...cache.notePictures.values()]
        expect(pictures.length).toBeGreaterThan(0)
        const destroyed = pictures.map(picture => vi.spyOn(picture, 'destroy'))
        //a prefill with work left: a colour pick no picture is baked for yet
        context.song.setInstrument(1, context.song.instruments[1].clone().set({color: 2}))
        harness.push()
        expect(harness.renderer['notePrefillSchedule']).not.toBeNull()
        const slices = watchSlices(harness)
        harness.destroy()
        for (const spy of destroyed) expect(spy).toHaveBeenCalled()
        expect(cache.notePictures.size).toBe(0)
        expect(cache.notePicture(withBlock(NO_MARKS), 0)).toBeNull()
        expect(harness.renderer['notePrefill']).toBeNull()
        expect(harness.renderer['notePrefillSchedule']).toBeNull()
        //...and no slice runs after it
        await vi.advanceTimersByTimeAsync(1000)
        expect(slices).toEqual([])
        expect(cache.notePictures.size).toBe(0)
    })
})

/**
 * The claims the tables above cannot make on their own.
 */
describe('span tails are found by a bounded backward scan, exactly', () => {
    /** Which drawn columns have any tail bar, by column index. */
    function columnsWithTails(harness: Harness): number[] {
        return harness
            .paintedScene()
            .notes.columns.filter(column => column.tails.ops.length > 0)
            .map(column => column.index)
    }

    it('the last column a MAXIMUM-length span covers still draws its bar', async () => {
        const harness = await mount()
        try {
            //the bound is `index - maxSpan + 1`, and it has to be exactly that. A note whose span is
            //the song's longest and whose LAST covered column is the one being painted starts at
            //precisely that bound, so one column tighter drops the final bar of every
            //maximum-length span - the conservative direction, which draws too little rather than
            //too much and therefore looks like nothing at all.
            //(numberOf(12, 1) is a Note Number makeSong never uses, so nothing truncates the span; 8 becomes
            //the longest span in the song, over makeSong's 3.)
            harness.context.song.addNoteAt(30, 1, numberOf(12, 1), 8)
            harness.push()
            //30 + 8 - 1 = 37 is the last column the span covers, and 30 is exactly `37 - 8 + 1`
            expect(columnsWithTails(harness)).toContain(37)
            //...and the bound does not reach past the span either: nothing covers 38
            expect(columnsWithTails(harness)).not.toContain(38)
        } finally {
            harness.destroy()
        }
    })

    it('the bound follows the SONG, not just its version: a swap to an equally versioned song', async () => {
        const harness = await mount()
        try {
            harness.push()
            //the maxSpan cache is keyed on (columns identity, structureVersion), the same pair and
            //for the same reason as update()'s diff. Dropping the VERSION half is caught by the
            //content part's 'with a span grown after it was first painted' scenario among others;
            //this is the other half - two songs really can sit at the same version, and a cache that
            //only compared versions would keep the previous song's bound (3) and drop every bar of
            //the 90-column span below.
            const longer = makeEquallyVersionedLongSpanSong()
            expect(longer.structureVersion).toBe(harness.context.song.structureVersion)
            harness.context.song = longer
            harness.push()
            expect(columnsWithTails(harness)).toEqual(harness.attachedColumns())
        } finally {
            harness.destroy()
        }
    })

    it('shortening a span clears the bars it used to draw', async () => {
        const harness = await mount()
        try {
            harness.context.song.setNoteSpan(32, 0, numberOf(32 % 7, 0), 6)
            harness.push()
            expect(columnsWithTails(harness)).toContain(36)
            harness.context.song.setNoteSpan(32, 0, numberOf(32 % 7, 0), 1)
            harness.push()
            expect(columnsWithTails(harness)).not.toContain(36)
        } finally {
            harness.destroy()
        }
    })
})

describe('the pooled column views', () => {
    it('a steady-state playback tick constructs and destroys nothing', async () => {
        const harness = await mount()
        try {
            //warm the pool past the point where any view still has to grow its note-sprite array.
            //The pool makes its whole ring - about twice the window - at its first paint, and a view
            //first painted is one that may grow, so the warm-up walks the window back by its own
            //width and then forward past where it began: the columns it draws on the way are more
            //than the ring has places, so every view has been painted
            for (let tick = 0; tick < 26; tick++) {
                harness.context.song.selected -= 1
                harness.push()
            }
            const lowest = harness.drawnColumns()[0]
            for (let tick = 0; tick < 46; tick++) {
                harness.context.song.selected += 1
                harness.push()
            }
            const highest = harness.drawnColumns()[harness.windowSize() - 1]
            expect(harness.poolSize()).toBeLessThanOrEqual(highest - lowest + 1)
            counters.reset()
            //THE WITNESS: every measured tick has to actually paint. Without it this test passes
            //when the renderer paints nothing at all - no cache, a hidden stage, an empty window -
            //because zero constructions is exactly what doing nothing produces.
            const ticks = 25
            for (let tick = 0; tick < ticks; tick++) {
                harness.context.song.selected += 1
                //one column leaves the window and one enters, and the entering one - the last of
                //the drawn range, since the step is forward and the window is nowhere near the end
                //of the song - is the one painted
                const drawn = harness.drawnColumns()
                expect(harness.push()).toEqual({
                    renders: 1,
                    columnPaints: 1,
                    paintedColumns: [drawn[drawn.length - 1]],
                    timelineRebuilds: 0,
                    viewsCreated: 0,
                    viewsDestroyed: 0,
                })
            }
            expect(counters.constructed).toEqual({containers: 0, sprites: 0, graphics: 0, texts: 0, meshes: 0})
            expect(counters.destroyed).toEqual({containers: 0, sprites: 0, graphics: 0, texts: 0, meshes: 0})
            //...and what it painted over those 25 ticks is still the whole scene, correctly
            expect(harness.paintedScene()).toEqual(expectedScene(harness.context, harness.geometry()))
        } finally {
            harness.destroy()
        }
    })

    it('hold a fixed child layout, in the order pixi draws them', async () => {
        const harness = await mount()
        try {
            harness.push()
            for (const kinds of harness.columnChildKinds()) {
                //background, selection overlay and breakpoint marker, then one tail Graphics, then
                //the note sprites - parked ones included, which is what separates this from the
                //same destructuring in describeColumn. `zIndex` decides nothing here: pixi only
                //sorts a container's children when the PARENT sets sortableChildren, and nothing in
                //this renderer does.
                expect(kinds.slice(0, 4)).toEqual(['sprites', 'sprites', 'sprites', 'graphics'])
                expect(kinds.slice(4).every(kind => kind === 'sprites')).toBe(true)
                expect(kinds.filter(kind => kind === 'graphics')).toHaveLength(1)
            }
        } finally {
            harness.destroy()
        }
    })

    it('stay in ascending column order however the window got there', async () => {
        const harness = await mount()
        try {
            //forward, backward and a jump: the pool's paint reaches the same arrangement
            //from every direction, which is what makes the pooled scene graph the tree a full
            //rebuild would have built
            for (const step of [1, 1, -1, -1, -1, 30, -60, 4]) {
                harness.context.song.selected = Math.max(0, harness.context.song.selected + step)
                harness.push()
                const attached = harness.attachedColumns()
                expect(attached).toEqual([...attached].sort((a, b) => a - b))
            }
        } finally {
            harness.destroy()
        }
    })

    it('are thrown away, not reused, when the texture cache is regenerated', async () => {
        const harness = await mount()
        try {
            harness.push()
            const before = harness.currentCache()
            const dropped = harness.push()
            expect(dropped.viewsDestroyed).toBe(0)
            const ring = harness.poolSize()
            counters.reset()
            await harness.resize()
            //every view held textures from the previous ComposerCache, which is destroyed 500ms
            //after the new one is built - a surviving pool would be pointing at destroyed GPU
            //resources. So: destroyed, rebuilt, and repainted from the NEW cache's textures.
            expect(harness.currentCache()).not.toBe(before)
            //the WHOLE RING, drawn and parked: the pool makes it at its first paint and keeps it
            //(OrdinalSlots), so that is what goes with the cache and what the repaint makes again
            expect(counters.destroyed.containers).toBe(ring)
            expect(counters.constructed.containers).toBe(harness.poolSize())
            expect(harness.poolSize()).toBe(ring)
            const textures = harness
                .paintedScene()
                .notes.columns.flatMap(column =>
                    [column.background, column.overlay, column.breakpoint, ...column.notes].flatMap(
                        sprite => (sprite ? [sprite.texture] : [])
                    )
                )
            expect(textures).not.toContain(NOT_IN_THE_CURRENT_CACHE)
            //and the geometry moved with it, so the scene is repainted against the new sizes. This
            //is also what makes the line above mean something: an empty reading contains nothing.
            expect(harness.paintedScene()).toEqual(expectedScene(harness.context, harness.geometry()))
        } finally {
            harness.destroy()
        }
    })

    it('are destroyed on teardown, the parked ones of the ring included', async () => {
        const harness = await mount()
        try {
            //park most of the window
            harness.context.song.selected += 50
            harness.push()
            counters.reset()
        } finally {
            harness.destroy()
        }
        //the whole pool: the window on screen plus every parked view of the ring
        expect(counters.destroyed.containers).toBeGreaterThanOrEqual(2 * (COLUMNS_PER_CANVAS + 3))
    })
})

/**
 * THE COLUMN POOL KEPT BY INDEX (ComposerRenderer.columnSlots, an OrdinalSlots): a column keeps one
 * view while it is drawn, one entering the window takes the view at its place in the ring and one
 * leaving it parks its view, so crossing a column changes no structure of the notes group - which
 * is what made pixi rebuild that group's instructions once or twice per column crossed when views
 * were added and removed.
 *
 * WHAT IT MUST NOT CHANGE is the order the columns are drawn in, which is ascending index order: a
 * view's sprites can reach past its column's edge, so which of two neighbours is on top is part of
 * the picture. The pool keeps it through its two half-containers, swapped once a generation. These
 * rows read the flattened draw order of the views that draw (drawnViews) after every step of a long
 * run and compare the picture with a freshly mounted renderer's wherever the canvas rests.
 */
/**
 * WHAT A FRAME MAKES, as far as a test can see it: the allocating array methods, the iterators of
 * arrays, maps and sets (a `for...of` over any of them makes one), Object's own list builders, and
 * a Map or Set constructed - each counted from a spy, so a reading is a number of calls. What it
 * cannot see is an object or array LITERAL, which no hook observes; the frame's own reused objects
 * are pinned by identity beside it instead. `read()` is a snapshot to take before and after the call
 * being measured, so that whatever runs between two measurements (an input handler, the harness)
 * counts for nothing.
 */
function allocationSpies() {
    //COUNTED BY HAND rather than with vi.spyOn: the iterators are among what is counted, and a
    //spy's own bookkeeping iterates arrays, which would count itself and recurse. These wrappers
    //take their arguments as a rest parameter and pass them on with Reflect.apply, neither of
    //which runs an iterator.
    const counts: number[] = []
    const restores: (() => void)[] = []
    const count = (target: object, key: PropertyKey) => {
        const descriptor = Object.getOwnPropertyDescriptor(target, key)
        const original: unknown = descriptor?.value
        if (descriptor === undefined || typeof original !== 'function') {
            throw new Error(`nothing to count at ${String(key)}`)
        }
        const slot = counts.length
        counts.push(0)
        Object.defineProperty(target, key, {
            ...descriptor,
            value: function (this: unknown, ...args: unknown[]) {
                counts[slot]++
                return Reflect.apply(original, this, args)
            },
        })
        restores.push(() => Object.defineProperty(target, key, descriptor))
    }
    for (const key of [
        'map', 'flat', 'flatMap', 'concat', 'filter', 'slice', 'splice', 'some', 'find',
        'findIndex', 'forEach', 'reduce', 'sort', 'entries', 'keys', 'values',
    ]) count(Array.prototype, key)
    count(Array.prototype, Symbol.iterator)
    count(Array, 'from')
    for (const key of ['entries', 'keys', 'values', 'forEach']) count(Map.prototype, key)
    count(Map.prototype, Symbol.iterator)
    for (const key of ['entries', 'values', 'forEach']) count(Set.prototype, key)
    count(Set.prototype, Symbol.iterator)
    for (const key of ['keys', 'values', 'entries', 'assign']) count(Object, key)
    let collectionsMade = 0
    const OriginalMap = Map
    const OriginalSet = Set
    class CountingMap<K, V> extends OriginalMap<K, V> {
        constructor(entries?: Iterable<readonly [K, V]> | null) {
            super(entries)
            collectionsMade++
        }
    }
    class CountingSet<T> extends OriginalSet<T> {
        constructor(values?: Iterable<T> | null) {
            super(values)
            collectionsMade++
        }
    }
    vi.stubGlobal('Map', CountingMap)
    vi.stubGlobal('Set', CountingSet)
    return {
        /** Every count, in the order they were set up and then the collections made. */
        read(): number[] {
            const reading: number[] = []
            for (let i = 0; i < counts.length; i++) reading.push(counts[i])
            reading.push(collectionsMade)
            return reading
        },
        restore() {
            for (let i = restores.length - 1; i >= 0; i--) restores[i]()
            vi.stubGlobal('Map', OriginalMap)
            vi.stubGlobal('Set', OriginalSet)
        },
    }
}

/** What changed between two readings of allocationSpies, as a list of zeroes when nothing did. */
function countsBetween(before: number[], after: number[]): number[] {
    const delta: number[] = []
    for (let i = 0; i < after.length; i++) delta.push(after[i] - before[i])
    return delta
}

describe('the column pool kept by index', () => {
    /** The drawn columns, in draw order: ascending, contiguous, and the window at this position. */
    function expectAscending(harness: Harness, atDefaultSize = true) {
        if (!atDefaultSize) {
            //the column width is not the file's own here, so the order is read off the views' x:
            //each one column width right of the one drawn before it
            const xs = drawnViews(harness.notesGroup()).map(view => view.x)
            expect(xs.length).toBeGreaterThan(1)
            const step = xs[1] - xs[0]
            expect(step).toBeGreaterThan(0)
            for (let i = 1; i < xs.length; i++) expect(xs[i] - xs[i - 1]).toBe(step)
            return
        }
        const drawn = harness.attachedColumns()
        expect(drawn.length).toBeGreaterThan(0)
        for (let i = 1; i < drawn.length; i++) expect(drawn[i]).toBe(drawn[i - 1] + 1)
        if (!atDefaultSize) return
        const position = harness.scrollPosition()
        const window: number[] = []
        for (let i = 0; i < harness.context.song.columns.length; i++) {
            if (isColumnVisible(i, position, WINDOW_GEOMETRY)) window.push(i)
        }
        expect(drawn).toEqual(window)
    }

    /** The notes scene a renderer freshly mounted at this state draws, against this one's. */
    async function expectFreshMount(harness: Harness) {
        const reference = await mount(harness.context)
        try {
            expect(harness.paintedScene().notes).toEqual(reference.paintedScene().notes)
        } finally {
            reference.destroy()
        }
    }

    /** Frames for `ms`, the draw order checked after each one. */
    async function framesFor(harness: Harness, ms: number) {
        for (let elapsed = 0; elapsed < ms; elapsed += 16) {
            await vi.advanceTimersByTimeAsync(Math.min(16, ms - elapsed))
            expectAscending(harness)
        }
    }

    /** A gesture settled where it published last: the state catches up, as Composer.svelte's would. */
    function adoptLastPublished(harness: Harness) {
        const last = harness.selectColumnCalls[harness.selectColumnCalls.length - 1]
        if (last !== undefined) harness.context.song.selected = last.index
        harness.push()
    }

    it('is sized from the widest window, and holds a whole ring of views', async () => {
        const harness = await mount()
        try {
            harness.push()
            //windowCapacity: the columns a canvas holds, the bleed either side, and one for the
            //fractional position - and the ring is twice that
            const capacity = Math.ceil(CANVAS_WIDTH / COLUMN_WIDTH) + 2 * 2 + 1
            expect(harness.poolSize()).toBe(2 * capacity)
            //every window this canvas can draw, gliding or not, is narrower than the room
            for (let position = 0; position < 100; position += 0.25) {
                let drawn = 0
                for (let i = 0; i < 100; i++) if (isColumnVisible(i, position, WINDOW_GEOMETRY)) drawn++
                expect(drawn).toBeLessThanOrEqual(capacity)
            }
        } finally {
            harness.destroy()
        }
    })

    it('draws the shown columns in ascending order at every step of a long run, and what a fresh mount draws at every rest', async () => {
        const context = makeContext()
        context.props.smoothScroll = true
        context.props.isPlaying = false
        const harness = await mount(context)
        const previousAccent = ThemeProvider.get('accent').hex()
        try {
            harness.push()
            expectAscending(harness)
            await expectFreshMount(harness)
            const song = harness.context.song
            const props = harness.context.props
            const WHOLE = Math.round(60000 / BPM)

            //PLAYBACK AT AN ORDINARY PACE: a tick per column, on the beat
            props.playbackAnchorGeneration += 1
            props.playbackColumnStartMs = performance.now()
            props.isPlaying = true
            harness.push()
            for (let column = 0; column < 8; column++) {
                await framesFor(harness, WHOLE)
                props.playbackColumnStartMs = performance.now()
                song.selected += 1
                harness.push()
                expectAscending(harness)
            }
            //...AND AT A FAST ONE: a column every 34ms, two frames or fewer each
            for (let column = 0; column < 20; column++) {
                await framesFor(harness, 34)
                props.playbackColumnStartMs = performance.now()
                song.selected += 1
                harness.push()
                expectAscending(harness)
            }
            //stopped mid-glide: the canvas eases home to `selected`
            props.isPlaying = false
            harness.push()
            await framesFor(harness, 400)
            await expectFreshMount(harness)

            //A DRAG BACK AND FORTH, with the frames between the moves
            const middle = CANVAS_WIDTH / 2
            for (const direction of [1, -1]) {
                harness.pressPointerOverNotes(middle)
                for (let move = 1; move <= 12; move++) {
                    harness.movePointerOverNotes(middle + direction * move * 40)
                    await framesFor(harness, 16)
                }
                //held still long enough that the release reads no speed and settles
                await framesFor(harness, 160)
                harness.releasePointerOverNotes(middle + direction * 12 * 40)
                await framesFor(harness, 400)
                adoptLastPublished(harness)
                expectAscending(harness)
                await expectFreshMount(harness)
            }

            //THE WHEEL, both ways
            for (const deltaY of [45, -45]) {
                for (let event = 0; event < 10; event++) {
                    harness.wheelOverNotes(deltaY)
                    await framesFor(harness, 16)
                }
                await framesFor(harness, WHEEL_SETTLE_IDLE_MS + SCROLL_EASE_MS + 200)
                adoptLastPublished(harness)
                expectAscending(harness)
                await expectFreshMount(harness)
            }

            //JUMPS FAR AWAY - a breakpoint, a selection - each way, nothing of the window kept
            for (const selected of [42, 88, 3, 60]) {
                song.selected = selected
                harness.push()
                await framesFor(harness, 300)
                await expectFreshMount(harness)
            }

            //AN EDIT that adds held notes reaching across the window, then takes them away
            song.addNoteAt(57, 0, numberOf(12, 0), 6)
            song.addNoteAt(62, 1, numberOf(12, 1), 4)
            harness.push()
            expectAscending(harness)
            await expectFreshMount(harness)
            song.removeNoteAt(57, 0, numberOf(12, 0))
            song.setNoteSpan(62, 1, numberOf(12, 1), 1)
            harness.push()
            expectAscending(harness)
            await expectFreshMount(harness)

            //A RESIZE to another window and back: the pool is dropped and made for each
            await harness.resize({width: 1400, height: 900})
            expectAscending(harness, false)
            await harness.resize({width: 1920, height: 1080})
            expectAscending(harness)
            await expectFreshMount(harness)

            //A THEME CHANGE, which rebuilds the cache and the pool with it
            ThemeProvider.set('accent', '#123456')
            await vi.advanceTimersByTimeAsync(150)
            expectAscending(harness)
            await expectFreshMount(harness)

            //A RECORDING, which hides the stage and keeps the pool, and repaints it whole after
            props.isRecordingAudio = true
            harness.push()
            song.selected += 5
            harness.push()
            props.isRecordingAudio = false
            harness.push()
            await framesFor(harness, 300)
            await expectFreshMount(harness)
        } finally {
            harness.destroy()
            ThemeProvider.set('accent', previousAccent)
        }
    })

    it('grows by its own reseat when a window is wider than its room, drawing the same picture', async () => {
        const harness = await mount()
        try {
            harness.push()
            const ring = harness.poolSize()
            //a room far narrower than the window: the next paint finds the window too wide
            harness.renderer['columnSlots'].reserve(4)
            counters.reset()
            harness.context.song.selected += 1
            harness.push()
            expect(harness.poolSize()).toBeGreaterThanOrEqual(2 * harness.windowSize())
            //the views of the old ring are handed out again before any is made
            expect(counters.destroyed.containers).toBe(0)
            expect(counters.constructed.containers).toBe(Math.max(0, harness.poolSize() - ring))
            expectAscending(harness)
            expect(harness.paintedScene()).toEqual(expectedScene(harness.context, harness.geometry()))
            //...and a window that moves on keeps its views
            counters.reset()
            harness.context.song.selected += 1
            expect(harness.push()).toMatchObject({columnPaints: 1, viewsCreated: 0, viewsDestroyed: 0})
            expectAscending(harness)
            await expectFreshMount(harness)
        } finally {
            harness.destroy()
        }
    })

    it('changes no structure of the notes group while it glides, but the generation swap', async () => {
        const context = makeContext()
        context.props.smoothScroll = true
        context.props.isPlaying = false
        //WHAT A VIEW HANDS FROM ONE COLUMN TO THE NEXT, varied on purpose, so that every child a
        //view parks and shows again is exercised: breakpoint markers on some columns, the tools
        //band's overlay on two, a third note on every fifth, a cut band on one
        const song = context.song
        song.breakpoints = [0, 42, 61, 74]
        for (let column = 0; column < song.columns.length; column += 5) {
            song.addNoteAt(column, 1, numberOf(12, 1))
        }
        context.props.selectedColumns = [66, 67]
        context.props.cutColumns = [83]
        const harness = await mount(context)
        try {
            harness.push()
            const props = harness.context.props
            //every column the glide will draw painted once on the view it will be drawn on, so that
            //no view still grows a note sprite (a view is the place `index mod ring`, whatever came
            //before) - and then back to where the glide starts
            for (let step = 0; step < 26; step++) {
                song.selected -= 1
                harness.push()
            }
            for (let step = 0; step < 66; step++) {
                song.selected += 1
                harness.push()
            }
            song.selected = 40
            harness.push()
            const WHOLE = Math.round(60000 / BPM)
            props.playbackAnchorGeneration += 1
            props.playbackColumnStartMs = performance.now()
            props.isPlaying = true
            harness.push()
            await vi.advanceTimersByTimeAsync(WHOLE)
            const capacity = harness.poolSize() / 2
            const drawnBefore = harness.attachedColumns()
            counters.watched = harness.notesGroup()
            for (let column = 0; column < 40; column++) {
                props.playbackColumnStartMs = performance.now()
                song.selected += 1
                harness.push()
                await vi.advanceTimersByTimeAsync(WHOLE)
            }
            const drawnAfter = harness.attachedColumns()
            //not vacuous: forty columns crossed, the window moved by them
            expect(drawnAfter[0] - drawnBefore[0]).toBe(40)
            const lastBefore = drawnBefore[drawnBefore.length - 1]
            const lastAfter = drawnAfter[drawnAfter.length - 1]
            //the newest generation's half goes on top once every `capacity` columns
            const swaps = Math.floor(lastAfter / capacity) - Math.floor(lastBefore / capacity)
            expect(swaps).toBeGreaterThan(0)
            expect(counters.structure).toEqual({added: 0, removed: 0, swapped: swaps, visibleFlips: 0})
            //...and the picture the views were handed is the right one
            expectAscending(harness)
            const scene = harness.paintedScene().notes.columns
            expect(scene.filter(column => column.breakpoint !== null).map(column => column.index))
                .toEqual([61, 74].filter(index => drawnAfter.includes(index)))
            expect(scene.filter(column => column.overlay !== null).map(column => column.index))
                .toEqual([66, 67, 83].filter(index => drawnAfter.includes(index)))
        } finally {
            harness.destroy()
        }
    })

    it('grows every view of the ring to the most note sprites a column has drawn at once, so that its first lap adds no child', async () => {
        const context = makeContext()
        context.props.smoothScroll = true
        context.props.isPlaying = false
        const song = context.song
        song.selected = 10
        //a third note on one column far ahead, past the ring's first lap
        song.addNoteAt(70, 1, numberOf(12, 1))
        const harness = await mount(context)
        try {
            //THE FIRST PAINT, which makes the ring and grows all of it to the window's densest column
            harness.push()
            const props = harness.context.props
            const WHOLE = Math.round(60000 / BPM)
            props.playbackAnchorGeneration += 1
            props.playbackColumnStartMs = performance.now()
            props.isPlaying = true
            harness.push()
            await vi.advanceTimersByTimeAsync(WHOLE)
            counters.watched = harness.notesGroup()
            const addedAt: number[] = []
            //a whole lap of the ring and more: every view is handed a column it never held
            const lap = harness.poolSize() + 10
            for (let column = 0; column < lap; column++) {
                const added = counters.structure.added
                props.playbackColumnStartMs = performance.now()
                song.selected += 1
                harness.push()
                await vi.advanceTimersByTimeAsync(WHOLE)
                if (counters.structure.added !== added) addedAt.push(song.selected)
            }
            //once, when the column with the third note entered, for every view in that one paint
            expect(addedAt).toHaveLength(1)
            expect(counters.structure.added).toBe(harness.poolSize())
            expectAscending(harness)
            props.isPlaying = false
            harness.push()
            await vi.advanceTimersByTimeAsync(400)
            await expectFreshMount(harness)
        } finally {
            harness.destroy()
        }
    })

    it('builds no list, map, set or iterator in a steady frame of a glide, and reuses what it answers in', async () => {
        const context = makeContext()
        context.props.smoothScroll = true
        context.props.isPlaying = false
        const harness = await mount(context)
        try {
            harness.push()
            const song = harness.context.song
            const props = harness.context.props
            const WHOLE = Math.round(60000 / BPM)
            props.playbackAnchorGeneration += 1
            props.playbackColumnStartMs = performance.now()
            props.isPlaying = true
            harness.push()
            for (let column = 0; column < 3; column++) {
                await vi.advanceTimersByTimeAsync(WHOLE)
                props.playbackColumnStartMs = performance.now()
                song.selected += 1
                harness.push()
            }
            //THE FRAMES ARE CALLED HERE, at times inside the column the last tick scheduled, rather
            //than taken off the fake clock, whose own bookkeeping would count among what is read
            const renderer = harness.renderer
            const onFrame: (frameTimeMs: number) => void = renderer['onFrame']
            const start = performance.now()
            const window = renderer['drawnWindow']
            const spies = allocationSpies()
            const steady: number[][] = []
            let crossings = 0
            try {
                for (let frame = 1; frame * 8 < WHOLE; frame++) {
                    const first = window.first
                    const last = window.last
                    const x = harness.notesGroup().x
                    const renders = harness.renders()
                    const before = spies.read()
                    onFrame(start + frame * 8)
                    const made = countsBetween(before, spies.read())
                    //a frame that moved the canvas and rendered it: not vacuous
                    expect(harness.notesGroup().x).not.toBe(x)
                    expect(harness.renders()).toBe(renders + 1)
                    if (window.first === first && window.last === last) steady.push(made)
                    else crossings++
                }
            } finally {
                spies.restore()
            }
            //most frames of a column cross nothing; the ones that do paint a column that entered
            expect(steady.length).toBeGreaterThan(20)
            expect(crossings).toBeLessThanOrEqual(2)
            for (const made of steady) expect(made).toEqual(made.map(() => 0))
            //...and what the frame answers in is the one object every frame writes
            expect(renderer['drawnWindow']).toBe(window)
        } finally {
            harness.destroy()
        }
    })

    it('looks a cell picture it holds up by a number, building no list, map, set or iterator', async () => {
        //WHAT THE PAINT ASKS FOR EACH CELL of a column entering the window (ADR-0031): a picture
        //held already, the case of every steady crossing once its variants are baked. Its key was a
        //string built per painted note; it is a small integer now, and the lookup a map read by it.
        //The pairs are worked out before the spies, by the drawing rules, for the window's columns.
        const context = makeContext()
        const harness = await mount(context)
        try {
            const cache = harness.currentCache()
            const song = context.song
            const marksOf: number[] = []
            const accidentals: (-1 | 0 | 1)[] = []
            for (let index = SELECTED - 5; index <= SELECTED + 5; index++) {
                const column = song.columns[index]
                const stranded = computeGridStrandedMarks(column.notes, song.instruments, song.pitch)
                for (const [row, marks] of computeGridRowCellMarks(column.notes, 0, song.instruments, song.pitch)) {
                    if (marks === NO_MARKS) continue
                    marksOf.push(marks)
                    accidentals.push(stranded.get(row) ?? 0)
                }
            }
            expect(marksOf.length).toBeGreaterThan(0)
            const held = marksOf.map((marks, i) => cache.notePicture(marks, accidentals[i]))
            expect(held.every(texture => texture !== null)).toBe(true)
            const size = cache.notePictures.size
            const spies = allocationSpies()
            let made: number[] = []
            let same = true
            try {
                const before = spies.read()
                for (let i = 0; i < marksOf.length; i++) {
                    if (cache.notePicture(marksOf[i], accidentals[i]) !== held[i]) same = false
                }
                made = countsBetween(before, spies.read())
            } finally {
                spies.restore()
            }
            expect(made).toEqual(made.map(() => 0))
            //...the same picture each time, and nothing baked
            expect(same).toBe(true)
            expect(cache.notePictures.size).toBe(size)
            expect(typeof notePictureKey(marksOf[0], accidentals[0])).toBe('number')
        } finally {
            harness.destroy()
        }
    })

    it('draws the held notes\' tails without touching a Graphics or adding a child as columns with and without tails enter', async () => {
        const context = makeContext()
        context.props.smoothScroll = true
        context.props.isPlaying = false
        //makeSong's spans every eighth column: one tail on three columns in eight, none on the rest
        const song = context.song
        const harness = await mount(context)
        try {
            harness.push()
            const props = harness.context.props
            //the ring warmed as in the glide row above, so no view grows a note sprite
            for (let step = 0; step < 26; step++) {
                song.selected -= 1
                harness.push()
            }
            for (let step = 0; step < 66; step++) {
                song.selected += 1
                harness.push()
            }
            song.selected = 30
            harness.push()
            const glide = async (columns: number) => {
                for (let column = 0; column < columns; column++) {
                    props.playbackColumnStartMs = performance.now()
                    song.selected += 1
                    harness.push()
                    await vi.advanceTimersByTimeAsync(Math.round(60000 / BPM))
                }
            }
            const WHOLE = Math.round(60000 / BPM)
            props.playbackAnchorGeneration += 1
            props.playbackColumnStartMs = performance.now()
            props.isPlaying = true
            harness.push()
            await vi.advanceTimersByTimeAsync(WHOLE)
            counters.watched = harness.notesGroup()
            await glide(20)
            //twenty columns entered, with tails and without, and none touched a Graphics or added a
            //child: no rebuild for any of them
            expect(counters.graphicsRedrawn).toBe(0)
            expect(counters.structure).toMatchObject({added: 0, removed: 0, visibleFlips: 0})
            //not vacuous: the window shows tails, on some columns and not on others
            const tailed = harness.paintedScene().notes.columns.filter(column => column.tails.ops.length > 0)
            expect(tailed.length).toBeGreaterThan(0)
            expect(tailed.length).toBeLessThan(harness.paintedScene().notes.columns.length)
            //...and a held note ahead of the window, which gives column 66 a third note and a second
            //tail beside the one of 64's note: every view grows a note sprite and a tail sprite, all
            //in the one paint that draws them
            song.addNoteAt(66, 0, numberOf(12, 0), 3)
            harness.push()
            const added: number[] = []
            for (let column = 0; column < 10; column++) {
                const before = counters.structure.added
                await glide(1)
                added.push(counters.structure.added - before)
            }
            expect(counters.graphicsRedrawn).toBe(0)
            expect(added.filter(count => count > 0)).toEqual([2 * harness.poolSize()])
            expect(counters.structure).toMatchObject({removed: 0, visibleFlips: 0})
            expect(
                harness.paintedScene().notes.columns.find(column => column.index === 66)?.tails.ops
            ).toHaveLength(4)
            expectAscending(harness)
            props.isPlaying = false
            harness.push()
            await vi.advanceTimersByTimeAsync(400)
            await expectFreshMount(harness)
            //...and cleared off the views it was drawn on when they are handed columns without one:
            //66 to 68 share their places in the ring with the columns a ring's length below, which a
            //jump back hands their views
            const below = 66 - harness.poolSize()
            song.selected = below + 2
            harness.push()
            await vi.advanceTimersByTimeAsync(400)
            expect(harness.attachedColumns()).toEqual(expect.arrayContaining([below, below + 1, below + 2]))
            await expectFreshMount(harness)
        } finally {
            harness.destroy()
        }
    })
})

describe('the drawn window', () => {
    it('is the closed form of isColumnVisible, over the columnsPerCanvas options the setting offers', () => {
        //the renderer derives first/last in closed form instead of filtering the whole song through
        //isColumnVisible on every draw.
        //The list is READ OUT OF THE SETTING rather than copied here: an option added there is
        //covered on the day it is added, which is what lets isColumnVisible's docstring name this
        //test as what keeps the definition and the closed form agreeing.
        const options = ComposerSettings.data.columnsPerCanvas.options
        //...and the value the rest of this file drives the renderer with is one of them, so those
        //rows exercise a configuration the composer can be put into
        expect(options).toContain(COLUMNS_PER_CANVAS)
        const columns = 200
        for (const perCanvas of options) {
            //the same rule computeCanvasSize applies, so the odd options - where columnWidth's
            //rounding leaves the canvas holding a non-integer number of columns - are covered
            const columnWidth = nearestEven(CANVAS_WIDTH / perCanvas)
            const playheadX = CANVAS_WIDTH / 2
            const geometry: ColumnWindowGeometry = {width: CANVAS_WIDTH, columnWidth, playheadX}
            //WINDOW_BLEED_COLUMNS, restated rather than imported, for the same reason the closed
            //form below is restated: a shared constant would move both sides together
            const bleed = 2 * columnWidth
            //FRACTIONAL positions among the integer ones: the window is a function of a gliding
            //scroll now, and every column-counting shortcut that is exact on integers is exactly
            //what stops agreeing halfway between two columns
            for (const position of [0, 0.5, 1, 7, 40, 40.25, 40.5, 99.75, 150, 198, 199]) {
                const low = position - (playheadX + bleed) / columnWidth - 1
                const high = position + (CANVAS_WIDTH + bleed - playheadX) / columnWidth
                const first = Math.max(0, Math.floor(low) + 1)
                const last = Math.min(columns - 1, Math.ceil(high) - 1)
                const closedForm: number[] = []
                for (let i = first; i <= last; i++) closedForm.push(i)
                const definition: number[] = []
                for (let i = 0; i < columns; i++) {
                    if (isColumnVisible(i, position, geometry)) definition.push(i)
                }
                expect(closedForm).toEqual(definition)
            }
        }
    })
})

/**
 * The scroll offset's SECOND statement, and a consequence rather than a restatement.
 *
 * expectedNotesOffset says where the container belongs as a formula, which a draw path that made
 * the same mistake would agree with. This says what the composer has to DO: whatever x the offset
 * puts the selected column at, ComposerRenderer.handleStageUp - which inverts it through
 * columnAtCanvasX, the one helper every pointer path in the class shares - has to read a pointer
 * there as the selected column. The x is taken off the painted scene (the container's offset plus the view's own
 * x) rather than recomputed, so the two meet on the canvas instead of on paper.
 */
describe('the notes scroll offset and the click handler are inverses', () => {
    /** The record for one drawn column, or a failure saying which column was missing. */
    function drawnColumn(scene: PaintedScene, index: number): PaintedColumn {
        const column = scene.notes.columns.find(drawn => drawn.index === index)
        if (!column) throw new Error(`column ${index} is not drawn`)
        return column
    }

    it('a click on the drawn selected column selects nothing, and one column either way selects the neighbour', async () => {
        const harness = await mount()
        try {
            harness.push()
            const {columnWidth} = harness.geometry()
            const selected = harness.context.song.selected
            const scene = harness.paintedScene()
            //canvas coordinates, which is what a pointer event carries: where the container was
            //scrolled to, plus where the view sits inside it
            const middleOfSelected = scene.notes.x + drawnColumn(scene, selected).x + columnWidth / 2

            harness.releasePointerOverNotes(middleOfSelected)
            //a click on the column already selected asks for no move at all
            expect(harness.selectColumnCalls).toEqual([])

            harness.releasePointerOverNotes(middleOfSelected + columnWidth)
            harness.releasePointerOverNotes(middleOfSelected - columnWidth)
            //...and one column either way lands on the neighbour, undefined `ignoreAudio` being
            //what makes a clicked column play
            expect(harness.selectColumnCalls).toEqual([
                {index: selected + 1, ignoreAudio: undefined},
                {index: selected - 1, ignoreAudio: undefined},
            ])
        } finally {
            harness.destroy()
        }
    })
})

/**
 * THE MARGINS WHERE THE SONG HAS RUN OUT. The columns start AT the playhead rather than at the left
 * edge, so the canvas is wider than the strip they occupy wherever the scroll cannot go any further:
 * the left half at position 0, the right half at the last column, and both at once on any song
 * shorter than the screen - which is every song that has just been created. Those margins used to
 * answer no pointer at all, so a finger landing on them did nothing while the wheel over the very
 * same pixels scrolled (that listener is on the canvas ELEMENT and never consulted a hitarea).
 *
 * Stated through the hitarea rather than by emitting at the container, because emitting IS the
 * routed pointer - every other pointer test in this file starts after the decision this one is
 * about. The last row closes the loop by doing both: routed first, then driven.
 */
describe('what the notes stage answers a pointer on', () => {
    /** Advance far enough for several frames of the fake clock's 16ms display to have run. */
    const frame = () => vi.advanceTimersByTimeAsync(64)

    async function mountStopped(prepare?: (song: ComposedSong) => void) {
        const context = makeContext()
        //stopped: a running transport is a second writer of the scroll position, and every row here
        //needs the canvas to still be where `selected` put it when the hitarea is asked
        context.props.isPlaying = false
        prepare?.(context.song)
        const harness = await mount(context)
        harness.push()
        return harness
    }

    /** Where the drawn columns begin and end ON THE CANVAS - the strip the hitarea used to be. */
    function columnStrip(harness: Harness): {left: number, right: number} {
        const {columnWidth} = harness.geometry()
        const left = harness.paintedScene().notes.x
        return {left, right: left + harness.context.song.columns.length * columnWidth}
    }

    it('the empty canvas before the first column, which is the left half of it at position 0', async () => {
        const harness = await mountStopped(song => (song.selected = 0))
        try {
            const strip = columnStrip(harness)
            //the margin exists at all - without this the row below would pass on a canvas that had
            //no empty part to answer for
            expect(strip.left).toBeGreaterThan(0)
            expect(harness.scrollPosition()).toBe(0)
            expect(harness.pointerReachesNotesStage(strip.left / 2)).toBe(true)
            //and the very first pixel of the canvas, since the bound is the canvas and not a margin
            expect(harness.pointerReachesNotesStage(0)).toBe(true)
        } finally {
            harness.destroy()
        }
    })

    it('the empty canvas after the last column, which is the right half of it at the end', async () => {
        const harness = await mountStopped(song => (song.selected = song.columns.length - 1))
        try {
            const {canvasWidth} = harness.geometry()
            const strip = columnStrip(harness)
            expect(strip.right).toBeLessThan(canvasWidth)
            expect(harness.pointerReachesNotesStage((strip.right + canvasWidth) / 2)).toBe(true)
            expect(harness.pointerReachesNotesStage(canvasWidth)).toBe(true)
        } finally {
            harness.destroy()
        }
    })

    it('a song shorter than the screen, which is surrounded by margin at the only position it has', async () => {
        //six columns of a twenty-column canvas: the motivating case, since a song is created long
        //before it is long, and until it fills the screen most of the canvas is margin
        const harness = await mountStopped(song => {
            song.removeColumns(song.columns.length - 6, 6)
            song.selected = 0
        })
        try {
            const {canvasWidth} = harness.geometry()
            const strip = columnStrip(harness)
            expect(harness.context.song.columns).toHaveLength(6)
            expect(strip.right).toBeLessThan(canvasWidth)
            expect(harness.pointerReachesNotesStage(strip.left / 2)).toBe(true)
            expect(harness.pointerReachesNotesStage((strip.right + canvasWidth) / 2)).toBe(true)
        } finally {
            harness.destroy()
        }
    })

    it('the columns themselves, and every height of the canvas', async () => {
        const harness = await mountStopped()
        try {
            const {canvasWidth, height} = harness.geometry()
            const strip = columnStrip(harness)
            //the playhead: this song is far longer than the screen and scrolled to its middle, so
            //the line has a column under it - asserted, since the strip runs off both edges here
            const overAColumn = canvasWidth / 2
            expect(overAColumn).toBeGreaterThan(strip.left)
            expect(overAColumn).toBeLessThan(strip.right)
            expect(harness.pointerReachesNotesStage(overAColumn, 0)).toBe(true)
            expect(harness.pointerReachesNotesStage(overAColumn, height)).toBe(true)
        } finally {
            harness.destroy()
        }
    })

    it('NOT a point off the canvas, while no pointer is down', async () => {
        //THE REASON THE BOUND SURVIVED. pixi registers its pointerup on globalThis rather than on
        //the canvas element, so releasing a button anywhere else in the composer is hit-tested
        //against this container too; answering it would reach handleStageUp as a click and both
        //select and SOUND whichever end column the clamp landed on.
        const harness = await mountStopped()
        try {
            const {canvasWidth, height} = harness.geometry()
            expect(harness.pointerReachesNotesStage(-1)).toBe(false)
            expect(harness.pointerReachesNotesStage(canvasWidth + 1)).toBe(false)
            expect(harness.pointerReachesNotesStage(canvasWidth / 2, -1)).toBe(false)
            expect(harness.pointerReachesNotesStage(canvasWidth / 2, height + 1)).toBe(false)
        } finally {
            harness.destroy()
        }
    })

    it('everything, once a pointer is down, so a drag that leaves the canvas still ends', async () => {
        const harness = await mountStopped()
        try {
            const {canvasWidth, height} = harness.geometry()
            harness.pressPointerOverNotes(canvasWidth / 2)
            expect(harness.pointerReachesNotesStage(-1000)).toBe(true)
            expect(harness.pointerReachesNotesStage(canvasWidth + 1000, height + 1000)).toBe(true)
        } finally {
            harness.destroy()
        }
    })

    it('and a drag begun in the margin scrolls, on the same three handlers a drag over a column uses', async () => {
        const harness = await mountStopped(song => (song.selected = 0))
        try {
            const {columnWidth} = harness.geometry()
            //the press lands where nothing is drawn, which is the whole point of the row
            const start = columnStrip(harness).left / 2
            expect(harness.pointerReachesNotesStage(start)).toBe(true)

            harness.pressPointerOverNotes(start)
            harness.movePointerOverNotes(start - columnWidth * 2)
            await frame()
            //dragging leftwards from a standstill at column 0 pulls the song forwards under the
            //line, exactly as it would have from a press two columns to the right of here
            expect(harness.scrollPosition()).toBe(2)
            expect(harness.selectColumnCalls).toEqual([{index: 2, ignoreAudio: true}])
        } finally {
            harness.destroy()
        }
    })
})

/**
 * WHICH SURFACE A POINTER ON THE MERGED CANVAS REACHES - the regression net for the timeline moving
 * onto the notes canvas, and the thing none of the other pointer helpers in this file can see: they
 * emit straight at a container, which is the shape of a pointer that has ALREADY been routed.
 *
 * There is one EventBoundary now. pixi's hitTestRecursive walks a container's children in REVERSE
 * and returns on the first hit, and the strip is the stage's LAST child (mount() asserts that
 * order), so the strip is asked first and the notes container is reached only when it declined.
 * Every row below is an instance of that one sentence.
 */
describe('which surface a pointer on the merged canvas reaches', () => {
    async function mountStoppedComposer() {
        const context = makeContext()
        //stopped, for the same reason the notes-stage rows above are: a running transport is a
        //second writer of the scroll position
        context.props.isPlaying = false
        const harness = await mount(context)
        harness.push()
        return harness
    }

    it('a point in the notes region reaches the stage and not the strip', async () => {
        const harness = await mountStoppedComposer()
        try {
            const {canvasWidth, height} = harness.geometry()
            const x = canvasWidth / 2
            expect(harness.pointerReachesNotesStage(x, height / 2)).toBe(true)
            expect(harness.pointerReachesTimelineStrip(x, height / 2)).toBe(false)
        } finally {
            harness.destroy()
        }
    })

    it('a point on the strip reaches the strip and NOT the stage, which is what keeps a scrub silent', async () => {
        const harness = await mountStoppedComposer()
        try {
            const {canvasWidth, height, timelinePadding, timelineHeight} = harness.geometry()
            const x = canvasWidth / 2
            const y = height + timelinePadding + timelineHeight / 2
            expect(harness.pointerReachesTimelineStrip(x, y)).toBe(true)
            //THE GUARD: handleStageUp calls selectColumn WITHOUT ignoreAudio, so a release that
            //reached the notes stage as well as the strip would SOUND a column on every scrub
            expect(harness.pointerReachesNotesStage(x, y)).toBe(false)
        } finally {
            harness.destroy()
        }
    })

    it("the notes stage's bound is the notes region, not the canvas", async () => {
        const harness = await mountStoppedComposer()
        try {
            const {canvasWidth, height, canvasHeight} = harness.geometry()
            const x = canvasWidth / 2
            //the last row of the notes region is inside...
            expect(harness.pointerReachesNotesStage(x, height)).toBe(true)
            //...and the first row below it is not, though the CANVAS runs on for another
            //`timelinePadding * 2 + timelineHeight` px
            expect(harness.pointerReachesNotesStage(x, height + 1)).toBe(false)
            expect(canvasHeight).toBeGreaterThan(height + 1)
        } finally {
            harness.destroy()
        }
    })

    it('the reclaimed padding is part of the timeline hit area, with no dead row below it', async () => {
        const harness = await mountStoppedComposer()
        try {
            const {canvasWidth, height, canvasHeight, timelinePadding, timelineHeight} = harness.geometry()
            const x = canvasWidth / 2
            expect(timelinePadding).toBe(0)
            const firstTimelinePixel = height + 0.5
            expect(harness.pointerReachesNotesStage(x, firstTimelinePixel)).toBe(false)
            expect(harness.pointerReachesTimelineStrip(x, firstTimelinePixel)).toBe(true)
            expect(canvasHeight).toBe(height + timelineHeight)
            expect(harness.pointerReachesTimelineStrip(x, canvasHeight - 0.5)).toBe(true)
        } finally {
            harness.destroy()
        }
    })

    it('while a press owns the notes surface the strip answers nothing, anywhere', async () => {
        const harness = await mountStoppedComposer()
        try {
            const {canvasWidth, height, timelinePadding, timelineHeight} = harness.geometry()
            const stripY = height + timelinePadding + timelineHeight / 2
            harness.pressPointerOverNotes(canvasWidth / 2)
            //THE DEFERRAL. The strip is hit-tested BEFORE the notes container, so without it a stage
            //drag whose pointer wanders down into the strip is claimed here and the drag freezes
            //until the pointer comes back up.
            expect(harness.pointerReachesTimelineStrip(canvasWidth / 2, stripY)).toBe(false)
            //...including at the strip's own left edge, which without the deferral would answer.
            //NOT x=0: that is inside the buttons' footprint now and would be declined for the inset
            //reason, so this row would keep passing with the deferral deleted.
            expect(harness.pointerReachesTimelineStrip(TIMELINE_INSET_LEFT + 10, stripY)).toBe(false)
            //...while the stage answers everywhere, which is how a drag that leaves the canvas ends
            expect(harness.pointerReachesNotesStage(canvasWidth / 2, stripY)).toBe(true)
            expect(harness.pointerReachesNotesStage(-1000, -1000)).toBe(true)
        } finally {
            harness.destroy()
        }
    })

    it("the strip's hitarea stops where the buttons begin, at both ends", async () => {
        const harness = await mountStoppedComposer()
        try {
            const {canvasWidth, height, timelinePadding, timelineHeight} = harness.geometry()
            const y = height + timelinePadding + timelineHeight / 2
            //THE CLAIM: a press where a DOM button stands must not ALSO scrub the song. The button
            //itself swallows the press (pixi listens on the canvas element and the button is a DOM
            //sibling over it), but the 3.2px padding/gaps around the buttons fall through to
            //the canvas - and these bounds are what decline them.
            expect(harness.pointerReachesTimelineStrip(TIMELINE_INSET_LEFT - 1, y)).toBe(false)
            expect(harness.pointerReachesTimelineStrip(TIMELINE_INSET_LEFT, y)).toBe(true)
            expect(
                harness.pointerReachesTimelineStrip(canvasWidth - TIMELINE_INSET_RIGHT, y)
            ).toBe(true)
            expect(
                harness.pointerReachesTimelineStrip(canvasWidth - TIMELINE_INSET_RIGHT + 1, y)
            ).toBe(false)
            //...and the notes stage does not pick any of them up either, on its own `y` bound - so
            //those pixels reach no handler at all, which is what pressing the inert
            //`.timeline-wrapper` row did before the two canvases were merged
            for (const x of [
                TIMELINE_INSET_LEFT - 1,
                TIMELINE_INSET_LEFT,
                canvasWidth - TIMELINE_INSET_RIGHT,
                canvasWidth - TIMELINE_INSET_RIGHT + 1,
            ]) {
                expect(harness.pointerReachesNotesStage(x, y)).toBe(false)
            }
        } finally {
            harness.destroy()
        }
    })

    it('the strip is drawn at the inset the buttons occupy', async () => {
        const harness = await mountStoppedComposer()
        try {
            const {canvasWidth, stripWidth} = harness.geometry()
            const {strip, content} = harness.paintedScene().timeline
            //THE BAND IS THE CANVAS' and the STRIP is what the buttons leave. The background rect
            //starts one left inset BEFORE the container's origin and runs the whole canvas, so the
            //band has no gaps under the three buttons; everything else here is strip-local.
            const background = content[0]
            expect(background.kind).toBe('graphics')
            const rect = background.ops.find(
                (op): op is [string, number, number, number, number] =>
                    Array.isArray(op) && op[0] === 'rect'
            )
            expect(strip.x).toBe(TIMELINE_INSET_LEFT)
            expect(rect?.[1]).toBe(-TIMELINE_INSET_LEFT)
            expect(rect?.[3]).toBe(canvasWidth)
            expect(stripWidth).toBe(canvasWidth - TIMELINE_INSET_LEFT - TIMELINE_INSET_RIGHT)
            //...AS A LITERAL, not only as the imported constants. Every other assertion in this file
            //is written in terms of TIMELINE_INSET_LEFT/RIGHT, which makes them all invariant under
            //the two being SWAPPED - a swap that would draw the strip from 41.6, underneath both
            //left-hand buttons, and leave 80px of dead canvas at the right where one button stands.
            //80 is the left band because two buttons stand there and one stands at the right.
            expect(strip.x).toBe(80)
            //toBeCloseTo and not toBe: 41.6 is not representable, so the subtraction lands a few
            //ulps off it. 10 decimals is far tighter than any real drift and far looser than that.
            expect(canvasWidth - stripWidth - strip.x).toBeCloseTo(41.6, 10)
            //121.6px = 3 x 2.2rem of button + 5 x 0.2rem, from the controls' two horizontal padding
            //edges and its gaps: three spacers around the left pair, two around the right button.
            expect(TIMELINE_INSET_LEFT + TIMELINE_INSET_RIGHT).toBe(121.6)
        } finally {
            harness.destroy()
        }
    })

    it("the viewport outline is clipped to the strip, so it cannot reach into the buttons' bands", async () => {
        const harness = await mountStoppedComposer()
        try {
            const {stripWidth, timelineHeight} = harness.geometry()
            //THE CLAIM: timelineViewport()'s x is `stripColumnWidth * (scrollPosition -
            //playheadX / columnWidth)`, which is NEGATIVE for the first half-canvas of columns of
            //every song - the state a freshly created one opens in - and runs past stripWidth at the
            //other end. Nothing else on the strip is masked, so before the strip was inset that
            //overflow ran off the edge of the canvas; now it would run into the two bands the DOM
            //buttons stand on and show through the 3.2px of bare canvas beside each button.
            const clip = harness.viewportClip()
            expect(clip.clipsTheOutline).toBe(true)
            //the strip's own rectangular shape, matching the background bar
            expect(clip.ops[0]).toEqual(['rect', 0, 0, stripWidth, timelineHeight])
            //WHAT THIS CANNOT SEE: that pixi then stencils anything. jsdom has no GPU, and the fakes
            //record the mask rather than applying it - so this pins the wiring and the shape, and
            //the clipping itself rests on pixi's own StencilMask.
        } finally {
            harness.destroy()
        }
    })

    it('while a timeline drag runs the strip answers everything, anywhere', async () => {
        const harness = await mountStoppedComposer()
        try {
            const {canvasWidth, height} = harness.geometry()
            harness.pressPointerOverTimeline(canvasWidth / 2)
            expect(harness.pointerReachesTimelineStrip(-1000, -1000)).toBe(true)
            expect(harness.pointerReachesTimelineStrip(canvasWidth + 1000, height / 2)).toBe(true)
            //...and the notes stage is kept out of it by the CHILD ORDER rather than by a clause of
            //its own: pixi walks the stage's children in reverse and returns on the first hit, the
            //strip is the last child (mount() states it), so this container is never asked while
            //the line above answers. A mirror guard in testStageHitarea would be unreachable code.
            harness.releasePointerOverTimeline(canvasWidth / 2)
        } finally {
            harness.destroy()
        }
    })
})

/**
 * A SECOND CONCURRENT POINTER, which merging the two canvases made reachable for the first time.
 *
 * While the timeline had a canvas of its own the two surfaces had an EventBoundary each, and pixi
 * registers pointerdown on the canvas ELEMENT (node_modules/pixi.js/lib/events/EventSystem.mjs -
 * pointerdown/touchstart on domElement; only pointermove and pointerup are global), so a press on
 * one canvas could not be delivered to the other's containers at all. One canvas is one boundary,
 * and the two ownership guards the merge added are both stated over a hit-tested POINT - `contains`
 * is handed no pointerId - so each of them routes a second press exactly as if it were the first
 * one's continuation:
 *
 *  - a running scrub makes the strip answer the WHOLE canvas, so a press on the note grid was
 *    routed to handleTimelineDown and teleported the scrub to it - measured at 93 columns;
 *  - a held stage press makes the strip DECLINE everything, so a press meant for the strip was
 *    routed to handleStageDown and overwrote the live drag's anchor - measured at 7 columns
 *    backwards for a 10px forward nudge.
 *
 * The guards that reject it therefore live in the handlers, keyed on pointerId, and these rows are
 * what pin them. A second pointer is ordinary on a phone (a second thumb) and ordinary on a desktop
 * too: pixi dispatches a pointerdown per mouse BUTTON, so a right-click during a left-button drag
 * is one.
 */
describe('a second concurrent pointer cannot corrupt the gesture already running', () => {
    async function mountStoppedGliding() {
        const context = makeContext()
        //stopped, so the scroll position has exactly one writer - the gesture under test
        context.props.isPlaying = false
        //continuous rather than column-quantised, so a corrupted anchor shows as itself instead of
        //being rounded back onto the column it should have stayed on
        context.props.smoothScroll = true
        const harness = await mount(context)
        harness.push()
        return harness
    }

    //a drag writes its position into the motion and the FRAME applies it, so nothing below can be
    //read straight after the move that caused it - the same wait the manual-scrolling part uses
    const aFrame = () => vi.advanceTimersByTimeAsync(64)

    it('a press on the note grid does not teleport a running timeline scrub', async () => {
        const harness = await mountStoppedGliding()
        try {
            const {stripWidth, height} = harness.geometry()
            //A scrubs the far right of the STRIP - which stops TIMELINE_INSET_RIGHT short of the
            //canvas' own edge, so `canvasWidth - 10` would be past the end and clamp to the last
            //column for the wrong reason: the last column of the 100-column song
            harness.pressPointerOverTimeline(TIMELINE_INSET_LEFT + stripWidth - 1, PRIMARY_POINTER)
            await aFrame()
            const afterA = harness.scrollPosition()
            expect(harness.selectColumnCalls.at(-1)).toEqual({index: 99, ignoreAudio: true})

            //B goes down in the MIDDLE OF THE NOTE GRID, hundreds of px above the strip. The strip
            //is hit-tested first and answers it, because A's scrub makes it answer everything - so
            //this really is dispatched to the timeline handlers rather than to the notes'.
            expect(harness.pointerReachesTimelineStrip(100, height / 2)).toBe(true)
            harness.pressPointerOverTimeline(100, SECOND_POINTER)
            //...and is ignored: the canvas has not moved and no further column was asked for
            expect(harness.scrollPosition()).toBe(afterA)
            expect(harness.selectColumnCalls.at(-1)).toEqual({index: 99, ignoreAudio: true})

            //B's moves are ignored too, so the scrub is not merely un-teleported but still A's.
            //The frame wait is load-bearing: a move writes into the motion and the FRAME applies
            //it, so a reading taken straight after the move sees the previous frame either way.
            harness.movePointerOverTimeline(140, SECOND_POINTER)
            await aFrame()
            expect(harness.scrollPosition()).toBe(afterA)
            //...and A still owns it: its own move moves the canvas, to the column the strip's
            //midpoint stands for on a song that spans it
            harness.movePointerOverTimeline(TIMELINE_INSET_LEFT + stripWidth / 2, PRIMARY_POINTER)
            await aFrame()
            expect(harness.scrollPosition()).toBeCloseTo(50, 5)
        } finally {
            harness.destroy()
        }
    })

    it("a second pointer's release does not settle the scrub the first is still holding", async () => {
        const harness = await mountStoppedGliding()
        try {
            const {canvasWidth, stripWidth} = harness.geometry()
            //the strip's own midpoint and quarter, in canvas coordinates - the fractions of the
            //SONG they stand for are what the assertions below read
            const stripHalf = TIMELINE_INSET_LEFT + stripWidth / 2
            const stripQuarter = TIMELINE_INSET_LEFT + stripWidth / 4
            harness.pressPointerOverTimeline(stripHalf, PRIMARY_POINTER)
            harness.releasePointerOverTimeline(canvasWidth - 10, SECOND_POINTER)
            //STILL DRAGGING: A's next move is still applied, which it would not be if B's release
            //had taken the motion out of `dragging` - handleTimelineSlide returns when it has
            harness.movePointerOverTimeline(stripQuarter, PRIMARY_POINTER)
            await aFrame()
            expect(harness.scrollPosition()).toBeCloseTo(25, 5)
            //...and the same through the WINDOW listener, which hears every pointer on the page and
            //would otherwise undo the guard the pixi handlers apply
            harness.releasePointerOutsideTheCanvas(SECOND_POINTER)
            harness.movePointerOverTimeline(stripHalf, PRIMARY_POINTER)
            await aFrame()
            expect(harness.scrollPosition()).toBeCloseTo(50, 5)
        } finally {
            harness.destroy()
        }
    })

    it('a press meant for the strip does not re-anchor a running stage drag', async () => {
        const harness = await mountStoppedGliding()
        try {
            const {columnWidth, height, timelinePadding, timelineHeight} = harness.geometry()
            //A drags the notes region 100px to the left: 100 / columnWidth columns forward
            harness.pressPointerOverNotes(800, PRIMARY_POINTER)
            harness.movePointerOverNotes(700, PRIMARY_POINTER)
            await aFrame()
            expect(harness.scrollPosition()).toBeCloseTo(SELECTED + 100 / columnWidth, 5)

            //B taps the mini-timeline. A's press makes the strip decline everything, so this is
            //dispatched to the NOTES container - the routing here is the harness's own hit test,
            //not a reading of the source.
            const stripY = height + timelinePadding + timelineHeight / 2
            expect(harness.pointerReachesTimelineStrip(120, stripY)).toBe(false)
            expect(harness.pointerReachesNotesStage(120, stripY)).toBe(true)
            harness.pressPointerOverNotes(120, SECOND_POINTER)

            //A nudges 10px further. Measured against B's x the canvas runs 7 columns BACKWARDS;
            //measured against its own press it moves the 10px it was given.
            harness.movePointerOverNotes(690, PRIMARY_POINTER)
            await aFrame()
            expect(harness.scrollPosition()).toBeCloseTo(SELECTED + 110 / columnWidth, 5)
            //...and B's own moves move nothing at all
            harness.movePointerOverNotes(400, SECOND_POINTER)
            await aFrame()
            expect(harness.scrollPosition()).toBeCloseTo(SELECTED + 110 / columnWidth, 5)
        } finally {
            harness.destroy()
        }
    })

    it("a second pointer's release does not end a stage drag, or sound a column", async () => {
        const harness = await mountStoppedGliding()
        try {
            const {columnWidth} = harness.geometry()
            harness.pressPointerOverNotes(800, PRIMARY_POINTER)
            harness.movePointerOverNotes(700, PRIMARY_POINTER)
            await aFrame()
            const before = harness.selectColumnCalls.length
            //B releases over the notes. handleStageUp's CLICK path calls selectColumn WITHOUT
            //ignoreAudio - it SOUNDS the column - so a release that is not this gesture's reaching
            //it is audible, not merely wrong.
            harness.releasePointerOverNotes(120, SECOND_POINTER)
            expect(harness.selectColumnCalls.slice(before)).toEqual([])
            //...and A's drag survives it
            harness.movePointerOverNotes(690, PRIMARY_POINTER)
            await aFrame()
            expect(harness.scrollPosition()).toBeCloseTo(SELECTED + 110 / columnWidth, 5)
        } finally {
            harness.destroy()
        }
    })

    it('a release naming NO pointer still cancels the gesture, which is what blur is', async () => {
        const harness = await mountStoppedGliding()
        try {
            harness.pressPointerOverNotes(800, PRIMARY_POINTER)
            harness.movePointerOverNotes(700, PRIMARY_POINTER)
            await aFrame()
            //THE SHAPE `blur` ARRIVES IN, and a pointercancel the browser gives no id for. Filtering
            //it by owner the way the rows above filter a named release would strand the motion in
            //`dragging` for good - which is the failure the window listener exists to prevent.
            harness.releasePointerOutsideTheCanvas()
            //long enough for the settle's own ease to arrive, so the reading below is a resting
            //position rather than a moment of one
            await vi.advanceTimersByTimeAsync(600)
            const settled = harness.scrollPosition()
            expect(settled).toBe(Math.round(settled))
            //the drag is over, so a further move from the SAME pointer writes nothing
            harness.movePointerOverNotes(600, PRIMARY_POINTER)
            await aFrame()
            expect(harness.scrollPosition()).toBe(settled)
        } finally {
            harness.destroy()
        }
    })
})

/**
 * THE GATE THAT KEEPS THE VIEWPORT OUTLINE OFF THE PER-FRAME PATH, as the error it is allowed to
 * hold.
 *
 * syncTimelineViewport skips the WRITE on any frame whose rounded x matches the last one written -
 * assigning `viewportGraphics.x` dirties the stage batcher and makes pixi re-upload its whole
 * attribute buffer, so a frame that would move the outline by a fraction of a pixel is worth
 * skipping. The price is that the scene holds a stale x, and the size of that staleness is a
 * property of the ROUNDING: two positions that round to the same integer can be almost 1.0 apart.
 *
 * Both bounds below are the claim. `< 1` is what the gate's rounding permits and is what a wider
 * quantiser (a floor, a `Math.round(x / 2) * 2`) would break; `> 0.5` is what makes the row a
 * measurement rather than a hope, and is what the docstring used to claim before it was measured.
 */
describe("the timeline outline's staleness is bounded by the gate's own rounding", () => {
    it('trails the canvas by less than a pixel, and by more than half of one', async () => {
        const context = makeContext()
        context.props.isPlaying = false
        context.props.smoothScroll = true
        const harness = await mount(context)
        try {
            //A SONG WHOSE COLUMNS ARE FINER THAN THE STRIP'S PIXELS - 400 of them across ~1588px -
            //which is the only shape the gate ever skips a frame on: on a short song the outline
            //moves several whole pixels per frame and every frame writes.
            harness.context.song.addColumns(300, harness.context.song.columns.length - 1)
            harness.push()
            const {canvasWidth, stripWidth, columnWidth} = harness.geometry()
            const total = harness.context.song.columns.length
            //the SONG spans the strip, which is the canvas less the DOM buttons' two footprints...
            const relativeColumnWidth = stripWidth / total
            //...while this one stays canvas-based: it is how many columns the notes region shows
            const columnsOnScreen = canvasWidth / columnWidth

            let worst = 0
            const start = canvasWidth / 2
            harness.pressPointerOverNotes(start)
            for (let step = 1; step <= 600; step++) {
                //3px a move: fine enough that consecutive frames land inside the same rounded
                //pixel, which is what makes the gate skip at all
                harness.movePointerOverNotes(start - step * 3)
                await vi.advanceTimersByTimeAsync(21)
                //THE TRUTH, recomputed from where the CANVAS actually is (read off the column
                //container, not off the renderer) through timelineViewport's own rule
                const truth =
                    relativeColumnWidth * (harness.scrollPosition() - columnsOnScreen / 2)
                worst = Math.max(worst, Math.abs(harness.paintedScene().timeline.viewport.x - truth))
            }
            harness.releasePointerOverNotes(start - 1800)
            expect(worst).toBeLessThan(1)
            expect(worst).toBeGreaterThan(0.5)
        } finally {
            harness.destroy()
        }
    })
})

/**
 * THE GEOMETRY THE ONE CANVAS REPORTS, and the resize that moves it.
 *
 * The report is what the Svelte template builds the three timeline controls out of - it places them
 * at `top: height + timelinePadding`, `height: timelineHeight`, over a strip `width` wide, and does
 * not render them at all until it has one - so WHEN it arrives and whether it FOLLOWS the body are
 * both visible to a user rather than internal bookkeeping.
 */
describe('the geometry the merged canvas reports', () => {
    it('recovers after a resize narrower than one pixel per column', async () => {
        const harness = await mount()
        try {
            const before = harness.geometry()
            // The 70px body leaves 14px for the canvas and the harness requests 20 columns.
            await harness.resize({width: 70, height: 432})
            expect(harness.currentCache().width).toBe(2)
            await harness.resize({width: 1920, height: 1080})
            expect(harness.geometry()).toEqual(before)
        } finally {
            harness.destroy()
        }
    })

    it('arrives with the canvas rather than 50ms after it', async () => {
        const harness = await mount()
        try {
            //the other reporter is recalculateCacheAndSizes, behind a 50ms debounce. A renderer that
            //left the report to that one renders the composer with no mini-timeline controls at all
            //for those 50ms, on every mount and every {#key columnsPerCanvas} remount.
            const atInit = harness.geometryAtInit()
            expect(atInit.width).toBeGreaterThan(0)
            expect(atInit.height).toBeGreaterThan(0)
            expect(atInit.timelinePadding).toBe(0)
            expect(atInit.timelineHeight).toBeGreaterThan(0)
            //...and it is the geometry the settled renderer is actually showing, so it is a box the
            //buttons can be placed in rather than a first guess that then moves under them
            const settled = harness.geometry()
            expect(atInit).toEqual({
                width: settled.canvasWidth,
                height: settled.height,
                timelinePadding: settled.timelinePadding,
                timelineHeight: settled.timelineHeight,
            })
        } finally {
            harness.destroy()
        }
    })

    it('the strip is under the notes region before the cache debounce, not across the top', async () => {
        const harness = await mount()
        try {
            //THE OTHER HALF OF THAT 50ms WINDOW. The report above is what puts the three DOM buttons
            //on screen at once; this is where the canvas has drawn the bar they float over. Both
            //have to be right together, and only one of them is a number the template can see - the
            //strip's y is scene state, so nothing outside this file can notice it being wrong.
            //
            //The default (y = 0) is a whole notes region away from the truth, so a renderer that
            //left this to recalculateCacheAndSizes paints the mini-timeline bar and the viewport
            //outline ACROSS THE TOP of the canvas, over the first note rows, for those 50ms - on
            //every mount and every {#key columnsPerCanvas} remount - while the buttons sit at the
            //bottom. drawTimelineStage draws the bar with no cache in hand, so there is nothing else
            //keeping the strip empty until the debounce catches up.
            const {height, timelinePadding} = harness.geometryAtInit()
            expect(harness.stripYAtInit()).toBe(height + timelinePadding)
            //...and it is the same place the settled renderer keeps it, so this is the strip's one
            //position rather than a first guess that then moves
            expect(harness.paintedScene().timeline.strip.y).toBe(harness.stripYAtInit())
        } finally {
            harness.destroy()
        }
    })

    it('follows the body it is measured against, canvas and strip together', async () => {
        const harness = await mount()
        try {
            const before = harness.geometry()
            //ONLY THE HEIGHT MOVES. geometry() cross-checks the reported width against the
            //module-level CANVAS_WIDTH/COLUMN_WIDTH the whole file's window definition is evaluated
            //against, so a narrower body would fail there rather than say anything here. The height
            //is where the merge's two new obligations live anyway: canvasHeight() is stated against
            //`this.height`, and so are the strip's own y and the `top` the three DOM buttons get.
            await harness.resize({width: 1920, height: 700})
            const after = harness.geometry()
            expect(after.height).toBeLessThan(before.height)
            //HALF THE CLAIM IS INSIDE geometry(): it asserts that `height + timelinePadding * 2 +
            //timelineHeight` is the size the canvas was actually RESIZED to. Putting
            //renderer.resize() back above the width/height assignments - it reads them through
            //canvasHeight() - sizes the canvas from the PREVIOUS notes region and fails there.
            //The other half is the scene: dropping positionTimelineStrip() from the resize path
            //leaves timelineStrip.y at the old notes height, drawn over the bottom note rows, and
            //fails on `timeline.strip.y` here.
            expect(harness.paintedScene()).toEqual(expectedScene(harness.context, after))
        } finally {
            harness.destroy()
        }
    })
})

describe('a theme edit reaches the pool as one repaint', () => {
    it('a column entering the window before that repaint takes the accent the window already has', async () => {
        const harness = await mount()
        const previousAccent = ThemeProvider.get('accent').hex()
        const previousAccentNumber = ThemeProvider.get('accent').rgbNumber()
        try {
            //a span on the CURRENT layer long enough that every drawn column carries an accent-
            //coloured bar, including the one that is about to enter the window - without it the
            //entering column has no tail and there is nothing for a wrong accent to show up on.
            //(numberOf(12, 0) is a Note Number makeSong never uses, so nothing truncates the span.)
            harness.context.song.addNoteAt(0, 0, numberOf(12, 0), 90)
            harness.push()
            expect(
                harness.paintedScene().notes.columns.every(column => column.tails.ops.length > 0)
            ).toBe(true)
            //a theme edit reaches this class through subscribeTheme's own 50ms debounce, and the
            //repaint it ends in is behind a SECOND one (recalculateCacheAndSizes'). In between, the
            //renderer holds the new theme while every column on screen is painted in the old one -
            //and a playback tick in that window repaints exactly one column.
            ThemeProvider.set('accent', '#123456')
            await vi.advanceTimersByTimeAsync(60)
            expect(ThemeProvider.get('accent').rgbNumber()).not.toBe(previousAccentNumber)
            harness.context.song.selected += 1
            expect(harness.push().columnPaints).toBe(1)
            expect(harness.paintedScene()).toEqual(
                expectedScene(harness.context, harness.geometry(), previousAccentNumber)
            )
            //...and the debounced repaint moves the whole window to the new accent at once
            await vi.advanceTimersByTimeAsync(60)
            expect(harness.paintedScene()).toEqual(
                expectedScene(harness.context, harness.geometry(), ThemeProvider.get('accent').rgbNumber())
            )
        } finally {
            harness.destroy()
            //ThemeProvider is a singleton shared by every test in this file
            ThemeProvider.set('accent', previousAccent)
        }
    })
})

/**
 * The two notes-canvas channels that sit outside the pixi scene graph, DRIVEN rather than assumed.
 *
 * expectedScene states both from ThemeProvider, and ComposerRenderer writes both in
 * handleThemeChange - but init() also writes them once, from the same expressions, so in a scenario
 * where the theme never moves a live channel and a frozen one read the same. This moves the value
 * they come from, so the reading has to follow it.
 */
describe('the notes canvas clear colour and inline style follow the theme', () => {
    it('a primary change moves both, and the scene comes back correct on the other side', async () => {
        const harness = await mount()
        const previousPrimary = ThemeProvider.get('primary').toString()
        try {
            harness.push()
            const before = harness.paintedScene()
            //an alpha under applyNotesCanvasOpacity's 0.8 floor moves the CSS declaration, and a
            //different colour moves what the Application clears to behind the columns
            ThemeProvider.set('primary', 'rgba(20, 30, 40, 0.5)')
            //subscribeTheme's own debounce, then recalculateCacheAndSizes' - the second is what
            //rebuilds the texture cache and repaints the pool, so this waits both out
            await vi.advanceTimersByTimeAsync(200)
            const after = harness.paintedScene()
            expect(after.notes.clearColor).not.toBe(before.notes.clearColor)
            expect(after.notes.canvasStyle).not.toBe(before.notes.canvasStyle)
            expect(after).toEqual(expectedScene(harness.context, harness.geometry()))
        } finally {
            harness.destroy()
            //ThemeProvider is a singleton shared by every test in this file
            ThemeProvider.set('primary', previousPrimary)
        }
    })
})

/**
 * The per-column counters NARROW a repaint; they do not trigger one. The structure version is the
 * entry condition and the counters only decide how much of the window it costs.
 *
 * That split is what lets phase 4 assume every counter it reads is accompanied by a structure bump,
 * which is the contract test/reactivePublish.test.ts pins from the model side - every #touchColumns
 * and #touchAllColumns pass there is paired with a #bumpStructure.
 */
describe('the entry condition is the structure version, not the per-column counters', () => {
    it('a counter that moves without a structure bump repaints nothing', async () => {
        const harness = await mount()
        try {
            harness.push()
            //bumping a counter by hand, which no mutator does without also bumping the structure
            for (const column of harness.context.song.columns) column.version++
            expect(harness.push()).toEqual({
                renders: 0,
                columnPaints: 0,
                paintedColumns: [],
                timelineRebuilds: 0,
                viewsCreated: 0,
                viewsDestroyed: 0,
            })
        } finally {
            harness.destroy()
        }
    })
})

/**
 * The drawn columns carrying the SELECTED overlay: overlay slot 2 at alpha 0.8, which is what
 * ColumnView.paintSelection draws for a selected column and never for a tools-only one (slot 3 at
 * 0.4). A parked overlay reads as null, which is what an unselected column has.
 *
 * Returned as a LIST rather than as the one column, because "no column carries it" is the correct
 * state with smooth scrolling on and has to be assertable rather than a thrown error.
 */
function selectedColumnsOf(harness: Harness): number[] {
    return harness
        .paintedScene()
        .notes.columns.filter(
            column => column.overlay?.texture === 'standard[2]' && column.overlay.alpha === 0.8
        )
        .map(column => column.index)
}

/**
 * The one column carrying it, for the snap-mode scenarios. Throws when that is not exactly one drawn
 * column, so "the overlay went missing entirely" fails here rather than reading as "it did not
 * move".
 */
function selectedColumnOf(harness: Harness): number {
    const carrying = selectedColumnsOf(harness)
    if (carrying.length !== 1) {
        throw new Error(`${carrying.length} drawn columns carry the selection overlay, expected 1`)
    }
    return carrying[0]
}

/**
 * STAND BETWEEN TWO FRAMES: leaves the clock 12ms past the last frame the loop took, with the next
 * one 4ms away on the fake clock's 16ms grid, and returns the last frame's time. What a test does
 * next happens "now", inside a frame interval, and page.runFrame(time) can then deliver a frame that
 * BEGAN earlier than now and later than the last one - the browser's own shape when an event is
 * handled in a frame before its animation callbacks run.
 */
async function standBetweenFrames(harness: Harness): Promise<number> {
    if (harness.msSinceLastFrame() > 12) {
        await vi.advanceTimersByTimeAsync(16 - harness.msSinceLastFrame())
    }
    await vi.advanceTimersByTimeAsync(12 - harness.msSinceLastFrame())
    const lastFrameMs = performance.now() - harness.msSinceLastFrame()
    expect(performance.now() - lastFrameMs).toBe(12)
    return lastFrameMs
}

// ---------------------------------------------------------------------------------------------
// PART FIVE: THE GLIDE.
//
// Everything above drives the renderer with smooth scrolling OFF, where a playback tick applies
// itself inside update() and the scroll position is `selected` by assignment. This part turns it on,
// which splits those two apart: update() only SCHEDULES, an animation frame is what moves the
// canvas, and between two ticks the scroll position is a fraction that `selected` never takes.
//
// WHAT IT IS AIMED AT, since "the canvas moves smoothly" is not something a test can look at:
//  - the SCHEDULE being an absolute timeline rather than a chase. A glide that eased toward a
//    target would pass a test that only checked the endpoints and be wrong in between, so the rows
//    below read the position at fractions of a column and state where it belongs;
//  - AUDIO-TRUTH: an update carrying `selected = i` carries the performance-clock instant at which
//    its audio starts, so travel waits for a future anchor and catches up from a late callback.
//    A hold or an offset at the start is invisible at the endpoints (the column is right either
//    way) and puts the line out of time with the music for the whole song;
//  - tempo changers, whose whole point here is that the speed changes with them;
//  - the queue, whose CHAIN is what keeps the timeline contiguous when ticks jitter against the
//    frames consuming it - a single "current glide" slot jumps the line when a tick lands inside
//    the previous segment's prediction;
//  - the line and the overlay being MUTUALLY EXCLUSIVE, which is what keeps one mark on the canvas
//    rather than two disagreeing ones.
//
// The clock is driven, never slept through: vi.useFakeTimers replaces requestAnimationFrame and
// performance.now together, so advancing the timers by N ms both fires the frames that would have
// happened and moves the clock those frames read. The frames themselves come off the renderer's
// FrameLoop (see `frameLoops`), one every 16ms on the fake clock, each handed that instant as its
// time - and nothing gates them: every frame of a motion applies the position.
describe('the smooth scroll', () => {
    /** A column's length at BPM, by the arithmetic the transport and the renderer share. */
    const columnMs = (changer: number) => Math.round((60000 / BPM) * changer)
    const WHOLE = columnMs(1)
    const QUARTER = columnMs(0.25)

    /**
     * Assert the playhead is where `expected` says, to within the frame it was last moved on.
     *
     * The position can only be read where a frame put it, so an expectation stated at an arbitrary
     * instant is satisfied by the last frame at or before it - never after. The interval is
     * therefore `[expected - the travel since that frame, expected]`, taken from the time the loop
     * handed its last frame rather than from a nominal frame length, which keeps it exactly as
     * tight as the frames really were at any tempo - at 1/4 a fixed tolerance loose enough for a
     * late frame would accept a good part of the column.
     */
    function expectPosition(harness: Harness, expected: number, columnDurationMs: number) {
        const position = harness.scrollPosition()
        const staleness = harness.msSinceLastFrame() / columnDurationMs
        expect(position).toBeLessThanOrEqual(expected + Number.EPSILON * 64)
        expect(position).toBeGreaterThanOrEqual(expected - staleness - Number.EPSILON * 64)
    }

    async function mountGliding() {
        const context = makeContext()
        context.props.smoothScroll = true
        //playback has not started yet: the renderer must see isPlaying go false -> true, which is
        //the update togglePlay produces and the one that schedules the first column's travel
        context.props.isPlaying = false
        const harness = await mount(context)
        harness.push()
        return harness
    }

    /** Press play: a fresh anchor whose selected column starts at the supplied performance time. */
    function startPlaying(harness: Harness, startMs = performance.now()) {
        harness.context.props.playbackAnchorGeneration += 1
        harness.context.props.playbackColumnStartMs = startMs
        harness.context.props.isPlaying = true
        return harness.push()
    }

    /** One transport advance: generation unchanged, with its audio-true boundary supplied. */
    function tick(harness: Harness, startMs = performance.now()) {
        harness.context.props.playbackColumnStartMs = startMs
        harness.context.song.selected += 1
        return harness.push()
    }

    /** A manual re-anchor: generation changes even when the numeric move is exactly +1. */
    function jump(harness: Harness, selected: number, startMs = performance.now()) {
        harness.context.props.playbackAnchorGeneration += 1
        harness.context.props.playbackColumnStartMs = startMs
        harness.context.song.selected = selected
        return harness.push()
    }

    it("waits for a 50ms play anchor, then travels one column over that column's length", async () => {
        const harness = await mountGliding()
        try {
            expect(harness.scrollPosition()).toBe(SELECTED)
            const startsAt = performance.now() + 50
            //pressing play schedules; it paints nothing, because nothing has moved yet
            expect(startPlaying(harness, startsAt).columnPaints).toBe(0)
            expect(harness.scrollPosition()).toBe(SELECTED)

            //The UI state lands before the scheduled audio anchor. Frames taken inside that margin
            //must leave the line at the column start rather than leading what the listener hears.
            await vi.advanceTimersByTimeAsync(48)
            expect(harness.scrollPosition()).toBe(SELECTED)

            //Once the explicit boundary passes it travels one whole column over one whole column's
            //worth of time. Read at the
            //halfway point rather than only at the ends: an ease, or a chase toward a target,
            //agrees at both ends and disagrees here.
            await vi.advanceTimersByTimeAsync(WHOLE / 2 + 2)
            expectPosition(harness, SELECTED + 0.5, WHOLE)

            await vi.advanceTimersByTimeAsync(WHOLE / 2)
            expectPosition(harness, SELECTED + 1, WHOLE)
        } finally {
            harness.destroy()
        }
    })

    it('travels a quarter-length column four times as fast', async () => {
        const harness = await mountGliding()
        try {
            //the column the FIRST glide runs through, so the two halves below are the same journey
            //at two tempos rather than two different journeys
            harness.context.song.setTempoChangerAt(SELECTED, TEMPO_CHANGERS[2])
            startPlaying(harness)
            await vi.advanceTimersByTimeAsync(QUARTER / 2)
            //half a 1/4 column takes an eighth of a whole one, and the playhead is half way
            expectPosition(harness, SELECTED + 0.5, QUARTER)
            await vi.advanceTimersByTimeAsync(QUARTER / 2)
            expectPosition(harness, SELECTED + 1, QUARTER)
            //...and it does NOT run on past the column it was given: with no further tick the
            //schedule has run out, and holding is what a late tick has to look like
            await vi.advanceTimersByTimeAsync(WHOLE)
            expect(harness.scrollPosition()).toBe(SELECTED + 1)
        } finally {
            harness.destroy()
        }
    })

    /**
     * REPLACES 'keeps the overlay on the column the playhead is inside, not on the one selected'.
     *
     * That test's premise was a second mark that had to be held in agreement with the line. There
     * is no second mark: with smooth scrolling on the line is the only one, and the two are
     * mutually exclusive. What the deleted test was really protecting - the mark staying with the
     * music - is carried by the position assertions in the rows above, which state where the LINE
     * is at fractions of a column.
     */
    it('draws no selection overlay at all, before, during and after a tick', async () => {
        const harness = await mountGliding()
        try {
            expect(selectedColumnsOf(harness)).toEqual([])
            startPlaying(harness)
            await vi.advanceTimersByTimeAsync(WHOLE / 2)
            expect(selectedColumnsOf(harness)).toEqual([])

            //THE TICK, driven here while the line is still mid-column (jitter magnified): it moves
            //`selected` on while the playhead has the previous column's travel to give up. Neither
            //column may acquire an overlay at that instant.
            tick(harness)
            expect(harness.context.song.selected).toBe(SELECTED + 1)
            expect(selectedColumnsOf(harness)).toEqual([])

            //...and the playhead travelling on through the next column does not produce one either
            await vi.advanceTimersByTimeAsync(WHOLE / 2)
            expect(harness.scrollPosition()).toBeGreaterThan(SELECTED + 1)
            expect(selectedColumnsOf(harness)).toEqual([])
        } finally {
            harness.destroy()
        }
    })

    /**
     * The POSITIVE half of R1's mode gate. Everything else states where the mark is NOT: the scene
     * comparisons run in snap mode and expect it hidden, and the row above expects no overlay. A
     * renderer that hid the mark in both modes would satisfy all of them and leave the composer
     * with no mark at all while gliding.
     *
     * The recording flag is here rather than in the repaint table because the table runs in snap
     * mode, where the mark is already hidden and the second term changes nothing.
     *
     * This harness has not pressed play yet (mountGliding), so what is on screen is the STANDBY
     * mark - the rectangle in this view. Which one it is comes off COMPOSER_PLAYHEAD_CONFIG keyed
     * on the same `isPlaying` the renderer reads; the transport swap itself is pinned in the
     * playhead-variant part at the bottom of this file, not here.
     */
    it('draws the mark at the canvas centre, and hides it with the stage while audio records', async () => {
        const harness = await mountGliding()
        try {
            const {canvasWidth, columnWidth, height} = harness.geometry()
            const centre = canvasWidth / 2
            const drawn = () => harness.paintedScene().notes.playhead
            expect(drawn().visible).toBe(true)
            //AT THE CENTRE, which is what makes it agree with the container offset: the offset puts
            //the start of the scrolled-to column here, so a mark drawn anywhere else marks a column
            //the composer is not on while every other value in the scene stays right.
            const variant = COMPOSER_PLAYHEAD_CONFIG.variant.compressed[
                harness.context.props.isPlaying ? 'playing' : 'standby'
            ]
            const expectedOps = variant === 'rectangle'
                ? [
                    [
                        'roundRect',
                        centre - 0.5,
                        1.5,
                        columnWidth,
                        height - 3,
                        COMPOSER_PLAYHEAD_CONFIG.borderRadius ?? 4,
                    ],
                    ['stroke', {width: 3, color: ThemeProvider.get('accent').rgbNumber(), alpha: 0.9}],
                ]
                : [
                    ['rect', centre - 1.5, 0, 3, height],
                    ['fill', {color: ThemeProvider.get('accent').rgbNumber(), alpha: 0.9}],
                    ['poly', [centre - 6, 0, centre + 6, 0, centre, 8]],
                    ['poly', [centre - 6, height, centre + 6, height, centre, height - 8]],
                    ['fill', {color: ThemeProvider.get('accent').rgbNumber(), alpha: 1}],
                ]
            expect(drawn().ops).toEqual(expectedOps)

            harness.context.props.isRecordingAudio = true
            harness.push()
            //The mark is a SIBLING of the columns container, so hiding the columns for a recording
            //has no reach over it - without a term of its own the recording shows an empty
            //background with a red mark standing in the middle of it, and a still one at that,
            //since applyScrollPosition returns before touching anything while that flag is set.
            expect(drawn().visible).toBe(false)
            //hidden, not cleared: the drawing survives, so bringing the stage back costs no
            //GraphicsContext rebuild
            expect(drawn().ops).toEqual(expectedOps)
        } finally {
            harness.destroy()
        }
    })

    it('catches up fractionally when a boundary callback reaches the renderer late', async () => {
        const harness = await mountGliding()
        try {
            startPlaying(harness)
            const boundary = performance.now() + WHOLE
            //The audio boundary passes, but worker wake + Svelte delivery arrive 100ms later.
            await vi.advanceTimersByTimeAsync(WHOLE + 100)
            tick(harness, boundary)

            //On the next emitted frame the segment is already callback-lateness + frame-time into
            //the selected column. Anchoring at callback arrival would be only one frame into it.
            await vi.advanceTimersByTimeAsync(32)
            const elapsed = performance.now() - boundary
            expectPosition(harness, SELECTED + 1 + elapsed / WHOLE, WHOLE)
        } finally {
            harness.destroy()
        }
    })

    /**
     * THE FRAME'S OWN TIME POSITIONS IT. A browser hands every animation callback of a frame the
     * time the frame began, and the callback runs later in it - after input, after Svelte's flush.
     * Reading performance.now() inside the callback would put each frame wherever in it the
     * callback happened to run; the schedule is read at the frame's time instead, so this frame,
     * which began 6ms before its callback ran, is drawn where the music was at its start.
     */
    it("reads a frame at the frame's own time, not at the moment its callback runs", async () => {
        const harness = await mountGliding()
        try {
            const startsAt = performance.now()
            startPlaying(harness, startsAt)
            await vi.advanceTimersByTimeAsync(WHOLE / 2)
            const lastFrameMs = await standBetweenFrames(harness)
            //the column's own length, by the rounded grid the renderer schedules on
            const prefix = columnPrefixMs(harness.context.song)
            const length = Math.round(prefix[SELECTED + 1]) - Math.round(prefix[SELECTED])
            const frameMs = lastFrameMs + 6
            page.runFrame(frameMs)
            expect(harness.scrollPosition()).toBeCloseTo(SELECTED + (frameMs - startsAt) / length, 9)
            //...and NOT where performance.now() would have put it, 6ms further on
            expect(harness.scrollPosition()).toBeLessThan(
                SELECTED + (performance.now() - startsAt) / length - 1e-6
            )
        } finally {
            harness.destroy()
        }
    })

    /**
     * A LONG HIDDEN STRETCH. The loop takes no frame while the page is hidden (`stepWhileHidden:
     * false`), while the transport's worker-timer ticks go on appending a segment per column. The
     * first frame after the page comes back must land on the column the music has reached, in that
     * one frame, and drop the thousands of segments the stretch left behind in one step rather than
     * one shift() each - which is what moved the rest of the queue once per segment, a stall on
     * the very frame the page came back on (measured in V8 at 240ms for 54,000 of them).
     */
    it('resumes a long hidden stretch of playback at the column the transport reached, in one frame and one step', async () => {
        const harness = await mountGliding()
        try {
            const COLUMNS = 2000
            const song = harness.context.song
            song.addColumns(COLUMNS, song.columns.length - 1)
            harness.push()
            const prefix = columnPrefixMs(song)
            const startsAt = performance.now()
            const startOf = (column: number) =>
                startsAt + Math.round(prefix[column]) - Math.round(prefix[SELECTED])
            startPlaying(harness, startsAt)
            await vi.advanceTimersByTimeAsync(WHOLE / 2)

            page.hidden = true
            const hiddenAt = {frames: harness.frameLoop().frames, renders: harness.renders()}
            //the transport ticks on, each tick at its column's own boundary
            for (let column = SELECTED + 1; column <= SELECTED + COLUMNS; column++) {
                vi.advanceTimersByTime(startOf(column) - performance.now())
                tick(harness, startOf(column))
            }
            const last = SELECTED + COLUMNS
            vi.advanceTimersByTime(100)
            //NOTHING ran while hidden: no frame, no render - and the loop is still the running one
            expect(harness.frameLoop().frames).toBe(hiddenAt.frames)
            expect(harness.renders()).toBe(hiddenAt.renders)
            expect(harness.frameLoop().started).toBe(true)

            page.show()
            const shifts = vi.spyOn(Array.prototype, 'shift')
            const frameMs = performance.now()
            page.runFrame(frameMs)
            const shiftsInTheFrame = shifts.mock.calls.length
            shifts.mockRestore()
            expect(harness.frameLoop().frames).toBe(hiddenAt.frames + 1)
            expect(harness.renders()).toBe(hiddenAt.renders + 1)
            const length = Math.round(prefix[last + 1]) - Math.round(prefix[last])
            expect(harness.scrollPosition()).toBeCloseTo(last + (frameMs - startOf(last)) / length, 9)
            //ONE STEP for the whole stretch, where a shift per segment made it two thousand
            expect(shiftsInTheFrame).toBeLessThanOrEqual(1)
            //...and the glide carries on from there on the frames that follow
            await vi.advanceTimersByTimeAsync(64)
            expect(harness.scrollPosition()).toBeGreaterThan(last + (frameMs - startOf(last)) / length)
        } finally {
            page.show()
            harness.destroy()
        }
    })

    /**
     * AN EASE STAMPED AFTER THE FRAME BEGAN. A pause handled in a frame stamps its ease with
     * performance.now(), which is later than that frame's own time; the frame that then reads the
     * ease must find it at its start - where the canvas already is - and not evaluate the curve at a
     * negative time, which for an ease back toward the column's start is a step the wrong way.
     */
    it('never moves an ease the wrong way, or reads it before its start, on a frame that began before it', async () => {
        const harness = await mountGliding()
        try {
            startPlaying(harness, performance.now())
            await vi.advanceTimersByTimeAsync(WHOLE / 2)
            const lastFrameMs = await standBetweenFrames(harness)
            const paused = harness.scrollPosition()
            expect(paused).toBeGreaterThan(SELECTED)
            harness.context.props.isPlaying = false
            harness.push()
            //the frame that began 6ms before the pause was handled
            page.runFrame(lastFrameMs + 6)
            expect(harness.scrollPosition()).toBe(paused)
            //...and from there only ever toward the column it is settling on
            let previous = paused
            while (harness.frameLoop().started) {
                await vi.advanceTimersByTimeAsync(16)
                const position = harness.scrollPosition()
                expect(position).toBeLessThanOrEqual(previous)
                expect(position).toBeGreaterThanOrEqual(SELECTED)
                previous = position
            }
            expect(harness.scrollPosition()).toBe(SELECTED)
        } finally {
            harness.destroy()
        }
    })

    it('walks short columns one at a time, in order, when ticks arrive with jitter', async () => {
        const harness = await mountGliding()
        try {
            //1/8 columns at 220bpm last 34ms - one to two emitted frames each - and the ticks
            //below land ±12ms off their boundaries, the way timer wakes and Svelte flushes skew
            //them in the real app. Alternating the jitter makes every other tick land INSIDE the
            //previous segment's prediction (the truncation seam) and every other one land past it
            //(the clamp-and-wait seam), so both seams are crossed repeatedly at speed.
            for (let index = SELECTED; index < SELECTED + 8; index++) {
                harness.context.song.setTempoChangerAt(index, TEMPO_CHANGERS[3])
            }
            startPlaying(harness)
            const EIGHTH = columnMs(0.125)

            //Sampled finely and reduced to the sequence of columns the line passed THROUGH rather
            //than to readings at the boundaries: a reading taken at a boundary is a coin flip on
            //how stale the last frame is (see expectPosition), while a
            //skipped or revisited column is exactly what a dropped or replaced segment produces
            //and shows up here directly.
            const seen: number[] = [Math.floor(harness.scrollPosition())]
            const sampleFor = async (ms: number) => {
                for (let elapsed = 0; elapsed < ms; elapsed += 4) {
                    await vi.advanceTimersByTimeAsync(4)
                    const at = Math.floor(harness.scrollPosition())
                    if (seen[seen.length - 1] !== at) seen.push(at)
                }
            }
            for (let i = 0; i < 6; i++) {
                await sampleFor(i % 2 === 0 ? EIGHTH + 12 : EIGHTH - 12)
                tick(harness)
            }
            //stop sampling INSIDE the last ticked column, so the trailing clamp at its far
            //boundary does not append the never-reached next column's floor
            await sampleFor(EIGHTH - 8)
            expect(seen).toEqual([
                SELECTED,
                SELECTED + 1,
                SELECTED + 2,
                SELECTED + 3,
                SELECTED + 4,
                SELECTED + 5,
                SELECTED + 6,
            ])
        } finally {
            harness.destroy()
        }
    })

    it('carries the pool along with the glide, not with the state', async () => {
        const harness = await mountGliding()
        try {
            startPlaying(harness)
            const before = harness.attachedColumns()
            //two whole columns of travel, ticked on the beat so the schedule's predictions and its
            //corrections agree and the timeline is one unbroken run
            await vi.advanceTimersByTimeAsync(WHOLE)
            tick(harness)
            await vi.advanceTimersByTimeAsync(WHOLE)
            tick(harness)
            await vi.advanceTimersByTimeAsync(WHOLE)

            //THE WINDOW IS A FUNCTION OF THE GLIDE, stated through the exported definition at the
            //fractional position the canvas is actually at - not at `selected`, which is a whole
            //column while the line is partway through it. A pool advanced from the state instead
            //would hold a window shifted by that fraction and every column in it would still be
            //painted correctly.
            const position = harness.scrollPosition()
            expect(position).toBeGreaterThan(before[0])
            const visible: number[] = []
            for (let i = 0; i < harness.context.song.columns.length; i++) {
                if (isColumnVisible(i, position, WINDOW_GEOMETRY)) visible.push(i)
            }
            expect(harness.attachedColumns()).toEqual(visible)
            expect(harness.attachedColumns()).not.toEqual(before)

            //...and the CONTENT of the window is what a renderer that never glided paints for the
            //same columns. Let the schedule run out first, which parks the playhead on an exact
            //column boundary (see scrollPositionAt), so the reference can be mounted at a state
            //that names it and the two scenes are comparable whole rather than column by column.
            await vi.advanceTimersByTimeAsync(WHOLE * 2)
            const parked = harness.scrollPosition()
            expect(Number.isInteger(parked)).toBe(true)
            const glided = harness.paintedScene()

            //the reference stays in the SAME MODE, which it did not have to before R1 made the mode
            //decide two things about the scene. It still cannot glide: mount() never calls update(),
            //so syncScrollSchedule never runs on it and it draws once from init() at
            //`scrollPosition = initialState.selected`, which is the column named on the line below.
            harness.context.song.selected = parked
            const reference = await mount(harness.context)
            try {
                const drawn = reference.paintedScene()
                // THE OUTLINE'S x ALONE is compared through the gate's own rule rather than
                // exactly, and this is the only place in the file where the difference is visible.
                // syncTimelineViewport skips the WRITE on a frame that would not move the outline
                // by a whole pixel, so a position reached by GLIDING holds the last x whose
                // rounding differed while the reference's was written exactly by draw(). Round-equal
                // is the gate's statement of itself, and the strict inequality below is its
                // consequence - two numbers with the same rounding are less than a pixel apart.
                //
                // Nothing about the PIXELS changed when the two canvases were merged: the gate used
                // to skip the timeline Application's render instead, so the drawn outline lagged by
                // the same fraction while the scene description held the exact value. This states
                // what is on screen where it used to state what had been computed.
                const withoutOutlineX = (scene: PaintedScene): PaintedScene => ({
                    ...scene,
                    timeline: {
                        ...scene.timeline,
                        viewport: {...scene.timeline.viewport, x: 0},
                    },
                })
                expect(withoutOutlineX(glided)).toEqual(withoutOutlineX(drawn))
                expect(Math.round(glided.timeline.viewport.x)).toBe(
                    Math.round(drawn.timeline.viewport.x)
                )
                expect(
                    Math.abs(glided.timeline.viewport.x - drawn.timeline.viewport.x)
                ).toBeLessThan(1)
            } finally {
                reference.destroy()
            }
        } finally {
            harness.destroy()
        }
    })

    it('settles on the selected column when playback stops mid-column', async () => {
        const harness = await mountGliding()
        try {
            startPlaying(harness)
            await vi.advanceTimersByTimeAsync(WHOLE / 2)
            expectPosition(harness, SELECTED + 0.5, WHOLE)

            harness.context.props.isPlaying = false
            harness.push()
            //PAUSING EASES, it does not jump. The position is still the fraction the playhead had
            //reached at the moment of the pause, and the 140ms ease is what carries it to a column.
            expect(harness.scrollPosition()).toBeGreaterThan(SELECTED)
            await vi.advanceTimersByTimeAsync(SCROLL_EASE_MS + 32)
            //...and it lands on `selected` - which during audio-true playback is the very column
            //the line was inside, the one being heard when the pause landed - giving back only the
            //fraction of it already travelled.
            expect(harness.scrollPosition()).toBe(SELECTED)
            //...and STILL no overlay, because the mode is keyed on the SETTING and not on whether
            //the song is playing. A stopped composer with smooth scrolling on shows the line on the
            //column it is parked at and no highlight; that is a deliberate consequence of R1's
            //mutual exclusion rather than an oversight of the stopped case.
            expect(selectedColumnsOf(harness)).toEqual([])

            //...and no frame moves it afterwards, which is the loop actually being stopped rather
            //than running against an empty schedule
            await vi.advanceTimersByTimeAsync(WHOLE * 2)
            expect(harness.scrollPosition()).toBe(SELECTED)
        } finally {
            harness.destroy()
        }
    })

    it('pauses without publishing: the settle target is the column already selected', async () => {
        const harness = await mountGliding()
        try {
            startPlaying(harness)
            //one tick, then partway into its column - the ordinary state a pause lands in: the
            //line is a fraction inside the very column `selected` names, because `selected` is
            //audio-true.
            await vi.advanceTimersByTimeAsync(WHOLE)
            tick(harness)
            await vi.advanceTimersByTimeAsync(WHOLE / 2)
            expect(harness.context.song.selected).toBe(SELECTED + 1)
            const midColumn = harness.scrollPosition()
            expect(midColumn).toBeGreaterThan(SELECTED + 1)
            expect(midColumn).toBeLessThan(SELECTED + 2)

            harness.selectColumnCalls.length = 0
            harness.context.props.isPlaying = false
            harness.push()
            //NO selectColumn round-trip: the column the line is inside IS the selected one, so
            //the pause has nothing to tell the composer that its state does not already hold -
            //the settle target never differs from `selected`, which is why the branch publishes
            //nothing at all.
            expect(harness.selectColumnCalls).toEqual([])
            //...and it EASES there rather than arriving, which is the whole point of the branch:
            //halting a mid-column glide dead is still a jump
            expect(harness.scrollPosition()).toBe(midColumn)
            await vi.advanceTimersByTimeAsync(SCROLL_EASE_MS + 32)
            expect(harness.scrollPosition()).toBe(SELECTED + 1)
            expect(harness.frameLoop().started).toBe(false)
        } finally {
            harness.destroy()
        }
    })

    it('keeps the mark on the column under the line at every instant of a snapping drag', async () => {
        //SNAP MODE. The mark and the canvas are two different writes on two different clocks here:
        //the drag puts the new position in the motion (a frame applies it) and asks Svelte for the
        //new `selected` (an update applies the mark). Whichever lands first shows the pair
        //disagreeing, and on a drag that is once per column crossed - which is what reads as the
        //highlight flickering a column behind the canvas.
        const context = makeContext()
        context.props.smoothScroll = false
        context.props.isPlaying = false
        const harness = await mount(context)
        try {
            harness.push()
            const {columnWidth, canvasWidth} = harness.geometry()
            const start = canvasWidth / 2

            harness.pressPointerOverNotes(start)
            //three columns of travel, checked at both orderings of the two writes
            for (let step = 1; step <= 3; step++) {
                harness.movePointerOverNotes(start - columnWidth * step)
                //Svelte handing `selected` back, BEFORE any frame - the instant the two writes are
                //furthest apart, and the one the bug was visible in
                const asked = harness.selectColumnCalls.at(-1)
                if (asked) harness.context.song.selected = asked.index
                harness.push()
                expect(selectedColumnOf(harness)).toBe(harness.scrollPosition())
                //...and after the frame, which is the other order
                //three display frames on this file's 16ms fake clock, so the loop has called back
                //at least once
                await vi.advanceTimersByTimeAsync(48)
                expect(selectedColumnOf(harness)).toBe(harness.scrollPosition())
            }
        } finally {
            harness.destroy()
        }
    })

    it('settles on the last column when the song runs out - the end is the ordinary pause', async () => {
        const harness = await mountGliding()
        try {
            const last = harness.context.song.columns.length - 1
            //1/8 columns at the end - the fastest cadence the settings admit, where an
            //end-of-song case computed from anything but `selected` would be magnified across
            //eight 34ms columns
            for (let index = last - 8; index <= last; index++) {
                harness.context.song.setTempoChangerAt(index, TEMPO_CHANGERS[3])
            }
            harness.context.song.selected = last - 8
            harness.push()
            startPlaying(harness)

            //run to the end on the audio-true cadence: each tick lands at its column's boundary
            const EIGHTH = columnMs(0.125)
            for (let i = 0; i < 8; i++) {
                await vi.advanceTimersByTimeAsync(EIGHTH)
                tick(harness)
            }
            expect(harness.context.song.selected).toBe(last)
            //let the last column's own travel finish: the playhead reaches the far boundary of
            //the song and holds there, which is where the music is while its final column sounds
            await vi.advanceTimersByTimeAsync(EIGHTH * 2)
            expect(harness.scrollPosition()).toBe(last + 1)

            //THE SONG ENDS. The transport's onFinished stops playback with `selected` still on
            //the last column - the last column the song reached IS the selected one, so the end
            //needs no case of its own: the ordinary pause settle eases back onto it, publishing
            //nothing.
            harness.selectColumnCalls.length = 0
            harness.context.props.isPlaying = false
            harness.push()
            await vi.advanceTimersByTimeAsync(SCROLL_EASE_MS + 32)
            expect(harness.scrollPosition()).toBe(last)
            expect(harness.selectColumnCalls).toEqual([])
            expect(harness.frameLoop().started).toBe(false)
        } finally {
            harness.destroy()
        }
    })

    it('snaps for a jump but waits for its exact future boundary before gliding', async () => {
        const harness = await mountGliding()
        try {
            startPlaying(harness)
            await vi.advanceTimersByTimeAsync(WHOLE / 2)

            //a breakpoint jump, a click, the wheel: `selected` moving by anything but one column
            const startsAt = performance.now() + 50
            jump(harness, 60, startsAt)
            expect(harness.scrollPosition()).toBe(60)

            //The target is immediate user feedback; movement through it starts with its audio.
            await vi.advanceTimersByTimeAsync(48)
            expect(harness.scrollPosition()).toBe(60)
            await vi.advanceTimersByTimeAsync(WHOLE / 2 + 2)
            expectPosition(harness, 60.5, WHOLE)
            await vi.advanceTimersByTimeAsync(WHOLE / 2)
            expectPosition(harness, 61, WHOLE)

            //A LATE TICK, stated rather than smoothed over. Ticks normally land at their column's
            //boundary; this one is held back half a column - a stalled flush, a busy main thread.
            //The playhead waits AT the boundary for it instead of extrapolating past the schedule
            //it was given or stepping back to meet the delay.
            await vi.advanceTimersByTimeAsync(WHOLE / 2)
            expect(harness.scrollPosition()).toBe(61)

            tick(harness)
            await vi.advanceTimersByTimeAsync(WHOLE / 2)
            expectPosition(harness, 61.5, WHOLE)
        } finally {
            harness.destroy()
        }
    })

    it('treats a generation-bumped manual +1 as a discontinuity, not a transport tick', async () => {
        const harness = await mountGliding()
        try {
            startPlaying(harness)
            await vi.advanceTimersByTimeAsync(WHOLE / 2)
            expectPosition(harness, SELECTED + 0.5, WHOLE)

            const startsAt = performance.now() + 50
            jump(harness, SELECTED + 1, startsAt)
            //Numeric delta alone would append to the old half-finished segment and leave the line
            //there. The generation says this is an anchor, so it snaps to the requested column.
            expect(harness.scrollPosition()).toBe(SELECTED + 1)
            await vi.advanceTimersByTimeAsync(48)
            expect(harness.scrollPosition()).toBe(SELECTED + 1)
            await vi.advanceTimersByTimeAsync(WHOLE / 2 + 2)
            expectPosition(harness, SELECTED + 1.5, WHOLE)
        } finally {
            harness.destroy()
        }
    })

    it('leaves the glide running when an edit lands mid-column', async () => {
        const harness = await mountGliding()
        try {
            startPlaying(harness)
            await vi.advanceTimersByTimeAsync(WHOLE / 2)
            const midColumn = harness.scrollPosition()
            expectPosition(harness, SELECTED + 0.5, WHOLE)

            //note entry is not gated on isPlaying, so this is a real state an edit arrives in. It
            //takes the repaint path, which draws at the position the glide has reached - a path
            //that redrew from `selected` would snap the canvas forward under the user's hand.
            harness.context.song.addNoteAt(SELECTED + 3, 0, numberOf(11, 0))
            harness.push()
            expect(harness.scrollPosition()).toBeCloseTo(midColumn, 5)

            //...and the glide carries on from there rather than having been cleared
            await vi.advanceTimersByTimeAsync(WHOLE / 2)
            expectPosition(harness, SELECTED + 1, WHOLE)
        } finally {
            harness.destroy()
        }
    })

    it('snaps and stops when the setting is turned off mid-column', async () => {
        const harness = await mountGliding()
        try {
            startPlaying(harness)
            await vi.advanceTimersByTimeAsync(WHOLE / 2)
            expectPosition(harness, SELECTED + 0.5, WHOLE)

            //the toggle is the whole point of the setting existing - it has to be comparable
            //against the snapping scroll WITHOUT a reload, from any moment
            harness.context.props.smoothScroll = false
            harness.push()
            expect(harness.scrollPosition()).toBe(SELECTED)

            //...and a tick from there applies itself inside update(), synchronously, which is the
            //behaviour every other part of this file is driving
            tick(harness)
            expect(harness.scrollPosition()).toBe(SELECTED + 1)
            await vi.advanceTimersByTimeAsync(WHOLE * 2)
            expect(harness.scrollPosition()).toBe(SELECTED + 1)
        } finally {
            harness.destroy()
        }
    })

    it('stops requesting frames once the renderer is destroyed', async () => {
        const harness = await mountGliding()
        startPlaying(harness)
        await vi.advanceTimersByTimeAsync(WHOLE / 2)
        const rendersBefore = harness.renders()
        //the glide IS running at this point, so the count below is a stopped loop rather than one
        //that was never started
        await vi.advanceTimersByTimeAsync(WHOLE / 4)
        expect(harness.renders()).toBeGreaterThan(rendersBefore)

        harness.destroy()
        const rendersAtDestroy = harness.renders()
        //a loop that outlived destroy() would go on rendering into a destroyed Application, which
        //is the leak the {#key columnsPerCanvas} remount makes routine rather than exotic
        await vi.advanceTimersByTimeAsync(WHOLE * 4)
        expect(harness.renders()).toBe(rendersAtDestroy)
    })
})

// ---------------------------------------------------------------------------------------------
// THE STATIC TIMELINE MINIMAP.
//
// paintedScene intentionally describes the timeline overlays but not the raster contents of a
// generated texture. These identity/timing rows cover the renderer half of that omitted surface:
// generation yields across callbacks, playback freezes the installed sprite, and stopping resumes
// only the latest pending state with one atomic swap/render.
// ---------------------------------------------------------------------------------------------
describe('the static timeline minimap', () => {
    it('yields the first sprite to idle slices instead of painting it inline', async () => {
        const context = makeContext()
        //Mount while playing: no generation may start, so this begins with no previous sprite.
        const harness = await mount(context)
        try {
            expect(harness.timelineMinimapTexture()).toBeNull()
            context.props.isPlaying = false
            harness.push()

            //Nothing is painted inline: the job is handed to an idle callback, so no sprite can
            //exist before one has run. (Not "several callbacks" any more — how many the job takes
            //is maxColumnsPerIdleSlice against this song's columns × the background/tail/head
            //passes, and that is a tuning knob. What must hold at every setting is that the work
            //is YIELDED and the sprite appears only once the slices have run.)
            await vi.advanceTimersByTimeAsync(COMPOSER_TIMELINE_MINIMAP_CONFIG.fallbackDelayMs - 1)
            expect(harness.timelineMinimapTexture()).toBeNull()

            const columnUnits = context.song.columns.length * 3
            const slices =
                Math.ceil(columnUnits / COMPOSER_TIMELINE_MINIMAP_CONFIG.maxColumnsPerIdleSlice) + 1
            await vi.advanceTimersByTimeAsync(
                COMPOSER_TIMELINE_MINIMAP_CONFIG.fallbackDelayMs * (slices + 1)
            )
            expect(harness.timelineMinimapTexture()).not.toBeNull()
        } finally {
            harness.destroy()
        }
    })

    it('keeps the completed sprite frozen through playback and swaps once after stopping', async () => {
        const context = makeContext()
        context.props.isPlaying = false
        const harness = await mount(context)
        try {
            const before = harness.timelineMinimapTexture()
            expect(before).not.toBeNull()

            context.props.isPlaying = true
            harness.push()
            context.song.addNoteAt(10, 0, numberOf(14, 0), 2)
            harness.push()
            const rendersAfterEdit = harness.renders()

            await vi.advanceTimersByTimeAsync(1000)
            expect(harness.timelineMinimapTexture()).toBe(before)
            expect(harness.renders()).toBe(rendersAfterEdit)

            context.props.isPlaying = false
            harness.push()
            const rendersBeforeIdleSwap = harness.renders()
            await vi.advanceTimersByTimeAsync(112)
            expect(harness.timelineMinimapTexture()).not.toBe(before)
            expect(harness.renders() - rendersBeforeIdleSwap).toBe(1)
        } finally {
            harness.destroy()
        }
    })
})

// ---------------------------------------------------------------------------------------------
// PART SIX: THE FRAME LOOP.
//
// Everything above reads what the renderer PAINTED. This reads how often it was asked to, which is
// the other half of the same code and the half a scene description cannot see: a loop that renders
// sixty times a second and a loop that renders four leave the same pixels behind.
//
// The loop is the renderer's own FrameLoop (see `frameLoops`), and the Application's pixi ticker is
// left inert beside it (see the FakeTicker). What is stated here:
//  - IDLE, which is the requirement that costs the most to get wrong and the cheapest to satisfy
//    by accident: a renderer that never started the loop passes every scene comparison above;
//  - NO CAP (ADR-0028): a motion calls back on every frame the display shows, playing or not, and
//    no frame of it comes from pixi's ticker;
//  - the loop STOPPING at the end of every kind of motion, not only at destroy();
//  - ONE render per frame that moved and NONE on a frame that did not - pixi's own render listener
//    would render on every frame regardless - and one render a frame whatever ASKED for it: an
//    update, an edit and a frame's own move landing in one frame render once, a stopped composer
//    asks for one frame per change and no more, and a frame asked for while the page is hidden or
//    after the renderer is gone renders nothing unseen;
//  - the TIMELINE staying off the per-frame path while still following the canvas.
describe('the frame loop', () => {
    const columnMs = (changer: number) => Math.round((60000 / BPM) * changer)
    const WHOLE = columnMs(1)

    async function mountGliding() {
        const context = makeContext()
        context.props.smoothScroll = true
        context.props.isPlaying = false
        const harness = await mount(context)
        harness.push()
        return harness
    }

    it('takes no frames at all while audio is recording', async () => {
        const harness = await mountGliding()
        try {
            harness.context.props.isPlaying = true
            harness.push()
            await vi.advanceTimersByTimeAsync(32)
            expect(harness.frameLoop().started).toBe(true)

            //AudioRecorder captures in real time, so a main-thread stall is a dropout in the file
            //the user is recording. Nothing the frames computed could reach the screen anyway -
            //applyScrollPosition returns before touching the scene while this is set, and the
            //columns are hidden - so before this branch existed the loop ran for the whole length
            //of a recording producing nothing, on every frame of the display.
            harness.context.props.isRecordingAudio = true
            harness.push()
            expect(harness.frameLoop().started).toBe(false)

            const before = {loop: harness.frameLoop(), notes: harness.renders()}
            //...and the TRANSPORT keeps running through a recording - it is playing the song into
            //the file - so the ticks have to stay silent too, not just the moment the flag is set
            for (let i = 0; i < 4; i++) {
                await vi.advanceTimersByTimeAsync(WHOLE)
                harness.context.song.selected += 1
                harness.push()
            }
            await vi.advanceTimersByTimeAsync(1000)
            const after = harness.frameLoop()
            expect(after.started).toBe(false)
            expect(after.frames - before.loop.frames).toBe(0)

            //and coming out of a recording brings the canvas back, at the column the transport
            //reached rather than wherever the schedule had been left
            harness.context.props.isRecordingAudio = false
            harness.push()
            expect(harness.scrollPosition()).toBe(harness.context.song.selected)
            expect(harness.renders()).toBeGreaterThan(before.notes)
        } finally {
            harness.destroy()
        }
    })

    it('asks for the column container to be its own render group', async () => {
        const harness = await mount()
        try {
            //ONE LINE in init(), and the largest single item in the per-frame budget: without it
            //pixi walks every descendant of the moved container and repacks each renderable's
            //vertices, on every frame. Nothing in the painted scene changes either way, which is
            //exactly why it needs a statement of its own here.
            expect(harness.columnsAreARenderGroup()).toBe(true)
        } finally {
            harness.destroy()
        }
    })

    it('does no per-frame work at all while the song is stopped and nothing is being dragged', async () => {
        const context = makeContext()
        context.props.smoothScroll = true
        context.props.isPlaying = false
        const harness = await mount(context)
        try {
            harness.push()
            const before = {
                renders: harness.renders(),
                clears: counters.graphicsClears,
            }
            await vi.advanceTimersByTimeAsync(1000)
            //ALL FOUR, because each catches a different sloppy loop: `started` catches one armed at
            //init, `frames` catches an rAF requested but gated to nothing, the render count catches
            //a callback that renders unconditionally, and the clear count catches one that repaints
            //columns. A loop that ran and did nothing moves only the middle two.
            expect(harness.frameLoop().started).toBe(false)
            expect(harness.frameLoop().frames).toBe(0)
            expect(harness.renders()).toBe(before.renders)
            expect(counters.graphicsClears).toBe(before.clears)
        } finally {
            harness.destroy()
        }
    })

    it('has no cap: a second of motion calls back on every frame the display shows, playing or not', async () => {
        const harness = await mountGliding()
        try {
            //PLAYING. The fake clock's display shows a frame every 16ms, so a second holds 62 or 63
            //of them depending on where in its 16ms grid the second starts - and the loop takes
            //every one. The old cap (48 a second through pixi's maxFPS gate) took 4 of every 5 on
            //a 60Hz display, unevenly.
            harness.context.props.playbackColumnStartMs = performance.now()
            harness.context.props.isPlaying = true
            harness.push()
            //counted from a frame the loop took, so that the display's grid is the loop's own: every
            //16ms after it, up to now, is a frame the display showed
            await vi.advanceTimersByTimeAsync(16)
            const framesShownSince = (frameMs: number) => Math.floor((performance.now() - frameMs) / 16)
            let before = {
                frames: harness.frameLoop().frames,
                frameMs: performance.now() - harness.msSinceLastFrame(),
            }
            await vi.advanceTimersByTimeAsync(1000)
            expect(harness.frameLoop().frames - before.frames).toBe(framesShownSince(before.frameMs))
            expect(harness.frameLoop().frames - before.frames).toBeGreaterThanOrEqual(62)

            //...and STOPPED, where the same loop runs a manual motion: the pause's ease, here, and
            //it takes every frame of the display as well
            harness.context.props.isPlaying = false
            harness.push()
            expect(harness.frameLoop().started).toBe(true)
            before = {
                frames: harness.frameLoop().frames,
                frameMs: performance.now() - harness.msSinceLastFrame(),
            }
            await vi.advanceTimersByTimeAsync(SCROLL_EASE_MS - 20)
            expect(harness.frameLoop().frames - before.frames).toBe(framesShownSince(before.frameMs))
            expect(harness.frameLoop().started).toBe(true)

            //NONE OF THEM came from the Application's own ticker, which holds no listener - not even
            //pixi's render - and was never started or asked for a frame
            expect(harness.pixiTicker()).toEqual({started: false, listeners: 0, framesRequested: 0})
        } finally {
            harness.destroy()
        }
    })

    it('renders once per frame that moved the canvas, and not at all on one that did not', async () => {
        const harness = await mountGliding()
        try {
            //anchored NOW, so that the whole column below is travel and no frame of it lands before
            //the anchor (where the line waits) or after the column's end (where it holds)
            harness.context.props.playbackColumnStartMs = performance.now()
            harness.context.props.isPlaying = true
            harness.push()
            //THE GLIDE: every frame moves the position, so every one renders exactly once. Two
            //renders per frame is what pixi's own registered render listener produces on top of
            //this class's; zero would mean the loop is not the thing painting.
            const glideStart = {loop: harness.frameLoop(), renders: harness.renders()}
            await vi.advanceTimersByTimeAsync(WHOLE)
            const glideEnd = {loop: harness.frameLoop(), renders: harness.renders()}
            const moved = glideEnd.renders - glideStart.renders
            const frames = glideEnd.loop.frames - glideStart.loop.frames
            expect(frames).toBeGreaterThan(0)
            expect(moved).toBe(frames)

            //THE STALL: the schedule has run out and is waiting for a late tick, so the loop keeps
            //asking for frames (the tick's segment has to be picked up by one the moment it
            //lands) - and the position is clamped, so none of them may render.
            //Measured from AFTER the playhead has reached that clamp, since the frame that puts it
            //there is a frame that moved and renders for that reason.
            await vi.advanceTimersByTimeAsync(WHOLE / 2)
            expect(harness.scrollPosition()).toBe(SELECTED + 1)
            const stallStart = {loop: harness.frameLoop(), renders: harness.renders()}
            await vi.advanceTimersByTimeAsync(WHOLE * 2)
            const stallEnd = {loop: harness.frameLoop(), renders: harness.renders()}
            expect(stallEnd.loop.frames).toBeGreaterThan(stallStart.loop.frames)
            expect(stallEnd.renders).toBe(stallStart.renders)
        } finally {
            harness.destroy()
        }
    })

    /**
     * ONE RENDER A FRAME, WHATEVER ASKED (ADR-0029). A change paints the scene at once and asks for
     * a frame; the canvas renders once, in that frame, however many changes asked before it - and a
     * frame in which nothing asked renders nothing, so a stopped composer goes back to taking no
     * frames at all.
     */
    it('renders changes on the next frame, once however many asked before it, and then asks for no more', async () => {
        const context = makeContext()
        context.props.isPlaying = false
        const harness = await mount(context)
        try {
            harness.push()
            await vi.advanceTimersByTimeAsync(200)
            const before = {renders: harness.renders(), singleFrames: harness.frameLoop().singleFrames}
            //THREE CHANGES before any frame: the selection, the tools selection and a breakpoint.
            //(Not a note edit, which would also rebuild the mini-timeline's bitmap on idle time and
            //swap it in with a render of its own - see 'the static timeline minimap'.)
            harness.context.song.selected += 1
            harness.updateWithoutAFrame()
            harness.context.props.selectedColumns = [SELECTED + 3]
            harness.updateWithoutAFrame()
            harness.context.song.toggleBreakpoint(SELECTED + 5)
            harness.updateWithoutAFrame()
            //nothing rendered yet - but the scene is painted already, so the frame renders all three
            expect(harness.renders()).toBe(before.renders)
            expect(selectedColumnOf(harness)).toBe(SELECTED + 1)
            await vi.advanceTimersByTimeAsync(16)
            expect(harness.renders() - before.renders).toBe(1)
            expect(harness.frameLoop().singleFrames - before.singleFrames).toBe(1)
            //...and asks for nothing more: a second of a stopped composer is no frame and no render
            await vi.advanceTimersByTimeAsync(1000)
            expect(harness.renders() - before.renders).toBe(1)
            expect(harness.frameLoop().singleFrames - before.singleFrames).toBe(1)
            expect(harness.frameLoop().started).toBe(false)
        } finally {
            harness.destroy()
        }
    })

    it('renders an edit that lands in a frame the glide moves once, not once for each', async () => {
        const harness = await mountGliding()
        try {
            harness.context.props.playbackColumnStartMs = performance.now()
            harness.context.props.isPlaying = true
            harness.push()
            await vi.advanceTimersByTimeAsync(WHOLE / 4)
            const before = {renders: harness.renders(), frames: harness.frameLoop().frames}
            //an edit mid-glide - note entry is not gated on isPlaying - paints its column at once
            harness.context.song.addNoteAt(SELECTED + 3, 0, numberOf(11, 0))
            expect(harness.push().columnPaints).toBeGreaterThan(0)
            //...and does not render: the glide's next frame is coming anyway
            expect(harness.renders()).toBe(before.renders)
            await vi.advanceTimersByTimeAsync(16)
            //ONE frame, which moved the position AND carries the edit: one render, where the edit
            //and the frame each rendered before
            expect(harness.frameLoop().frames - before.frames).toBe(1)
            expect(harness.renders() - before.renders).toBe(1)
        } finally {
            harness.destroy()
        }
    })

    it('renders nothing for a frame still pending when the renderer is destroyed', async () => {
        const context = makeContext()
        context.props.isPlaying = false
        const harness = await mount(context)
        harness.push()
        await vi.advanceTimersByTimeAsync(200)
        const before = harness.renders()
        harness.context.song.selected += 1
        harness.updateWithoutAFrame()
        harness.destroy()
        //the frame the update asked for was cancelled with the loop, and nothing asks again
        await vi.advanceTimersByTimeAsync(1000)
        expect(harness.renders()).toBe(before)
    })

    it('keeps a render asked for while the page is hidden until the page is shown, rather than losing it', async () => {
        const context = makeContext()
        context.props.isPlaying = false
        const harness = await mount(context)
        try {
            harness.push()
            await vi.advanceTimersByTimeAsync(200)
            const before = harness.renders()
            page.hidden = true
            harness.context.song.selected += 1
            harness.updateWithoutAFrame()
            //a hidden page is given no animation frame, so nothing renders unseen
            await vi.advanceTimersByTimeAsync(1000)
            expect(harness.renders()).toBe(before)
            //...and the first frame after the page comes back renders the change
            page.show()
            await vi.advanceTimersByTimeAsync(16)
            expect(harness.renders() - before).toBe(1)
            expect(selectedColumnOf(harness)).toBe(SELECTED + 1)
        } finally {
            page.show()
            harness.destroy()
        }
    })

    it('renders the scene at the offset the frame that rendered it computed', async () => {
        const harness = await mountGliding()
        try {
            harness.context.props.isPlaying = true
            harness.push()
            const before = harness.renderedX().length
            await vi.advanceTimersByTimeAsync(WHOLE)
            const rendered = harness.renderedX().slice(before)
            expect(rendered.length).toBeGreaterThan(0)
            //the offset each render SAW, against the offset the scene holds now. A frame that moved
            //the container after asking for the render - or a callback ordered after pixi's own
            //render listener - costs one frame of lag on every frame and is invisible to every
            //position assertion above, because those all read the container after the fact.
            const {canvasWidth, columnWidth} = harness.geometry()
            const positions = rendered.map(x => (canvasWidth / 2 - x) / columnWidth)
            expect(positions[positions.length - 1]).toBe(harness.scrollPosition())
            //...and they only ever move forward, which is what says each render saw its OWN frame's
            //offset rather than the previous one's
            for (let i = 1; i < positions.length; i++) {
                expect(positions[i]).toBeGreaterThan(positions[i - 1])
            }
        } finally {
            harness.destroy()
        }
    })

    it('stops the loop when playback stops, and leaves nothing running behind it', async () => {
        const harness = await mountGliding()
        try {
            harness.context.props.isPlaying = true
            harness.push()
            await vi.advanceTimersByTimeAsync(WHOLE / 2)
            expect(harness.frameLoop().started).toBe(true)

            harness.context.props.isPlaying = false
            harness.push()
            //the pause hands the position to an EASE rather than snapping it, so the loop is still
            //running here - what this test is about is that it stops once that ease is done, which
            //is the same requirement one motion later than it used to be
            expect(harness.frameLoop().started).toBe(true)
            await vi.advanceTimersByTimeAsync(SCROLL_EASE_MS + 32)
            expect(harness.frameLoop().started).toBe(false)
            //Stopping also releases the pending static minimap build. Let its bounded idle slices
            //finish before taking the long-idle baseline; its one atomic swap/render is legitimate
            //stopped work, not a frame loop left behind.
            await vi.advanceTimersByTimeAsync(200)
            const after = {loop: harness.frameLoop(), renders: harness.renders()}
            await vi.advanceTimersByTimeAsync(1000)
            //a full second: no further frame taken, no further render
            expect(harness.frameLoop().frames).toBe(after.loop.frames)
            expect(harness.renders()).toBe(after.renders)
        } finally {
            harness.destroy()
        }
    })

    it('keeps the timeline outline off the per-frame write path while still following the canvas', async () => {
        const harness = await mountGliding()
        try {
            //A LONG SONG, because the saving is a function of how slowly the outline moves and
            //makeSong's 100 columns are not slow: the whole song spans the timeline's width, so at
            //100 columns the outline travels 16px per column, which a per-pixel gate has to write
            //nearly every frame of. At 400 it travels 4px per column, which is where the gate
            //starts saving - and 400 is also the shipped default's neighbourhood.
            harness.context.song.addColumns(300, harness.context.song.columns.length - 1)
            harness.push()
            harness.context.props.isPlaying = true
            harness.push()
            //SAMPLED PER FRAME, because the two canvases became one: the gate used to skip a second
            //Application's render() and could be counted off that Application, and it now skips the
            //WRITE of `viewportGraphics.x` - which is what puts the Graphics in the stage render
            //group's update list and dirties the shared batcher. So what is counted here is how
            //often the outline MOVED, against how often the canvas did.
            let outlineWrites = 0
            let scrollChanges = 0
            let lastX = harness.paintedScene().timeline.viewport.x
            let lastScroll = harness.scrollPosition()
            const startX = lastX
            const until = performance.now() + WHOLE
            while (performance.now() < until) {
                await vi.advanceTimersByTimeAsync(16)
                const x = harness.paintedScene().timeline.viewport.x
                const scroll = harness.scrollPosition()
                if (x !== lastX) outlineWrites++
                if (scroll !== lastScroll) scrollChanges++
                lastX = x
                lastScroll = scroll
            }
            //THE WHOLE SONG spans the timeline's width, so its outline moves a fraction of a pixel
            //per frame while the notes container moves several whole ones. Writing it on every one
            //of those frames re-uploads the stage batcher's whole attribute buffer to draw the same
            //pixels again.
            expect(outlineWrites).toBeLessThan(scrollChanges)
            //...and the RULE rather than the ratio, which is what keeps this from turning into a
            //number tuned to this song's geometry: the gate writes when the outline's ROUNDED x
            //moves, so over any interval it can write at most once per whole pixel the outline
            //travelled, plus the one that starts it.
            const travelled = lastX - startX
            expect(outlineWrites).toBeLessThanOrEqual(Math.ceil(travelled) + 1)
            //...and the other direction, which is the one an over-eager gate breaks: a column of
            //travel MUST move the outline. "Never move the outline" satisfies the lines above and
            //freezes it while the notes scroll.
            expect(travelled).toBeGreaterThan(0)
            expect(outlineWrites).toBeGreaterThan(0)
            //...and the CONTENT container is not rebuilt per frame either - only draw() does that,
            //and a glide never reaches draw()
            expect(harness.push().timelineRebuilds).toBe(0)
        } finally {
            harness.destroy()
        }
    })
})

// ---------------------------------------------------------------------------------------------
// PART SEVEN: MANUAL SCROLLING.
//
// A drag and a wheel, which are about INPUT and not about playback - and `smoothScroll` decides how
// they move the canvas, so every row runs in BOTH modes and the two modes make DIFFERENT claims:
//   ON  - the drag follows the pointer continuously, wheel deltas move directly, both settle with
//         an ease when their input ends, and the position spends most of a gesture between columns;
//   OFF - the drag steps a whole column at a time, the wheel and every settle arrive at once, and
//         the position is a whole column at every instant.
// This REVERSES an earlier round in which manual motion was continuous in both modes and only a
// playback tick was gated on the setting. The rows below are what keeps the two modes from
// collapsing into each other in either direction; where the two claims are opposites they are
// written out as separate rows rather than parametrised, so both sit readable side by side.
//
// What each row is aimed at is written at the row. Between them they cover the four ways this can
// go wrong that no scene comparison can see: motion quantised where it should be continuous, motion
// continuous where it should be quantised, a motion FOUGHT by the selectColumn round-trip it makes
// itself, and a motion that never settles - which leaves the composer permanently half a column off
// `selected`, and every click, edit and jump downstream reasons in terms of `selected`.
describe('manual scrolling', () => {
    for (const smoothScroll of [false, true]) {
        const mode = smoothScroll ? 'with smooth scrolling on' : 'with smooth scrolling off'

        async function mountManual() {
            const context = makeContext()
            context.props.smoothScroll = smoothScroll
            //stopped: this part is about input, and a running transport would be a second writer of
            //the position competing with the one under test
            context.props.isPlaying = false
            const harness = await mount(context)
            harness.push()
            return harness
        }

        /** Advance far enough for several frames of the fake clock's 16ms display to have run. */
        const frame = () => vi.advanceTimersByTimeAsync(64)

        /** The canvas x of the middle of a drawn column, which is what a pointer event carries. */
        function canvasXOfColumn(harness: Harness, index: number): number {
            const {columnWidth} = harness.geometry()
            const scene = harness.paintedScene()
            const column = scene.notes.columns.find(drawn => drawn.index === index)
            if (!column) throw new Error(`column ${index} is not drawn`)
            return scene.notes.x + column.x + columnWidth / 2
        }

        if (smoothScroll) {
            it(`${mode}, a drag moves the canvas by the pointer's real distance, not a column at a time`, async () => {
                const harness = await mountManual()
                try {
                    const {columnWidth} = harness.geometry()
                    const start = canvasXOfColumn(harness, SELECTED)
                    harness.pressPointerOverNotes(start)
                    //A THIRD of a column. The old handler returned early below a whole column of
                    //accumulated movement, so the canvas did not move at all until a full column
                    //had been dragged and then jumped that whole column at once.
                    harness.movePointerOverNotes(start - columnWidth / 3)
                    await frame()
                    expect(harness.scrollPosition()).toBeCloseTo(SELECTED + 1 / 3, 6)
                    //...and it keeps following, at two thirds and past a whole column, so the
                    //motion is continuous rather than quantised on some finer grid
                    harness.movePointerOverNotes(start - (columnWidth * 2) / 3)
                    await frame()
                    expect(harness.scrollPosition()).toBeCloseTo(SELECTED + 2 / 3, 6)
                    harness.movePointerOverNotes(start - (columnWidth * 4) / 3)
                    await frame()
                    expect(harness.scrollPosition()).toBeCloseTo(SELECTED + 4 / 3, 6)
                } finally {
                    harness.destroy()
                }
            })
        } else {
            it(`${mode}, a drag moves the canvas a whole column at a time`, async () => {
                const harness = await mountManual()
                try {
                    const {columnWidth} = harness.geometry()
                    const start = canvasXOfColumn(harness, SELECTED)
                    harness.pressPointerOverNotes(start)
                    //A THIRD of a column: well past DRAG_SLOP_PX, so this IS a drag - but short of
                    //the half, so the NEAREST whole column is still the one it started on and the
                    //canvas has not moved. `toBe` and not `toBeCloseTo` throughout: the exactness
                    //is the claim, and a continuous drag lands on 1/3 here.
                    harness.movePointerOverNotes(start - columnWidth / 3)
                    await frame()
                    expect(harness.scrollPosition()).toBe(SELECTED)
                    expect(harness.selectColumnCalls).toEqual([])
                    //past the half, so it steps a whole column at once
                    harness.movePointerOverNotes(start - (columnWidth * 2) / 3)
                    await frame()
                    expect(harness.scrollPosition()).toBe(SELECTED + 1)
                    expect(harness.selectColumnCalls).toEqual([
                        {index: SELECTED + 1, ignoreAudio: true},
                    ])
                    //that call's round-trip, flushed where Svelte flushes it. Without it
                    //`state.selected` stays on the press column and the "at most once per column
                    //crossed" test below compares against a stale value, so every later move
                    //re-issues the same call and the count says nothing.
                    harness.context.song.selected = SELECTED + 1
                    harness.push()
                    //...and then HOLDS that column across the next two thirds of travel rather than
                    //creeping through it, which is what "a column at a time" means and what a
                    //quantiser applied only to the selectColumn argument would fail
                    harness.movePointerOverNotes(start - (columnWidth * 4) / 3)
                    await frame()
                    expect(harness.scrollPosition()).toBe(SELECTED + 1)
                    expect(harness.selectColumnCalls).toEqual([
                        {index: SELECTED + 1, ignoreAudio: true},
                    ])
                    harness.movePointerOverNotes(start - (columnWidth * 5) / 3)
                    await frame()
                    expect(harness.scrollPosition()).toBe(SELECTED + 2)
                } finally {
                    harness.destroy()
                }
            })
        }

        it(`${mode}, a drag is not yanked back by the selectColumn round-trip it makes itself`, async () => {
            const harness = await mountManual()
            try {
                const {columnWidth} = harness.geometry()
                const start = canvasXOfColumn(harness, SELECTED)
                //1.6 rather than 1.5 while snapping: 1.5 sits exactly on the rounding boundary,
                //where this row could not tell a step from a stall.
                const travel = smoothScroll ? 1.5 : 1.6
                const dragged = smoothScroll ? SELECTED + 1.5 : SELECTED + 2
                //the drag calls selectColumn with the FLOOR of the position - the column under the
                //line - at most once per column crossed. Snapping, the position is already whole,
                //so that floor is the identity and the two agree at every instant.
                const selectedByDrag = Math.floor(dragged)
                harness.pressPointerOverNotes(start)
                harness.movePointerOverNotes(start - columnWidth * travel)
                await frame()
                expect(harness.scrollPosition()).toBeCloseTo(dragged, 6)
                expect(harness.selectColumnCalls).toEqual([
                    {index: selectedByDrag, ignoreAudio: true},
                ])

                //AND NOW THE UPDATE THAT CALL PRODUCES. Svelte flushes it in a microtask, i.e.
                //between two pointermove events, and without the drag guard in syncScrollSchedule
                //it lands on the snap path and assigns the position from `selected` - an integer -
                //once per column crossed, which is the canvas stuttering back to the boundary the
                //finger just left.
                harness.context.song.selected = selectedByDrag
                harness.push()
                expect(harness.scrollPosition()).toBeCloseTo(dragged, 6)

                //THE GESTURE IS STILL LIVE, which is what that guard really buys while snapping:
                //there the canvas and `selected` already agree, so a rest() on this update would be
                //invisible to the assertion above - but it clears `motion`, and the next pointermove
                //then re-anchors while `pointer.x` is still the press x, applies the whole offset a
                //second time and runs the drag away. One more move is what says which happened.
                harness.movePointerOverNotes(start - columnWidth * (travel + 1.6))
                await frame()
                expect(harness.scrollPosition()).toBeCloseTo(
                    smoothScroll ? SELECTED + 3.1 : SELECTED + 3,
                    6
                )

                //...and the drawn window follows the CANVAS rather than the state, which is a
                //different claim: a pool advanced from `selected` holds a window half a column off
                //and every column in it still reads correct
                const position = harness.scrollPosition()
                const visible: number[] = []
                for (let i = 0; i < harness.context.song.columns.length; i++) {
                    if (isColumnVisible(i, position, WINDOW_GEOMETRY)) visible.push(i)
                }
                expect(harness.attachedColumns()).toEqual(visible)
            } finally {
                harness.destroy()
            }
        })

        it(`${mode}, a drag settles onto a whole column when the pointer comes up`, async () => {
            const harness = await mountManual()
            try {
                const {columnWidth} = harness.geometry()
                const start = canvasXOfColumn(harness, SELECTED)
                harness.pressPointerOverNotes(start)
                //1.6, deliberately PAST the half: at 1.4 round and floor both give 1 and the row
                //cannot tell them apart, so it read as a guard while pinning nothing. Past the half
                //they disagree, and the disagreement is the whole claim.
                harness.movePointerOverNotes(start - columnWidth * 1.6)
                await frame()
                if (!smoothScroll) {
                    //ALREADY THERE. Snapping, the drag has been writing that same rounded position
                    //all along, so the release has nothing left to move - which is exactly why the
                    //settle below has to be asserted with no timer advance at all.
                    expect(harness.scrollPosition()).toBe(SELECTED + 2)
                }
                harness.releasePointerOverNotes(start - columnWidth * 1.6)
                //ROUND, not floor: 1.6 settles FORWARD to 2, where a floor-settle would give back
                //0.6 of a column - up to a whole one on every release, which reads as sticky
                const last = harness.selectColumnCalls[harness.selectColumnCalls.length - 1]
                expect(last).toEqual({index: SELECTED + 2, ignoreAudio: true})
                //that call's own update, flushed back where Svelte flushes it: a microtask later,
                //which is inside the 140ms ease rather than after it
                harness.context.song.selected = SELECTED + 2
                harness.push()

                if (smoothScroll) {
                    //the ease the release starts has to finish before the position is whole;
                    //leaving the composer parked on a fraction is what this rules out
                    await vi.advanceTimersByTimeAsync(400)
                } else {
                    //NO TIMER ADVANCE. Snapping, the settle is instantaneous and the loop is
                    //already stopped; waiting 400ms first would pass just as well against an
                    //implementation that still eased, so the wait is the assertion's whole point.
                    expect(harness.scrollPosition()).toBe(SELECTED + 2)
                    expect(harness.frameLoop().started).toBe(false)
                    await vi.advanceTimersByTimeAsync(400)
                }
                expect(harness.scrollPosition()).toBe(SELECTED + 2)
                //...and the loop is stopped again, which is the idle requirement after a gesture
                expect(harness.frameLoop().started).toBe(false)
                //THE MARK ENDS UP ON THE SETTLED COLUMN TOO, in whichever form the mode has one.
                //The position alone cannot say that: the overlay is painted from `overlayColumn`
                //by a different path, and a settle that moved the canvas while leaving the
                //highlight on the column the drag started from reads identically above.
                if (smoothScroll) expect(selectedColumnsOf(harness)).toEqual([])
                else expect(selectedColumnOf(harness)).toBe(SELECTED + 2)
            } finally {
                harness.destroy()
            }
        })

        it(`${mode}, a drag released outside the canvas settles, and the canvas moves again`, async () => {
            const harness = await mountManual()
            try {
                const {columnWidth} = harness.geometry()
                const start = canvasXOfColumn(harness, SELECTED)
                harness.pressPointerOverNotes(start)
                harness.movePointerOverNotes(start - columnWidth * 1.6)
                await frame()
                //NO pixi pointerup: the pointer came up somewhere the stage never sees, so the
                //window listener is the only thing that can end this gesture. Without it the drag
                //is not merely un-settled - a `dragging` motion is what syncScrollSchedule returns
                //at, so the canvas stops following `selected` for the life of the renderer and the
                //frame loop runs forever.
                harness.releasePointerOutsideTheCanvas()
                if (!smoothScroll) {
                    //before any timer advance, which is what separates "arrived at once" from
                    //"eased, and we waited long enough not to notice"
                    expect(harness.scrollPosition()).toBe(SELECTED + 2)
                    expect(harness.frameLoop().started).toBe(false)
                }
                await vi.advanceTimersByTimeAsync(400)
                expect(harness.scrollPosition()).toBe(SELECTED + 2)
                expect(harness.frameLoop().started).toBe(false)
                //...and the canvas is following the state again, which is the half a settle
                //assertion on its own cannot see
                harness.context.song.selected = SELECTED + 5
                harness.push()
                expect(harness.scrollPosition()).toBe(SELECTED + 5)
            } finally {
                harness.destroy()
            }
        })

        it(`${mode}, a pointer the OS takes away does not freeze the canvas`, async () => {
            const harness = await mountManual()
            try {
                const {columnWidth} = harness.geometry()
                const start = canvasXOfColumn(harness, SELECTED)
                harness.pressPointerOverNotes(start)
                harness.movePointerOverNotes(start - columnWidth * 1.6)
                await frame()
                //An edge swipe, palm rejection, a second finger starting a system gesture: the
                //stream ends in a pointercancel and NO pointerup of any kind. pixi registers no DOM
                //listener for cancel at all (EventSystem._addEvents), so neither the stage handler
                //nor a window pointerup can rescue this one.
                harness.cancelPointer()
                if (!smoothScroll) {
                    //instant, as everywhere else this mode settles
                    expect(harness.scrollPosition()).toBe(SELECTED + 2)
                    expect(harness.frameLoop().started).toBe(false)
                }
                await vi.advanceTimersByTimeAsync(400)
                expect(harness.scrollPosition()).toBe(SELECTED + 2)
                expect(harness.frameLoop().started).toBe(false)
                harness.context.song.selected = SELECTED + 5
                harness.push()
                expect(harness.scrollPosition()).toBe(SELECTED + 5)
            } finally {
                harness.destroy()
            }
        })

        it(`${mode}, dragging past the end of the song and back moves the canvas at once`, async () => {
            const harness = await mountManual()
            try {
                const {columnWidth} = harness.geometry()
                const lastColumn = harness.context.song.columns.length - 1
                const start = canvasXOfColumn(harness, SELECTED)
                harness.pressPointerOverNotes(start)
                //TWO COLUMNS PAST THE END. The position clamps, and the anchor is re-taken at the
                //clamp - without that the offset is still measured from the press, so dragging back
                //spends the whole overshoot before the canvas moves at all.
                const overshoot = lastColumn - SELECTED + 2
                harness.movePointerOverNotes(start - columnWidth * overshoot)
                await frame()
                expect(harness.scrollPosition()).toBe(lastColumn)
                harness.movePointerOverNotes(start - columnWidth * (overshoot - 1))
                await frame()
                //one column back for one column of pointer travel, not zero. Both readings are
                //integral at the clamp, so this row does NOT pin "quantise the write, never the
                //anchor" - that rule is only observable across a mid-gesture mode flip.
                if (smoothScroll) expect(harness.scrollPosition()).toBeCloseTo(lastColumn - 1, 6)
                else expect(harness.scrollPosition()).toBe(lastColumn - 1)
            } finally {
                harness.destroy()
            }
        })

        it(`${mode}, a wheel during a drag leaves the drag alone`, async () => {
            const harness = await mountManual()
            try {
                const {columnWidth} = harness.geometry()
                const start = canvasXOfColumn(harness, SELECTED)
                harness.pressPointerOverNotes(start)
                harness.movePointerOverNotes(start - columnWidth * 1.6)
                await frame()
                //A MOUSE WHEEL WITH THE BUTTON HELD, which is an ordinary thing to do. An ease
                //entered from under a held pointer replaces the `dragging` motion, and then the
                //release is no longer a drag: handleStageUp takes its CLICK path and calls
                //selectColumn WITHOUT ignoreAudio, so the gesture the user performed as a drag ends
                //by sounding a note.
                harness.wheelOverNotes(100)
                harness.releasePointerOverNotes(start - columnWidth * 1.6)
                await vi.advanceTimersByTimeAsync(400)
                //Snapping, the drag itself already asked for column 42 (1.6 rounds up), so the two
                //calls are the drag's and the settle's restatement of it. NOT to be "cleaned up"
                //by having settleStageDrag skip an unchanged index: that would key off
                //`this.state.selected`, which lags by a microtask, so the skip would fire in the
                //app and not in this harness - a behaviour no test can state.
                expect(harness.selectColumnCalls).toEqual([
                    {index: smoothScroll ? SELECTED + 1 : SELECTED + 2, ignoreAudio: true},
                    {index: SELECTED + 2, ignoreAudio: true},
                ])
                expect(harness.scrollPosition()).toBe(SELECTED + 2)
            } finally {
                harness.destroy()
            }
        })

        it(`${mode}, a press that never moves is a click and selects the column under it`, async () => {
            const harness = await mountManual()
            try {
                const {columnWidth} = harness.geometry()
                const neighbour = canvasXOfColumn(harness, SELECTED) + columnWidth
                harness.pressPointerOverNotes(neighbour)
                //inside DRAG_SLOP_PX, which is what keeps a jittery click a click. The old
                //discriminator was a WHOLE COLUMN of movement, so a 0.9-column drag released as a
                //click and jumped the canvas to wherever the pointer happened to be.
                harness.movePointerOverNotes(neighbour + 2)
                await frame()
                harness.releasePointerOverNotes(neighbour + 2)
                expect(harness.selectColumnCalls).toEqual([
                    //no ignoreAudio: a clicked column sounds
                    {index: SELECTED + 1, ignoreAudio: undefined},
                ])
                expect(harness.scrollPosition()).toBe(SELECTED)
            } finally {
                harness.destroy()
            }
        })

        if (smoothScroll) {
            it(`${mode}, wheel deltas move directly until idle, then settle to the nearest column`, async () => {
                const harness = await mountManual()
                try {
                    const {columnWidth} = harness.geometry()
                    //Two sub-column hardware deltas separated by a frame. They add directly just
                    //like pointer moves; there is no target and no easing curve.
                    harness.wheelOverNotes(columnWidth * 0.3)
                    expect(harness.selectColumnCalls).toEqual([])
                    await frame()
                    expect(harness.scrollPosition()).toBeCloseTo(SELECTED + 0.3, 6)
                    harness.wheelOverNotes(columnWidth * 0.45)
                    await frame()
                    expect(harness.scrollPosition()).toBeCloseTo(SELECTED + 0.75, 6)
                    expect(harness.frameLoop().started).toBe(true)

                    //The second event RESET the timeout: 128ms have passed since the first but only
                    //64 since the last, so a timer measured from gesture start would already settle.
                    expect(harness.selectColumnCalls).toEqual([])
                    //No physics is added. The only delayed action is the grid settle after the
                    //hardware has emitted nothing for the whole idle window: round + ordinary ease.
                    await vi.advanceTimersByTimeAsync(WHEEL_SETTLE_IDLE_MS - 65)
                    expect(harness.selectColumnCalls).toEqual([])
                    await vi.advanceTimersByTimeAsync(32)
                    expect(harness.selectColumnCalls).toEqual([
                        {index: SELECTED + 1, ignoreAudio: true},
                    ])
                    await vi.advanceTimersByTimeAsync(SCROLL_EASE_MS + 64)
                    expect(harness.scrollPosition()).toBe(SELECTED + 1)
                    expect(harness.frameLoop().started).toBe(false)
                } finally {
                    harness.destroy()
                }
            })
        } else {
            it(`${mode}, the wheel jumps a whole column at once rather than easing`, async () => {
                const harness = await mountManual()
                try {
                    const framesBefore = harness.frameLoop().frames
                    harness.wheelOverNotes(100)
                    expect(harness.selectColumnCalls).toEqual([
                        {index: SELECTED + 1, ignoreAudio: true},
                    ])
                    //ARRIVED, before any frame at all - the exact inverse of the ON row's "strictly
                    //between on the very next frame"
                    expect(harness.scrollPosition()).toBe(SELECTED + 1)
                    expect(harness.frameLoop().started).toBe(false)
                    await frame()
                    expect(harness.scrollPosition()).toBe(SELECTED + 1)

                    //the same selectColumn round-trip the ON row models. Here it must move nothing:
                    //the settle already put the canvas on the column the update is about to name.
                    harness.context.song.selected = SELECTED + 1
                    harness.push()
                    expect(harness.scrollPosition()).toBe(SELECTED + 1)

                    await vi.advanceTimersByTimeAsync(400)
                    expect(harness.scrollPosition()).toBe(SELECTED + 1)
                    //NO ANIMATION FRAMES WERE TAKEN. Every position assertion above would pass
                    //against an implementation that eased for 140ms and finished; only the frame
                    //count says it never animated, and it is what catches an easeTo gated at some
                    //of its call sites and not at the one this path reaches.
                    expect(harness.frameLoop().frames).toBe(framesBefore)
                    expect(harness.frameLoop().started).toBe(false)
                } finally {
                    harness.destroy()
                }
            })
        }

        /**
         * THE MINI-TIMELINE'S OWN DRAG, which is a second pointer surface with a different rule:
         * absolute rather than anchored, because the whole song spans the strip. It had no
         * behavioural test at all until these four rows - gutting all three handlers left every
         * other test in this file green, because nothing outside them ever emitted a pointer event
         * on that container.
         *
         * The drawn rectangle is read off the SCENE rather than recomputed, so the thing these
         * press on is the thing the user sees.
         */
        function drawnViewport(harness: Harness): {x: number, width: number} {
            const {viewport} = harness.paintedScene().timeline
            const rect = viewport.ops.find(
                (op): op is [string, number, number, number, number, number] =>
                    Array.isArray(op) && op[0] === 'roundRect'
            )
            if (!rect) throw new Error('the timeline viewport drew no rectangle')
            return {x: viewport.x, width: rect[3]}
        }

        /**
         * Where on the CANVAS a column of the song sits, by the proportion the renderer maps with.
         *
         * The inset is the whole of the difference between the two spaces: the pointer helpers emit
         * `globalX`, which is canvas space, while the scene the strip draws (and `drawnViewport`
         * below reads) is strip-local. A press derived from strip geometry without this term lands
         * 80px left of what it was aimed at.
         */
        function timelineXOfColumn(harness: Harness, column: number): number {
            const {stripWidth} = harness.geometry()
            return (
                TIMELINE_INSET_LEFT +
                (stripWidth / harness.context.song.columns.length) * column
            )
        }

        it(`${mode}, pressing the timeline navigates to the column under the pointer`, async () => {
            const harness = await mountManual()
            try {
                //the press IS the navigation on this surface, unlike the stage's - which is why it
                //enters the drag at once rather than waiting for a slop
                harness.pressPointerOverTimeline(timelineXOfColumn(harness, 10))
                await frame()
                if (smoothScroll) expect(harness.scrollPosition()).toBeCloseTo(10, 6)
                else expect(harness.scrollPosition()).toBe(10)
                expect(harness.selectColumnCalls).toEqual([{index: 10, ignoreAudio: true}])
            } finally {
                harness.destroy()
            }
        })

        if (smoothScroll) {
            it(`${mode}, a timeline drag moves the canvas continuously, not a column at a time`, async () => {
                const harness = await mountManual()
                try {
                    harness.pressPointerOverTimeline(timelineXOfColumn(harness, 10))
                    await frame()
                    //HALF A COLUMN of the strip. The throttled version this replaced floored the
                    //position, so the canvas could only sit on whole columns however finely the
                    //pointer moved - and on a 100-column song one timeline pixel is a sixteenth of
                    //a column.
                    harness.movePointerOverTimeline(timelineXOfColumn(harness, 10.5))
                    await frame()
                    expect(harness.scrollPosition()).toBeCloseTo(10.5, 6)
                } finally {
                    harness.destroy()
                }
            })
        } else {
            it(`${mode}, a timeline drag moves the canvas a whole column at a time`, async () => {
                const harness = await mountManual()
                try {
                    //THE SECOND DRAG SURFACE, snapping with the first. Leaving this one continuous
                    //would make the setting mean "snap here, glide there".
                    harness.pressPointerOverTimeline(timelineXOfColumn(harness, 10))
                    await frame()
                    expect(harness.scrollPosition()).toBe(10)
                    //the press's own round-trip, so the "once per column crossed" test below
                    //compares against a `selected` that is not still on the mount column
                    harness.context.song.selected = 10
                    harness.push()
                    //short of the half: the nearest column has not changed, so nothing moves
                    harness.movePointerOverTimeline(timelineXOfColumn(harness, 10.4))
                    await frame()
                    expect(harness.scrollPosition()).toBe(10)
                    expect(harness.selectColumnCalls).toEqual([{index: 10, ignoreAudio: true}])
                    //past it: one whole column at once
                    harness.movePointerOverTimeline(timelineXOfColumn(harness, 10.6))
                    await frame()
                    expect(harness.scrollPosition()).toBe(11)
                    harness.context.song.selected = 11
                    harness.push()
                    //...and then holds it rather than creeping
                    harness.movePointerOverTimeline(timelineXOfColumn(harness, 10.9))
                    await frame()
                    expect(harness.scrollPosition()).toBe(11)
                    expect(harness.selectColumnCalls).toEqual([
                        {index: 10, ignoreAudio: true},
                        {index: 11, ignoreAudio: true},
                    ])
                } finally {
                    harness.destroy()
                }
            })
        }

        it(`${mode}, grabbing the timeline's viewport rectangle keeps it under the pointer`, async () => {
            const harness = await mountManual()
            try {
                const viewport = drawnViewport(harness)
                //INSIDE the rectangle and deliberately off its centre. Pressing what is already on
                //screen must not move the canvas: the grab records the offset to the rectangle's
                //centre and holds it, where centring the rectangle on the pointer instead would
                //jump the canvas by the distance from that centre - about 6 columns here.
                //`drawnViewport` reads the SCENE, which is strip-local, and the press emits a
                //canvas-space `globalX` - so the inset has to be added back. Without it the press
                //lands 80px left of the rectangle, `onSlider` is false and the canvas jumps, which
                //the `selectColumnCalls` assertion below is what catches.
                harness.pressPointerOverTimeline(
                    TIMELINE_INSET_LEFT + viewport.x + viewport.width * 0.25
                )
                await frame()
                //to within the half-pixel the rectangle's floored width costs at the grab point -
                //which is exactly the slop rounding absorbs, so snapping can assert it exactly
                if (smoothScroll) expect(harness.scrollPosition()).toBeCloseTo(SELECTED, 1)
                else expect(harness.scrollPosition()).toBe(SELECTED)
                expect(harness.selectColumnCalls).toEqual([])
            } finally {
                harness.destroy()
            }
        })

        it(`${mode}, a drag past either end of the strip clamps onto the end column`, async () => {
            const harness = await mountManual()
            try {
                //A DRAG THAT LEAVES THE STRIP ENTIRELY, which handleTimelineSlide clamps rather
                //than letting the position run off the song. The drag keeps receiving moves out
                //there because a running scrub makes the hitarea answer everywhere - that clause
                //and this clamp are what make the gesture survive a finger that overshoots.
                //Not the only way to reach the end columns: the strip is inset clear of the three
                //DOM buttons now, so tapping them works too - the row after this states that.
                const last = harness.context.song.columns.length - 1
                harness.pressPointerOverTimeline(timelineXOfColumn(harness, 50))
                await frame()
                harness.movePointerOverTimeline(-500)
                await frame()
                expect(harness.scrollPosition()).toBe(0)
                harness.movePointerOverTimeline(harness.geometry().canvasWidth + 500)
                await frame()
                expect(harness.scrollPosition()).toBe(last)
                harness.releasePointerOverTimeline(harness.geometry().canvasWidth + 500)
                await vi.advanceTimersByTimeAsync(400)
                expect(harness.scrollPosition()).toBe(last)
            } finally {
                harness.destroy()
            }
        })

        it(`${mode}, a press at a canvas x scrubs to the column DRAWN at that x`, async () => {
            const harness = await mountManual()
            try {
                //THE INVERSE PROPERTY, which is what the inset has to preserve: the mapping the
                //renderer draws a column with and the mapping it reads a press through are the same
                //one. Converting one of them and not the other is an 80px error - about five
                //columns here - that every other row in this part is blind to, because they all
                //derive their press x from the same helper.
                //
                //COLUMNS 0 AND 99 are the new claim. The strip is drawn clear of the three DOM
                //buttons now, so its ends are canvas nobody stands over and the song's first and
                //last columns can be TAPPED rather than only dragged onto.
                //
                //THE ORDER IS CHOSEN so that every press lands OUTSIDE the viewport rectangle the
                //previous one left drawn - the canvas shows ~19.9 columns, so consecutive targets
                //are kept more than ten columns apart. A press inside that rectangle takes
                //handleTimelineDown's `onSlider` path and deliberately moves nothing, which is the
                //row above this one, not this one.
                for (const column of [99, 0, 50, 25, 1]) {
                    harness.pressPointerOverTimeline(timelineXOfColumn(harness, column))
                    await frame()
                    if (smoothScroll) expect(harness.scrollPosition()).toBeCloseTo(column, 6)
                    else expect(harness.scrollPosition()).toBe(column)
                    harness.releasePointerOverTimeline(timelineXOfColumn(harness, column))
                    await vi.advanceTimersByTimeAsync(400)
                }
            } finally {
                harness.destroy()
            }
        })

        it(`${mode}, the viewport rectangle sits where the strip's own column width puts it`, async () => {
            const harness = await mountManual()
            try {
                const {canvasWidth, stripWidth, columnWidth} = harness.geometry()
                const {viewport, strip} = harness.paintedScene().timeline
                //STRIP-LOCAL, and the strip is what carries the inset - so the outline is inside
                //the inset bar rather than 80px left of it. The first factor is a strip column
                //width and the second a count of CANVAS columns, which is the mix expectedTimeline
                //documents and the one an over-eager conversion of `columnsOnScreen` would break.
                const stripColumnWidth = stripWidth / harness.context.song.columns.length
                expect(strip.x).toBe(TIMELINE_INSET_LEFT)
                expect(viewport.x).toBeCloseTo(
                    stripColumnWidth * (SELECTED - canvasWidth / 2 / columnWidth),
                    6
                )
            } finally {
                harness.destroy()
            }
        })

        it(`${mode}, a timeline release settles onto a whole column and stops the loop`, async () => {
            const harness = await mountManual()
            try {
                harness.pressPointerOverTimeline(timelineXOfColumn(harness, 10.6))
                await frame()
                //the frame loop runs during a drag in EITHER mode - the frame rule is keyed on the
                //motion, not on how far each frame moves the canvas
                expect(harness.frameLoop().started).toBe(true)
                if (!smoothScroll) {
                    //10.6 rounded up at the press, so the release has nothing left to move
                    expect(harness.scrollPosition()).toBe(11)
                }
                harness.releasePointerOverTimeline(timelineXOfColumn(harness, 10.6))
                if (!smoothScroll) {
                    //instant, before any timer advance
                    expect(harness.scrollPosition()).toBe(11)
                    expect(harness.frameLoop().started).toBe(false)
                }
                await vi.advanceTimersByTimeAsync(400)
                //ROUND, like the stage's settle, and the same reason
                expect(harness.scrollPosition()).toBe(11)
                const last = harness.selectColumnCalls[harness.selectColumnCalls.length - 1]
                expect(last).toEqual({index: 11, ignoreAudio: true})
                expect(harness.frameLoop().started).toBe(false)
            } finally {
                harness.destroy()
            }
        })

        if (smoothScroll) {
            it(`${mode}, a wheel burst follows its total hardware distance and coalesces to one frame`, async () => {
                const harness = await mountManual()
                try {
                    const {columnWidth} = harness.geometry()
                    const before = harness.renders()
                    //Three raw events, 0.4 columns each. They are not three logical steps or three
                    //new easing targets: they add to one 1.2-column hardware movement.
                    expect(harness.wheelOverNotes(columnWidth * 0.4)).toBe(true)
                    harness.wheelOverNotes(columnWidth * 0.4)
                    harness.wheelOverNotes(columnWidth * 0.4)
                    expect(harness.scrollPosition()).toBe(SELECTED) //the frame owns painting
                    expect(harness.selectColumnCalls).toEqual([
                        {index: SELECTED + 1, ignoreAudio: true},
                    ])
                    await frame()
                    expect(harness.scrollPosition()).toBeCloseTo(SELECTED + 1.2, 6)
                    expect(harness.renders() - before).toBe(1)

                    await vi.advanceTimersByTimeAsync(WHEEL_SETTLE_IDLE_MS + SCROLL_EASE_MS + 64)
                    expect(harness.scrollPosition()).toBe(SELECTED + 1)
                    expect(harness.frameLoop().started).toBe(false)
                } finally {
                    harness.destroy()
                }
            })

            it(`${mode}, even the first tiny trackpad delta moves the canvas without a threshold`, async () => {
                const harness = await mountManual()
                try {
                    const {columnWidth} = harness.geometry()
                    harness.wheelOverNotes(10)
                    await frame()
                    expect(harness.scrollPosition()).toBeCloseTo(SELECTED + 10 / columnWidth, 6)
                    expect(harness.selectColumnCalls).toEqual([])

                    //A later delta continues from the undrawn motion position, not from selected or
                    //the previous frame, and crossing the floor selects what is now underneath.
                    harness.wheelOverNotes(columnWidth)
                    await frame()
                    expect(harness.scrollPosition()).toBeCloseTo(
                        SELECTED + 1 + 10 / columnWidth,
                        6
                    )
                    expect(harness.selectColumnCalls).toEqual([
                        {index: SELECTED + 1, ignoreAudio: true},
                    ])
                } finally {
                    harness.destroy()
                }
            })

            it(`${mode}, line-mode deltas are normalised to pixels and remain fractional`, async () => {
                const harness = await mountManual()
                try {
                    const {columnWidth} = harness.geometry()
                    harness.wheelOverNotes(3, WheelEvent.DOM_DELTA_LINE)
                    await frame()
                    expect(harness.scrollPosition()).toBeCloseTo(
                        SELECTED + (3 * 16) / columnWidth,
                        6
                    )
                } finally {
                    harness.destroy()
                }
            })
        } else {
            it(`${mode}, a wheel burst preserves the integral one-column-per-event rule`, async () => {
                const harness = await mountManual()
                try {
                    const framesBefore = harness.frameLoop().frames
                    harness.wheelOverNotes(100)
                    harness.wheelOverNotes(100)
                    harness.wheelOverNotes(100)
                    expect(harness.selectColumnCalls).toEqual([
                        {index: SELECTED + 1, ignoreAudio: true},
                        {index: SELECTED + 2, ignoreAudio: true},
                        {index: SELECTED + 3, ignoreAudio: true},
                    ])
                    expect(harness.scrollPosition()).toBe(SELECTED + 3)
                    await vi.advanceTimersByTimeAsync(400)
                    expect(harness.frameLoop().frames).toBe(framesBefore)
                    expect(harness.frameLoop().started).toBe(false)
                } finally {
                    harness.destroy()
                }
            })
        }
    }

    /**
     * THE MODE ITSELF, rather than one behaviour at a time.
     *
     * The rows in the loop above each pin one gesture in one mode. These pin the PROPERTY the mode
     * is supposed to be - "with smooth scrolling off the canvas is on a whole column, always" - and
     * the relation between the two modes, so a smooth path added later has to break one of them
     * rather than merely not having a row of its own.
     */
    async function mountIn(smoothScroll: boolean) {
        const context = makeContext()
        context.props.smoothScroll = smoothScroll
        context.props.isPlaying = false
        const harness = await mount(context)
        harness.push()
        return harness
    }

    const aFrame = () => vi.advanceTimersByTimeAsync(64)

    it('with smooth scrolling off, the scroll position is a whole column at every sample', async () => {
        const harness = await mountIn(false)
        try {
            const {columnWidth} = harness.geometry()
            const start = CANVAS_WIDTH / 2
            const seen: number[] = []
            const sample = () => seen.push(harness.scrollPosition())
            //ONE LONG MIXED GESTURE - press, six moves across three columns, a wheel, a release -
            //sampled after every step AND after every frame in between. Deliberately on offsets
            //that are not multiples of a column, so a continuous implementation lands on fractions.
            harness.pressPointerOverNotes(start)
            sample()
            for (const travel of [0.2, 0.45, 0.8, 1.35, 2.1, 2.7]) {
                harness.movePointerOverNotes(start - columnWidth * travel)
                sample()
                await aFrame()
                sample()
            }
            harness.wheelOverNotes(100)
            sample()
            await aFrame()
            sample()
            harness.releasePointerOverNotes(start - columnWidth * 2.7)
            sample()
            await vi.advanceTimersByTimeAsync(400)
            sample()
            //CATCHES ANY SMOOTH MOTION IN THIS MODE FROM ANY SOURCE, including one added after this
            //change: a new eased path, a third drag surface, a future "scroll to breakpoint" slide.
            //An endpoint-only assertion sees none of them, because every ease has finished by the
            //time the gesture is over.
            expect(seen.every(Number.isInteger)).toBe(true)
            //...and it did move, so the row is not passing on a canvas that never went anywhere
            expect(new Set(seen).size).toBeGreaterThan(1)
        } finally {
            harness.destroy()
        }
    })

    it('the two scroll modes place the same drag a stated distance apart', async () => {
        const glide = await mountIn(true)
        const snap = await mountIn(false)
        try {
            const {columnWidth} = glide.geometry()
            const start = CANVAS_WIDTH / 2
            //0.7 of a column: deliberately off a boundary, so the two modes MUST disagree
            for (const harness of [glide, snap]) {
                harness.pressPointerOverNotes(start)
                harness.movePointerOverNotes(start - columnWidth * 0.7)
                await aFrame()
            }
            const on = glide.scrollPosition()
            const off = snap.scrollPosition()
            //THE RELATION, as one equation: the snapping drag sits exactly where the gliding one
            //would settle to from the same pointer. That is what makes the release a no-op rather
            //than a jump, and it is what a floor or a trunc would fail.
            expect(off).toBe(Math.round(on))
            //...and the two really are different here, so neither mode has collapsed into the
            //other. The likeliest way that happens is the gate wired to `isPlaying && smoothScroll`
            //rather than to the setting alone - `transportOwned` is a live idiom in this file - and
            //these rows mount STOPPED, where that mistake makes snap mode glide.
            expect(off).not.toBe(on)
        } finally {
            glide.destroy()
            snap.destroy()
        }
    })

    it('with smooth scrolling off, a drag renders once per column crossed, not once per frame', async () => {
        const harness = await mountIn(false)
        try {
            const {columnWidth} = harness.geometry()
            const start = CANVAS_WIDTH / 2
            harness.pressPointerOverNotes(start)
            const before = harness.renders()
            //THREE COLUMNS over twelve moves and twelve frames. A quantiser applied only to the
            //value handed to selectColumn - leaving the canvas itself following the finger - passes
            //every position assertion sampled on a column boundary, and only a render count sees
            //it: it would render on nearly every one of these frames.
            for (let step = 1; step <= 12; step++) {
                harness.movePointerOverNotes(start - (columnWidth * 3 * step) / 12)
                await aFrame()
            }
            expect(harness.scrollPosition()).toBe(SELECTED + 3)
            expect(harness.renders() - before).toBeLessThanOrEqual(4)
        } finally {
            harness.destroy()
        }
    })

    it('turning smooth scrolling off mid-wheel settles on its last published column at once', async () => {
        const harness = await mountIn(true)
        try {
            const {columnWidth} = harness.geometry()
            harness.wheelOverNotes(columnWidth * 0.6)
            await aFrame()
            //STRICTLY BETWEEN two columns, with the hardware-driven wheel gesture still open.
            const midway = harness.scrollPosition()
            expect(midway).toBeGreaterThan(SELECTED)
            expect(midway).toBeLessThan(SELECTED + 1)
            expect(harness.frameLoop().started).toBe(true)

            harness.context.props.smoothScroll = false
            harness.push()
            //NO TIMER ADVANCE: snap mode has no fractional wheel motion, and the pending idle
            //callback is cancelled rather than waking the gesture later.
            expect(harness.scrollPosition()).toBe(SELECTED)
            expect(harness.frameLoop().started).toBe(false)
            await vi.advanceTimersByTimeAsync(WHEEL_SETTLE_IDLE_MS + SCROLL_EASE_MS + 64)
            expect(harness.scrollPosition()).toBe(SELECTED)
        } finally {
            harness.destroy()
        }
    })

    it('turning smooth scrolling off mid-drag puts the canvas and the mark on one whole column', async () => {
        const harness = await mountIn(true)
        try {
            const {columnWidth} = harness.geometry()
            const start = CANVAS_WIDTH / 2
            harness.pressPointerOverNotes(start)
            harness.movePointerOverNotes(start - columnWidth * 1.6)
            await aFrame()
            expect(harness.scrollPosition()).toBeCloseTo(SELECTED + 1.6, 6)
            //the drag's own selectColumn, flushed as Svelte flushes it, plus the mode flip - which
            //is reachable in the app with a second touch on the settings panel
            harness.context.song.selected = SELECTED + 1
            harness.context.props.smoothScroll = false
            harness.push()
            await aFrame()
            //THE GESTURE CONTINUES: the anchor is what the finger grabbed and is not re-taken. Only
            //the grid changes, and the guard that returns for the whole drag has to re-quantise the
            //live position on its way out or the canvas sits on 1.6 until the next pointermove.
            //FLOOR here and not the round every later move uses: 1.6 lands on 41 rather than 42,
            //because 41 is the column the drag already handed to selectColumn and so the one the
            //mark is on. Rounding instead puts the canvas one column past the highlight.
            expect(harness.scrollPosition()).toBe(SELECTED + 1)
            //...AND THE MARK IS ON THAT SAME COLUMN. The overlay comes back on in this update and
            //is painted by a different path than the position, so the position alone cannot say it.
            expect(selectedColumnOf(harness)).toBe(SELECTED + 1)
            //and the drag is still live, still anchored where the finger grabbed, now rounding
            harness.movePointerOverNotes(start - columnWidth * 2.6)
            await aFrame()
            expect(harness.scrollPosition()).toBe(SELECTED + 3)
        } finally {
            harness.destroy()
        }
    })

    /**
     * THE ROWS ABOVE ALL MOUNT STOPPED, deliberately: they are about input, and a running transport
     * is a second writer of the position. These are the ones where that second writer is the point.
     *
     * What they cover that nothing above can: the transport moves the position between a press and
     * the drag it becomes, it owns a queue a gesture has to take away from it, and during a glide
     * the line is a FRACTION into `selected`'s column - so the line ROUNDS to the wrong column for
     * the whole second half of every column, and an input measured off it instead of off
     * `selected` is wrong by one exactly then.
     */
    async function mountPlaying() {
        const context = makeContext()
        context.props.smoothScroll = true
        context.props.isPlaying = false
        const harness = await mount(context)
        harness.push()
        harness.context.props.playbackAnchorGeneration += 1
        harness.context.props.playbackColumnStartMs = performance.now()
        harness.context.props.isPlaying = true
        harness.push()
        return harness
    }

    const columnMs = (changer: number) => Math.round((60000 / BPM) * changer)
    const WHOLE_COLUMN_MS = columnMs(1)

    it('grabbing the canvas mid-glide does not give back the travel since the press', async () => {
        const harness = await mountPlaying()
        try {
            const {columnWidth} = harness.geometry()
            //into the column's travel, so the playhead is on a fraction rather than a boundary
            await vi.advanceTimersByTimeAsync(WHOLE_COLUMN_MS / 2)
            harness.pressPointerOverNotes(CANVAS_WIDTH / 2)
            //A HESITATION between the press and the first real move, which is what an ordinary grab
            //looks like. The glide keeps writing the position through all of it, so the position
            //the drag has to be anchored on is the one on SCREEN when the drag starts - not the one
            //the press landed on. Anchoring on the press hands all of this back in one frame, which
            //is a visible backward jerk at the start of every drag begun on a playing song.
            await vi.advanceTimersByTimeAsync(WHOLE_COLUMN_MS * 0.4)
            const before = harness.scrollPosition()
            harness.movePointerOverNotes(CANVAS_WIDTH / 2 - 5)
            await vi.advanceTimersByTimeAsync(64)
            //FORWARD by exactly the pointer's 5px and by nothing else
            expect(harness.scrollPosition()).toBeCloseTo(before + 5 / columnWidth, 6)
        } finally {
            harness.destroy()
        }
    })

    it('an edit during a drag settle does not resurrect the pre-drag schedule', async () => {
        const harness = await mountPlaying()
        try {
            const {columnWidth} = harness.geometry()
            await vi.advanceTimersByTimeAsync(WHOLE_COLUMN_MS / 2)
            harness.pressPointerOverNotes(CANVAS_WIDTH / 2)
            harness.movePointerOverNotes(CANVAS_WIDTH / 2 - columnWidth * 20.6)
            await vi.advanceTimersByTimeAsync(64)
            //the drag's own selectColumn, flushed back as Svelte would flush it
            harness.context.song.selected = 61
            harness.push()
            //LONG ENOUGH FOR THE PRE-DRAG SEGMENT TO EXPIRE. Nothing clears it while the drag runs
            //- syncScrollSchedule returns at its first statement for the whole gesture - so by now
            //the queue, if the gesture did not take it away, describes a column 20 back.
            await vi.advanceTimersByTimeAsync(400)
            harness.releasePointerOverNotes(CANVAS_WIDTH / 2 - columnWidth * 20.6)

            //AN ORDINARY EDIT, LANDING INSIDE THE 140ms SETTLE EASE: a note entered during playback
            //(note entry is not gated on isPlaying), a tempo-changer key, a layer change. It moves
            //no column and no `selected`, so it takes syncScrollSchedule's "the glide carries on"
            //branch - whose only question is whether anything is scheduled.
            harness.push()
            await vi.advanceTimersByTimeAsync(64)
            //TWO failures this catches, and they look nothing alike. A queue the gesture did not
            //take away is non-empty, so that branch re-enters `playback` on it and the next frame
            //reads a segment for column 40 - the canvas jumps twenty columns backward while the
            //music plays 61. And a branch that entered `playback` on an EMPTY queue instead would
            //leave the position wherever the ease had got to with the loop running against nothing
            //to travel through, which is the idle requirement broken while the song plays.
            expect(harness.scrollPosition()).toBe(61)
            expect(harness.frameLoop().started).toBe(false)
        } finally {
            harness.destroy()
        }
    })

    it('while playing with smooth scrolling on, the wheel steps from the transport, not the playhead', async () => {
        const harness = await mountPlaying()
        try {
            //ONE TICK, then deep into its column: `selected` is 41 and the line is a fraction
            //past 41.5, because the line travels THROUGH the sounding column. In the second half
            //of a column the line ROUNDS to the next one - that rounding gap is the whole of
            //this row.
            await vi.advanceTimersByTimeAsync(WHOLE_COLUMN_MS)
            harness.context.props.playbackColumnStartMs = performance.now()
            harness.context.song.selected = SELECTED + 1
            harness.push()
            await vi.advanceTimersByTimeAsync(WHOLE_COLUMN_MS * 0.7)
            expect(harness.scrollPosition()).toBeGreaterThan(SELECTED + 1.5)
            expect(harness.scrollPosition()).toBeLessThan(SELECTED + 2)

            harness.selectColumnCalls.length = 0
            harness.wheelOverNotes(100)
            //MEASURED FROM `selected`, not from the line. Rounding the playhead gives 42, so a
            //forward step from there would ask for 43 - skipping the column between - while a
            //step from `selected` asks for 42, the column after the one sounding.
            expect(harness.selectColumnCalls).toEqual([{index: SELECTED + 2, ignoreAudio: true}])

            harness.selectColumnCalls.length = 0
            harness.wheelOverNotes(-100)
            //...and backward is the same error in the other direction, which is why both are
            //here: from the line it would ask for 41, the column the transport is ALREADY on -
            //an unchanged write that notifies nothing, a backward notch that does nothing at all
            //for the whole second half of every column.
            expect(harness.selectColumnCalls).toEqual([{index: SELECTED, ignoreAudio: true}])
        } finally {
            harness.destroy()
        }
    })

    it('while playing with smooth scrolling on, the wheel re-anchors the glide instead of easing', async () => {
        const context = makeContext()
        context.props.smoothScroll = true
        context.props.isPlaying = false
        const harness = await mount(context)
        try {
            harness.push()
            harness.context.props.playbackAnchorGeneration += 1
            harness.context.props.playbackColumnStartMs = performance.now()
            harness.context.props.isPlaying = true
            harness.push()
            await vi.advanceTimersByTimeAsync(60)

            //BACKWARDS, so this row's move is visibly a jump even without the generation field.
            harness.wheelOverNotes(-100)
            expect(harness.selectColumnCalls).toEqual([{index: SELECTED - 1, ignoreAudio: true}])
            //the transport owns the position here, so the wheel moves `selected` and stops. The
            //update that produces is a discontinuity, which re-anchors the playhead on the new
            //column AT ONCE rather than easing the canvas toward music that has already jumped.
            harness.context.props.playbackAnchorGeneration += 1
            harness.context.props.playbackColumnStartMs = performance.now()
            harness.context.song.selected = SELECTED - 1
            harness.push()
            expect(harness.scrollPosition()).toBe(SELECTED - 1)
        } finally {
            harness.destroy()
        }
    })
})

// ---------------------------------------------------------------------------------------------
// PART EIGHT: THE MOMENTUM COAST.
//
// A stage-drag release can now EARN a motion: released at speed (a FLICK), the canvas keeps
// travelling on its own (a COAST) toward a landing column fixed at the instant of release, and a
// press on the moving canvas (a CATCH) is the grab itself. Everything else in PART SEVEN keeps
// holding word for word - which is most of what this part is for. The rows here state:
//  - the PHYSICS as closed forms restated beside the gestures (see coastLanding and
//    coastDurationMs): the trailing-window chord, the speed cap, travel = v/λ, round, clamp -
//    so the landing is an EQUALITY, not a tendency;
//  - the GATE: a Coast exists only with smooth scrolling on, the song stopped and no recording
//    running. Playing, snapping and recording releases settle exactly as PART SEVEN says, and the
//    snap-mode integral-position invariant stays true against a genuinely fast release;
//  - the SELECTION rule: Coasted columns are selected once each, with ignoreAudio, floor by
//    floor as the line crosses them - the drag's own rule - and NOTHING is published at entry;
//  - the COLLISIONS: the wheel takes over from the visible column, an external `selected` move
//    abandons the Coast where its own round-trip does not, the mode's death settles on the last
//    PUBLISHED column rather than teleporting to the landing, and a pointercancel never Flicks.
describe('the momentum coast', () => {
    /**
     * Smooth scrolling on, transport stopped, nothing recording - the ONLY state a release may
     * Coast in, by settleStageDrag's gate. The rows that want the gate CLOSED flip exactly one of
     * the three and keep the gesture identical, so what they pin is the gate and not a weaker
     * throw.
     */
    async function mountFlickable() {
        const context = makeContext()
        context.props.smoothScroll = true
        context.props.isPlaying = false
        const harness = await mount(context)
        harness.push()
        return harness
    }

    /** Advance far enough for several frames of the fake clock's 16ms display to have run. */
    const aFrame = () => vi.advanceTimersByTimeAsync(64)

    const WHOLE_COLUMN_MS = Math.round(60000 / BPM)

    /** The last selectColumn the renderer asked for - the publish a flush hands back. */
    function lastCall(harness: Harness): {index: number, ignoreAudio?: boolean} {
        const call = harness.selectColumnCalls.at(-1)
        if (!call) throw new Error('selectColumn was never called')
        return call
    }

    /**
     * The renderer's last publish, flushed back the way Svelte flushes it - a microtask later,
     * i.e. mid-motion. The same house idiom as PART SEVEN's drag rows: without it `selected`
     * goes stale and the survival tests below compare against the wrong side.
     */
    function flushPublished(harness: Harness) {
        harness.context.song.selected = lastCall(harness).index
        harness.push()
    }

    /**
     * WHERE A RELEASE LANDS, by the renderer's closed form restated: cap the trailing-window
     * speed, convert screen px to columns, take the whole v/λ of travel an exponential decay
     * from speed v has in it, round to a whole column and clamp to the song. `forwardPxPerMs`
     * is signed with the SONG's direction: positive is the pointer travelling LEFT, which
     * scrolls the song forward.
     */
    function coastLanding(position: number, forwardPxPerMs: number, columns: number): number {
        const capped = Math.min(Math.abs(forwardPxPerMs), FLICK_MAX_SPEED_PX_PER_MS)
        const travel = (Math.sign(forwardPxPerMs) * capped) / COLUMN_WIDTH / COAST_DECAY_PER_MS
        return Math.min(Math.max(Math.round(position + travel), 0), columns - 1)
    }

    /**
     * WHEN A COAST ARRIVES, by the other closed form: the instant the remainder decays to
     * COAST_ARRIVAL_PX, from which the position IS the landing exactly. Every "wait it out"
     * below waits this plus frame slack, so a duration computed wrongly fails as a position
     * that has not arrived rather than as a flaky margin.
     */
    function coastDurationMs(from: number, to: number): number {
        return (
            Math.log((Math.abs(to - from) * COLUMN_WIDTH) / COAST_ARRIVAL_PX) / COAST_DECAY_PER_MS
        )
    }

    /**
     * A THROW: press at the playhead, drag LEFT in `steps` sampled moves of `stepPx` every
     * `stepMs`, release on the last move's own coordinate with no frame in between - so the
     * trailing-window chord is exactly (steps·stepPx)/(steps·stepMs) px/ms and the release
     * position is exactly the drag's last write. Callers keep steps·stepMs inside
     * FLICK_WINDOW_MS, so the press seed anchors the chord and nothing ages out.
     */
    async function throwLeft(harness: Harness, steps: number, stepPx: number, stepMs: number) {
        const start = CANVAS_WIDTH / 2
        harness.pressPointerOverNotes(start)
        for (let step = 1; step <= steps; step++) {
            await vi.advanceTimersByTimeAsync(stepMs)
            harness.movePointerOverNotes(start - stepPx * step)
        }
        harness.releasePointerOverNotes(start - stepPx * steps)
    }

    /**
     * A COAST STAMPED AFTER THE FRAME BEGAN: the release is handled in a frame, and stamps the Coast
     * with performance.now(), later than that frame's own time. Read before its start, the decay
     * curve is a point BEHIND where the release left the canvas - e^(λ·6ms) of the travel past it -
     * so the frame must find the Coast at its start, and every frame after only further along.
     */
    it('never moves a Coast backwards, or reads it before its start, on a frame that began before the release', async () => {
        const harness = await mountFlickable()
        try {
            const start = CANVAS_WIDTH / 2
            harness.pressPointerOverNotes(start)
            for (let step = 1; step <= 3; step++) {
                await vi.advanceTimersByTimeAsync(20)
                harness.movePointerOverNotes(start - 40 * step)
            }
            //a frame applies the last move, and the release is handled 12ms into the next interval
            await vi.advanceTimersByTimeAsync(16)
            const lastFrameMs = await standBetweenFrames(harness)
            const released = harness.scrollPosition()
            harness.releasePointerOverNotes(start - 40 * 3)
            page.runFrame(lastFrameMs + 6)
            expect(harness.scrollPosition()).toBe(released)
            let previous = released
            for (let frame = 0; frame < 200 && harness.frameLoop().started; frame++) {
                await vi.advanceTimersByTimeAsync(16)
                expect(harness.scrollPosition()).toBeGreaterThanOrEqual(previous)
                previous = harness.scrollPosition()
            }
            //...and it was a Coast: it carried on well past where the hand let go, and landed
            expect(harness.frameLoop().started).toBe(false)
            expect(previous).toBeGreaterThan(released + 1)
            expect(Number.isInteger(previous)).toBe(true)
        } finally {
            harness.destroy()
        }
    })

    it('a fast release keeps travelling, publishes each column once, and lands where the formula says', async () => {
        const harness = await mountFlickable()
        try {
            //40px every 20ms: a 2px/ms chord over a 60ms gesture, all of it inside the window.
            //Release position 41.5, so round-settle would give 42 and the Coast is unmistakable.
            await throwLeft(harness, 3, 40, 20)
            const releasePosition = SELECTED + 1.5
            const to = coastLanding(releasePosition, 2, harness.context.song.columns.length)
            //2px/ms decaying at 0.0035/ms is 571px of travel, which is 8 columns at the desktop
            //canvas' 84px column (it was 9 at the 80px one the narrower canvas gave)
            expect(to).toBe(SELECTED + 8)
            //ENTRY PUBLISHES NOTHING: unlike the ease, whose callers select the target on the way
            //in, the Coast's floors arrive one frame crossing at a time
            const publishedAtRelease = harness.selectColumnCalls.length
            await aFrame()
            const first = harness.scrollPosition()
            //...and the canvas is TRAVELLING with the pointer gone
            expect(first).toBeGreaterThan(releasePosition)
            expect(first).toBeLessThan(to)
            //the publish's own round-trip, flushed where Svelte flushes it, does not yank the
            //Coast back - the discriminator's surviving half, stated in full in its own row below
            flushPublished(harness)
            expect(harness.scrollPosition()).toBe(first)
            expect(harness.frameLoop().started).toBe(true)
            //monotonic on the way there, which is what catches a restarted or re-aimed curve
            let previous = first
            for (let step = 0; step < 5; step++) {
                await aFrame()
                const position = harness.scrollPosition()
                expect(position).toBeGreaterThan(previous)
                previous = position
            }
            //ARRIVAL: exactly the precomputed whole column, no correction hop, loop stopped
            await vi.advanceTimersByTimeAsync(coastDurationMs(releasePosition, to) + 96)
            expect(harness.scrollPosition()).toBe(to)
            expect(harness.frameLoop().started).toBe(false)
            //ONCE PER COLUMN CROSSED, ignoreAudio on every one, ending on the landing itself.
            //The first crossing is 42: the drag already published floor(41.5) = 41 itself.
            const published = harness.selectColumnCalls.slice(publishedAtRelease)
            const crossings: {index: number, ignoreAudio?: boolean}[] = []
            for (let index = SELECTED + 2; index <= to; index++) {
                crossings.push({index, ignoreAudio: true})
            }
            expect(published).toEqual(crossings)
            //...and the canvas follows the state again, which is the half of "at rest" a settle
            //assertion on its own cannot see
            harness.context.song.selected = to
            harness.push()
            harness.context.song.selected = 30
            harness.push()
            expect(harness.scrollPosition()).toBe(30)
        } finally {
            harness.destroy()
        }
    })

    it('a slow release settles exactly as it always did: round plus the SCROLL_EASE_MS ease', async () => {
        const harness = await mountFlickable()
        try {
            const start = CANVAS_WIDTH / 2
            harness.pressPointerOverNotes(start)
            //fast INTO the gesture, so what decides below is the trailing window and not the
            //gesture's history...
            await vi.advanceTimersByTimeAsync(16)
            harness.movePointerOverNotes(start - COLUMN_WIDTH * 1.6)
            //...then a slow tail: 4px every 50ms is 0.08px/ms, five times under the threshold
            await vi.advanceTimersByTimeAsync(50)
            harness.movePointerOverNotes(start - COLUMN_WIDTH * 1.6 - 4)
            await vi.advanceTimersByTimeAsync(50)
            harness.movePointerOverNotes(start - COLUMN_WIDTH * 1.6 - 8)
            const before = harness.selectColumnCalls.length
            const positionAtRelease = harness.scrollPosition()
            harness.releasePointerOverNotes(start - COLUMN_WIDTH * 1.6 - 8)
            //ROUND, once, at the release - and no publish stream follows it
            expect(harness.selectColumnCalls.slice(before)).toEqual([
                {index: SELECTED + 2, ignoreAudio: true},
            ])
            flushPublished(harness)
            //...and the 140ms ease carries it there: strictly between on the next frame, arrived
            //when the ease is done - PART SEVEN's release, byte for byte
            await aFrame()
            const midway = harness.scrollPosition()
            expect(midway).toBeGreaterThan(positionAtRelease)
            expect(midway).toBeLessThan(SELECTED + 2)
            await vi.advanceTimersByTimeAsync(SCROLL_EASE_MS + 32)
            expect(harness.scrollPosition()).toBe(SELECTED + 2)
            expect(harness.frameLoop().started).toBe(false)
        } finally {
            harness.destroy()
        }
    })

    it('a drag that pauses before releasing does not coast, however fast it once was', async () => {
        const harness = await mountFlickable()
        try {
            const start = CANVAS_WIDTH / 2
            harness.pressPointerOverNotes(start)
            //5px/ms across two moves - the exact speed the pointercancel row proves would coast
            //if released at once
            await vi.advanceTimersByTimeAsync(16)
            harness.movePointerOverNotes(start - COLUMN_WIDTH)
            await vi.advanceTimersByTimeAsync(16)
            harness.movePointerOverNotes(start - COLUMN_WIDTH * 2)
            //...then the hand stills, long enough for every sample to age out of the window -
            //drag-pause-release measures ~0, not the speed the gesture once had
            await vi.advanceTimersByTimeAsync(FLICK_WINDOW_MS + 50)
            const before = harness.selectColumnCalls.length
            harness.releasePointerOverNotes(start - COLUMN_WIDTH * 2)
            //the settle, AT ONCE: the position was already whole, so there is nothing to ease and
            //the loop stops dead - no timer advance before these two
            expect(harness.scrollPosition()).toBe(SELECTED + 2)
            expect(harness.frameLoop().started).toBe(false)
            expect(harness.selectColumnCalls.slice(before)).toEqual([
                {index: SELECTED + 2, ignoreAudio: true},
            ])
            flushPublished(harness)
            //...and nothing keeps travelling afterwards
            await vi.advanceTimersByTimeAsync(2500)
            expect(harness.scrollPosition()).toBe(SELECTED + 2)
            expect(harness.selectColumnCalls.slice(before)).toHaveLength(1)
        } finally {
            harness.destroy()
        }
    })

    it('the threshold: a release just under 0.4px/ms settles, just over it coasts', async () => {
        const harness = await mountFlickable()
        try {
            const start = CANVAS_WIDTH / 2
            const columns = harness.context.song.columns.length
            //JUST UNDER: 0.38px/ms over 50ms - 19px, well past DRAG_SLOP_PX, so this IS a drag
            //and what rejects the Coast is the threshold and nothing earlier
            const under = (FLICK_MIN_SPEED_PX_PER_MS - 0.02) * 50
            harness.pressPointerOverNotes(start)
            await vi.advanceTimersByTimeAsync(50)
            harness.movePointerOverNotes(start - under)
            const beforeUnder = harness.selectColumnCalls.length
            harness.releasePointerOverNotes(start - under)
            //today's settle: one rounded call, back onto the column the press was on
            expect(harness.selectColumnCalls.slice(beforeUnder)).toEqual([
                {index: SELECTED, ignoreAudio: true},
            ])
            await vi.advanceTimersByTimeAsync(SCROLL_EASE_MS + 64)
            expect(harness.scrollPosition()).toBe(SELECTED)
            expect(harness.frameLoop().started).toBe(false)

            //JUST OVER: 0.42px/ms over the same 50ms, and the same shape of gesture coasts.
            //0.42px/ms is 120px, about 1.4 columns of travel, so the landing is two columns out
            //where the settle above went back to zero.
            const over = (FLICK_MIN_SPEED_PX_PER_MS + 0.02) * 50
            const releasePosition = SELECTED + over / COLUMN_WIDTH
            const to = coastLanding(releasePosition, FLICK_MIN_SPEED_PX_PER_MS + 0.02, columns)
            expect(to).toBe(SELECTED + 2)
            harness.pressPointerOverNotes(start)
            await vi.advanceTimersByTimeAsync(50)
            harness.movePointerOverNotes(start - over)
            const beforeOver = harness.selectColumnCalls.length
            harness.releasePointerOverNotes(start - over)
            //no publish at entry - the floors arrive on frames
            expect(harness.selectColumnCalls.slice(beforeOver)).toEqual([])
            await vi.advanceTimersByTimeAsync(coastDurationMs(releasePosition, to) + 96)
            expect(harness.scrollPosition()).toBe(to)
            expect(harness.frameLoop().started).toBe(false)
            //the two crossings, once each, silent
            expect(harness.selectColumnCalls.slice(beforeOver)).toEqual([
                {index: SELECTED + 1, ignoreAudio: true},
                {index: SELECTED + 2, ignoreAudio: true},
            ])
        } finally {
            harness.destroy()
        }
    })

    it('a ludicrous flick travels exactly what the 3px/ms cap travels, not further', async () => {
        const harness = await mountFlickable()
        try {
            const start = CANVAS_WIDTH / 2
            const columns = harness.context.song.columns.length
            harness.pressPointerOverNotes(start)
            //five columns in 10ms: a 40px/ms chord, thirteen times over the cap - the shape a
            //touch driver's interpolated sample pair produces
            await vi.advanceTimersByTimeAsync(10)
            harness.movePointerOverNotes(start - COLUMN_WIDTH * 5)
            harness.releasePointerOverNotes(start - COLUMN_WIDTH * 5)
            const releasePosition = SELECTED + 5
            const capped = coastLanding(releasePosition, 40, columns)
            //the 3px/ms cap decaying at 0.0035/ms is 857px, 10 columns at the desktop canvas'
            //84px column (it was 11 at the 80px one the narrower canvas gave)
            expect(capped).toBe(SELECTED + 15)
            //...and the cap is what separates that from the end of the song: uncapped, v/λ is
            //136 columns of travel and the landing clamps to the last column
            const uncapped = Math.min(
                Math.round(releasePosition + 40 / COLUMN_WIDTH / COAST_DECAY_PER_MS),
                columns - 1
            )
            expect(uncapped).toBe(columns - 1)
            await vi.advanceTimersByTimeAsync(coastDurationMs(releasePosition, capped) + 96)
            expect(harness.scrollPosition()).toBe(capped)
            expect(harness.frameLoop().started).toBe(false)
        } finally {
            harness.destroy()
        }
    })

    it('a flick against either end of the song lands ON the end column, never outside it', async () => {
        const harness = await mountFlickable()
        try {
            const columns = harness.context.song.columns.length
            const last = columns - 1
            const start = CANVAS_WIDTH / 2
            //NEAR THE END, THROWN FORWARD: the closed form says eight columns past the song and
            //the clamp says the last column
            harness.context.song.selected = last - 4
            harness.push()
            harness.pressPointerOverNotes(start)
            await vi.advanceTimersByTimeAsync(20)
            harness.movePointerOverNotes(start - COLUMN_WIDTH)
            harness.releasePointerOverNotes(start - COLUMN_WIDTH)
            expect(coastLanding(last - 3, 4, columns)).toBe(last)
            //sampled the whole way in: never past the end, and parked exactly on it
            const duration = coastDurationMs(last - 3, last)
            const seen: number[] = []
            for (let elapsed = 0; elapsed <= duration + 96; elapsed += 64) {
                await aFrame()
                seen.push(harness.scrollPosition())
            }
            expect(seen.every(position => position <= last)).toBe(true)
            expect(harness.scrollPosition()).toBe(last)
            expect(harness.frameLoop().started).toBe(false)

            //COLUMN 0, THROWN BACKWARD - the mirror, and the sign convention with it: the
            //pointer travelling RIGHT throws the song backward
            harness.context.song.selected = 4
            harness.push()
            harness.pressPointerOverNotes(start)
            await vi.advanceTimersByTimeAsync(20)
            harness.movePointerOverNotes(start + COLUMN_WIDTH)
            harness.releasePointerOverNotes(start + COLUMN_WIDTH)
            expect(coastLanding(3, -4, columns)).toBe(0)
            const seenBack: number[] = []
            for (let elapsed = 0; elapsed <= duration + 96; elapsed += 64) {
                await aFrame()
                seenBack.push(harness.scrollPosition())
            }
            expect(seenBack.every(position => position >= 0)).toBe(true)
            expect(harness.scrollPosition()).toBe(0)
            expect(harness.frameLoop().started).toBe(false)
        } finally {
            harness.destroy()
        }
    })

    it('a press mid-Coast is the Catch: the canvas freezes at once, and a still release never clicks', async () => {
        const harness = await mountFlickable()
        try {
            //the canonical 2px/ms throw: coasting toward SELECTED + 9
            await throwLeft(harness, 3, 40, 20)
            await vi.advanceTimersByTimeAsync(320)
            const grabbed = harness.scrollPosition()
            expect(grabbed).toBeGreaterThan(SELECTED + 1.5)
            expect(grabbed).toBeLessThan(SELECTED + 9)
            const callsAtPress = harness.selectColumnCalls.length
            //THE GRAB: no slop wait - the fact of the press stops the canvas on the position the
            //last frame painted, and 200ms of frames move it nowhere
            harness.pressPointerOverNotes(CANVAS_WIDTH / 2)
            await vi.advanceTimersByTimeAsync(200)
            expect(harness.scrollPosition()).toBe(grabbed)
            //...and the held canvas publishes nothing while it is held
            expect(harness.selectColumnCalls).toHaveLength(callsAtPress)

            //A RELEASE THAT NEVER MOVED. Everywhere else that is a click, which SOUNDS the
            //column under it - selectColumn WITHOUT ignoreAudio. A Catch releases as the drag
            //its press already entered: one silent rounded settle, the ratified exception.
            harness.releasePointerOverNotes(CANVAS_WIDTH / 2)
            const target = Math.round(grabbed)
            expect(harness.selectColumnCalls.slice(callsAtPress)).toEqual([
                {index: target, ignoreAudio: true},
            ])
            //the "sounds a note" observable, over the whole gesture: the click path never ran
            expect(harness.selectColumnCalls.every(call => call.ignoreAudio === true)).toBe(true)
            flushPublished(harness)
            await vi.advanceTimersByTimeAsync(SCROLL_EASE_MS + 64)
            expect(harness.scrollPosition()).toBe(target)
            expect(harness.frameLoop().started).toBe(false)
        } finally {
            harness.destroy()
        }
    })

    it("a Catch thrown back the other way coasts with the new throw's speed alone", async () => {
        const harness = await mountFlickable()
        try {
            //forward Coast under way...
            await throwLeft(harness, 3, 40, 20)
            await vi.advanceTimersByTimeAsync(320)
            const grabbed = harness.scrollPosition()
            const press = CANVAS_WIDTH / 2
            harness.pressPointerOverNotes(press)
            //...caught, then thrown BACK: 80px right every 20ms, a -4px/ms chord the cap trims
            //to -3. The press reseeded the samples, so the forward throw's speed is gone.
            await vi.advanceTimersByTimeAsync(20)
            harness.movePointerOverNotes(press + COLUMN_WIDTH)
            await vi.advanceTimersByTimeAsync(20)
            harness.movePointerOverNotes(press + COLUMN_WIDTH * 2)
            const releasePosition = grabbed - 2
            const to = coastLanding(releasePosition, -4, harness.context.song.columns.length)
            harness.releasePointerOverNotes(press + COLUMN_WIDTH * 2)
            //REVERSED, and landing by the NEW chord alone: velocities REPLACE. Were the first
            //throw's +2px/ms still in the sum the landing would sit columns away from this one,
            //and the equality below is what would fail.
            expect(to).toBeLessThan(releasePosition)
            await aFrame()
            expect(harness.scrollPosition()).toBeLessThan(releasePosition)
            await vi.advanceTimersByTimeAsync(coastDurationMs(releasePosition, to) + 96)
            expect(harness.scrollPosition()).toBe(to)
            expect(harness.frameLoop().started).toBe(false)
        } finally {
            harness.destroy()
        }
    })

    it('the wheel catches a running Coast and follows its hardware delta without added physics', async () => {
        const harness = await mountFlickable()
        try {
            await throwLeft(harness, 3, 40, 20)
            const to = SELECTED + 9 //where this throw's Coast is headed - pinned in the first row
            await vi.advanceTimersByTimeAsync(320)
            const atWheel = harness.scrollPosition()
            expect(atWheel).toBeLessThan(to - 1) //mid-flight, so the step below is a takeover
            const directPosition = atWheel - 1
            const crossed = Math.floor(directPosition)
            const target = Math.round(directPosition)
            const before = harness.selectColumnCalls.length
            harness.wheelOverNotes(-COLUMN_WIDTH)
            //The Coast is gone immediately, and the selected column is the floor the exact
            //one-column hardware delta put under the line - no old landing participates.
            expect(harness.selectColumnCalls.slice(before)).toEqual([
                {index: crossed, ignoreAudio: true},
            ])
            flushPublished(harness)
            //The next frame applies that exact delta rather than evaluating another motion curve.
            await aFrame()
            expect(harness.scrollPosition()).toBeCloseTo(directPosition, 6)

            //Only after the hardware goes quiet does the ordinary nearest-column ease begin.
            await vi.advanceTimersByTimeAsync(
                WHEEL_SETTLE_IDLE_MS + SCROLL_EASE_MS + 64
            )
            expect(harness.scrollPosition()).toBe(target)
            expect(harness.frameLoop().started).toBe(false)
            expect(harness.selectColumnCalls.at(-1)).toEqual({index: target, ignoreAudio: true})
        } finally {
            harness.destroy()
        }
    })

    it("an external `selected` move abandons the Coast; the Coast's own round-trip does not", async () => {
        const harness = await mountFlickable()
        try {
            await throwLeft(harness, 3, 40, 20)
            await vi.advanceTimersByTimeAsync(320)
            //THE DISCRIMINATOR'S SURVIVING HALF: an update carrying exactly the column the Coast
            //last published is its own selectColumn coming back through Svelte, and the Coast
            //rides through it
            flushPublished(harness)
            const surviving = harness.scrollPosition()
            expect(harness.frameLoop().started).toBe(true)
            await aFrame()
            expect(harness.scrollPosition()).toBeGreaterThan(surviving)

            //ANY OTHER `selected` is an external jump - a breakpoint button, an undo, a shortcut
            //- and the Coast is abandoned for the snap those paths expect: at once, silently
            const before = harness.selectColumnCalls.length
            harness.context.song.selected = 70
            harness.push()
            expect(harness.scrollPosition()).toBe(70)
            expect(harness.frameLoop().started).toBe(false)
            expect(harness.selectColumnCalls.slice(before)).toEqual([])
            //...and stays abandoned: nothing coasts on toward the old landing afterwards
            await vi.advanceTimersByTimeAsync(2500)
            expect(harness.scrollPosition()).toBe(70)
        } finally {
            harness.destroy()
        }
    })

    it('turning smooth scrolling off mid-Coast settles on the last published column, not the landing', async () => {
        const harness = await mountFlickable()
        try {
            await throwLeft(harness, 3, 40, 20)
            const to = SELECTED + 9
            await vi.advanceTimersByTimeAsync(320)
            flushPublished(harness)
            const published = harness.context.song.selected
            //mid-flight, so the two candidate landings genuinely differ: settling on the TARGET
            //here would teleport the canvas across every column in between
            expect(published).toBeLessThan(to)
            harness.context.props.smoothScroll = false
            harness.push()
            //NO TIMER ADVANCE: the mode has no eased motion, so the death is instantaneous - and
            //it lands on the column the rest of the composer already agrees on
            expect(harness.scrollPosition()).toBe(published)
            expect(harness.frameLoop().started).toBe(false)
            await vi.advanceTimersByTimeAsync(1000)
            expect(harness.scrollPosition()).toBe(published)
        } finally {
            harness.destroy()
        }
    })

    it('a fast release while the song plays settles: the transport outranks momentum', async () => {
        const context = makeContext()
        context.props.smoothScroll = true
        context.props.isPlaying = false
        const harness = await mount(context)
        try {
            harness.push()
            harness.context.props.playbackAnchorGeneration += 1
            harness.context.props.playbackColumnStartMs = performance.now()
            harness.context.props.isPlaying = true
            harness.push()
            //mid-glide, mid-column: the state a drag on a playing song actually starts from
            await vi.advanceTimersByTimeAsync(WHOLE_COLUMN_MS / 2)
            const start = CANVAS_WIDTH / 2
            harness.pressPointerOverNotes(start)
            //a column every 16ms - a 5px/ms chord, fresh to the last sample
            for (let step = 1; step <= 5; step++) {
                await vi.advanceTimersByTimeAsync(16)
                harness.movePointerOverNotes(start - COLUMN_WIDTH * step)
            }
            await aFrame()
            const releasePosition = harness.scrollPosition()
            const before = harness.selectColumnCalls.length
            harness.releasePointerOverNotes(start - COLUMN_WIDTH * 5)
            //NO Coast for it: one rounded settle, exactly the release every drag on a playing
            //song has always had
            const target = Math.round(releasePosition)
            expect(harness.selectColumnCalls.slice(before)).toEqual([
                {index: target, ignoreAudio: true},
            ])
            expect(harness.forceAnchorCalls).toContain(target)
            await vi.advanceTimersByTimeAsync(SCROLL_EASE_MS + 32)
            expect(harness.scrollPosition()).toBe(target)
            //no publish stream followed - the landing would be ten columns on had this coasted
            expect(harness.selectColumnCalls.slice(before)).toEqual([
                {index: target, ignoreAudio: true},
            ])
            //...and the transport takes the position back: the settle's flush is a discontinuity
            //that re-anchors the glide at its supplied boundary
            harness.context.props.playbackAnchorGeneration += 1
            harness.context.props.playbackColumnStartMs = performance.now()
            harness.context.song.selected = target
            harness.push()
            expect(harness.scrollPosition()).toBe(target)
            await vi.advanceTimersByTimeAsync(WHOLE_COLUMN_MS / 2)
            const resumed = harness.scrollPosition()
            expect(resumed).toBeGreaterThan(target)
            expect(resumed).toBeLessThan(target + 1)
        } finally {
            harness.destroy()
        }
    })

    it('a pointercancel with fresh fast samples never coasts; the same gesture pointerup-released does', async () => {
        const harness = await mountFlickable()
        try {
            const start = CANVAS_WIDTH / 2
            const columns = harness.context.song.columns.length
            //FIRST, THE CONTROL: this exact gesture released properly coasts - so the settle
            //below is the cancel's doing, not the samples falling short of the threshold
            harness.pressPointerOverNotes(start)
            await vi.advanceTimersByTimeAsync(16)
            harness.movePointerOverNotes(start - COLUMN_WIDTH)
            await vi.advanceTimersByTimeAsync(16)
            harness.movePointerOverNotes(start - COLUMN_WIDTH * 2)
            harness.releasePointerOverNotes(start - COLUMN_WIDTH * 2)
            const controlTo = coastLanding(SELECTED + 2, 5, columns)
            expect(controlTo).toBeGreaterThan(SELECTED + 2)
            await vi.advanceTimersByTimeAsync(coastDurationMs(SELECTED + 2, controlTo) + 96)
            expect(harness.scrollPosition()).toBe(controlTo)
            harness.context.song.selected = controlTo
            harness.push()

            //NOW THE SAME THROW ENDED BY THE OS - an edge swipe, palm rejection. pixi hears no
            //event for it at all, so this is the window listener's alone: the gesture was
            //interrupted, its velocity is not a throw the user made, and it settles.
            harness.pressPointerOverNotes(start)
            await vi.advanceTimersByTimeAsync(16)
            harness.movePointerOverNotes(start - COLUMN_WIDTH)
            await vi.advanceTimersByTimeAsync(16)
            harness.movePointerOverNotes(start - COLUMN_WIDTH * 2)
            const before = harness.selectColumnCalls.length
            harness.cancelPointer()
            expect(harness.selectColumnCalls.slice(before)).toEqual([
                {index: controlTo + 2, ignoreAudio: true},
            ])
            await vi.advanceTimersByTimeAsync(SCROLL_EASE_MS + 64)
            expect(harness.scrollPosition()).toBe(controlTo + 2)
            expect(harness.frameLoop().started).toBe(false)
            //...and stays: no Coast wakes up later, nothing further is published
            await vi.advanceTimersByTimeAsync(2500)
            expect(harness.scrollPosition()).toBe(controlTo + 2)
            expect(harness.selectColumnCalls.slice(before)).toHaveLength(1)
            //and the canvas follows the state again - the OS taking the pointer froze nothing
            harness.context.song.selected = controlTo + 5
            harness.push()
            expect(harness.scrollPosition()).toBe(controlTo + 5)
        } finally {
            harness.destroy()
        }
    })

    it('with smooth scrolling off a fast release never coasts, and every sample is a whole column', async () => {
        const context = makeContext()
        context.props.smoothScroll = false
        context.props.isPlaying = false
        const harness = await mount(context)
        try {
            harness.push()
            const start = CANVAS_WIDTH / 2
            const seen: number[] = []
            const sample = () => seen.push(harness.scrollPosition())
            harness.pressPointerOverNotes(start)
            sample()
            //a real throw's cadence - a column every 16ms is 5px/ms, fresh to the last sample -
            //where the existing invariant row's mixed gesture is not reliably over the threshold
            for (let step = 1; step <= 3; step++) {
                await vi.advanceTimersByTimeAsync(16)
                harness.movePointerOverNotes(start - COLUMN_WIDTH * step)
                sample()
            }
            const before = harness.selectColumnCalls.length
            harness.releasePointerOverNotes(start - COLUMN_WIDTH * 3)
            sample()
            //arrived AT ONCE, loop stopped, one restated settle - the shape every snap release
            //has, asserted before any timer advance
            expect(harness.scrollPosition()).toBe(SELECTED + 3)
            expect(harness.frameLoop().started).toBe(false)
            expect(harness.selectColumnCalls.slice(before)).toEqual([
                {index: SELECTED + 3, ignoreAudio: true},
            ])
            //...and nothing smooth wakes up afterwards: sampled across the whole stretch the
            //Coast would have run, the integral-position invariant holds against a genuine Flick
            for (let step = 0; step < 20; step++) {
                await aFrame()
                sample()
            }
            expect(seen.every(Number.isInteger)).toBe(true)
            expect(new Set(seen).size).toBeGreaterThan(1)
            expect(harness.scrollPosition()).toBe(SELECTED + 3)
            expect(harness.selectColumnCalls.slice(before)).toHaveLength(1)
        } finally {
            harness.destroy()
        }
    })

    it('a recording started mid-Coast rests the canvas, and nothing resumes when it ends', async () => {
        const harness = await mountFlickable()
        try {
            await throwLeft(harness, 3, 40, 20)
            await vi.advanceTimersByTimeAsync(320)
            flushPublished(harness)
            const published = harness.context.song.selected
            const before = harness.selectColumnCalls.length
            //RECORDING OUTRANKS EVERYTHING: the Coast is dropped and the loop stops dead - a
            //frame taken here is a stall in the file the user is recording
            harness.context.props.isRecordingAudio = true
            harness.push()
            expect(harness.frameLoop().started).toBe(false)
            const idle = harness.frameLoop()
            await vi.advanceTimersByTimeAsync(1000)
            expect(harness.frameLoop().frames).toBe(idle.frames)
            //...and coming out of it parks on `selected` - the column the Coast last published,
            //the one the rest of the composer agrees on - with no Coast waking back up
            harness.context.props.isRecordingAudio = false
            harness.push()
            expect(harness.scrollPosition()).toBe(published)
            expect(harness.frameLoop().started).toBe(false)
            await vi.advanceTimersByTimeAsync(2500)
            expect(harness.scrollPosition()).toBe(published)
            expect(harness.selectColumnCalls.slice(before)).toEqual([])
        } finally {
            harness.destroy()
        }
    })
})

// ---------------------------------------------------------------------------------------------
// A RIGHT DRAG'S EDGE CREEP, read at the frame's time (CONTEXT.md: Carried Note). The creep is the
// one motion here that INTEGRATES a speed over the time between frames, from a stamp its first push
// into the band makes in a handler. A frame that began before that stamp must neither creep nor
// move the stamp back, or the next frame creeps over time from before the push.
// ---------------------------------------------------------------------------------------------
describe("a right drag's edge creep", () => {
    it('creeps only over the time since the push, even on a frame that began before it', async () => {
        const context = makeContext()
        context.props.smoothScroll = true
        context.props.isPlaying = false
        const harness = await mount(context)
        try {
            harness.push()
            //nothing has run a frame for a while, so the frame below is later than the last one
            await vi.advanceTimersByTimeAsync(40)
            const y = harness.geometry().height / 2
            harness.rightPressOverNotes(CANVAS_WIDTH / 2, y)
            const pushedAt = performance.now()
            //deep in the right band: the drag lifts the note and the push starts the creep
            harness.moveRightPointer(CANVAS_WIDTH - 2, y)
            expect(harness.frameLoop().started).toBe(true)
            const at = harness.scrollPosition()
            //THE FRAME THAT BEGAN 6ms BEFORE THE PUSH was handled: no creep at all
            page.runFrame(pushedAt - 6)
            expect(harness.scrollPosition()).toBe(at)
            //...then 4ms after it, and a whole frame after that: the two creeps stand as 4 to 16,
            //which they would not (10 to 16) if the early frame had moved the stamp back
            page.runFrame(pushedAt + 4)
            const first = harness.scrollPosition() - at
            page.runFrame(pushedAt + 20)
            const second = harness.scrollPosition() - at - first
            expect(first).toBeGreaterThan(0)
            expect(first / second).toBeCloseTo(4 / 16, 9)
            harness.releaseRightPointer()
        } finally {
            harness.destroy()
        }
    })
})

describe('Playhead variant config', () => {
    const originalVariant = {...COMPOSER_PLAYHEAD_CONFIG.variant}

    afterEach(() => {
        COMPOSER_PLAYHEAD_CONFIG.variant = {...originalVariant}
    })

    //ONE VARIANT PER VIEW PER TRANSPORT STATE (spec §6): the Compressed View ships the rectangle
    //around the column it is on at STANDBY and the arrowheaded bar while the transport runs, and
    //the Pro View ships the bar in both - see PART NINE for the pro side. The two drawing rows
    //below drive the compressed harness through both shapes, because the drawing itself is shared;
    //they each set BOTH cells so the shape under test does not depend on the harness' transport.
    it('ships the rectangle at standby and the line while playing in the Compressed View, and the line throughout in the Pro View', () => {
        expect(COMPOSER_PLAYHEAD_CONFIG.variant).toEqual({
            compressed: {playing: 'line', standby: 'rectangle'},
            pro: {playing: 'line', standby: 'line'},
        })
    })

    it('draws a rectangle wrapping the whole column when variant is rectangle', async () => {
        COMPOSER_PLAYHEAD_CONFIG.variant = {
            ...originalVariant,
            compressed: {playing: 'rectangle', standby: 'rectangle'},
        }
        const harness = await mount()
        try {
            const {canvasWidth, columnWidth, height} = harness.geometry()
            const centre = canvasWidth / 2
            const playhead = harness.paintedScene().notes.playhead
            expect(playhead.ops).toEqual([
                //half a grid line (GRID_LINE_WIDTH / 2) left of the column's start: the frame's
                //strokes are centred on the grid lines the eye sees, which each column draws inside
                //its own right edge
                ['roundRect', centre - 0.5, 1.5, columnWidth, height - 3, 4],
                ['stroke', {width: 3, color: ThemeProvider.get('accent').rgbNumber(), alpha: 0.9}],
            ])
        } finally {
            harness.destroy()
        }
    })

    it('draws a line with arrows when variant is line', async () => {
        COMPOSER_PLAYHEAD_CONFIG.variant = {
            ...originalVariant,
            compressed: {playing: 'line', standby: 'line'},
        }
        const harness = await mount()
        try {
            const {canvasWidth, height} = harness.geometry()
            const centre = canvasWidth / 2
            const playhead = harness.paintedScene().notes.playhead
            expect(playhead.ops).toEqual([
                ['rect', centre - 1.5, 0, 3, height],
                ['fill', {color: ThemeProvider.get('accent').rgbNumber(), alpha: 0.9}],
                ['poly', [centre - 6, 0, centre + 6, 0, centre, 8]],
                ['poly', [centre - 6, height, centre + 6, height, centre, height - 8]],
                ['fill', {color: ThemeProvider.get('accent').rgbNumber(), alpha: 1}],
            ])
        } finally {
            harness.destroy()
        }
    })

    /**
     * THE LAYERING, read off the ops as a SEQUENCE rather than as a literal list - the row above
     * already pins the geometry, and this one has to keep failing for the right reason after that
     * geometry changes. What it guards is a bug the composer shipped with: pixi triangulates each
     * queued primitive on its own and bakes the fill's alpha into that primitive's vertices, so
     * shapes filled TOGETHER still blend twice where they overlap. At 0.9 each, the bar's 3px
     * column printed through the arrowheads at 0.99 against their 0.9 wings - a stripe down each
     * triangle that read as the line being drawn ON TOP of its own arrowheads.
     *
     * So the bar must be filled FIRST and the arrowheads must be OPAQUE. Order alone fixes
     * nothing (two coats of one colour commute), which is why both halves are asserted here.
     * Merging the two fills back into one as a "cleanup" is the regression this catches, and it
     * is invisible in every other assertion in this file.
     */
    it('fills the bar first and lays the arrowheads over it opaque, in one colour', async () => {
        COMPOSER_PLAYHEAD_CONFIG.variant = {
            ...originalVariant,
            compressed: {playing: 'line', standby: 'line'},
        }
        const harness = await mount()
        try {
            const ops = harness.paintedScene().notes.playhead.ops as unknown[][]
            expect(ops.map(op => op[0])).toEqual(['rect', 'fill', 'poly', 'poly', 'fill'])
            const [bar, arrows] = ops
                .filter(op => op[0] === 'fill')
                .map(op => op[1] as {color: number, alpha: number})
            //the bar keeps the translucency it has always had, the same one the Column Ruler flag
            //carries (PART TEN reads that flag's own alpha, which this must not move)
            expect(bar.alpha).toBe(0.9)
            //and the triangles are opaque, which is what covers the overlap outright instead of
            //tinting it a second time
            expect(arrows.alpha).toBe(1)
            //ONE COLOUR ACROSS BOTH: the split is about alpha and order, and a second fill that
            //stopped following the theme would leave the mark two-tone on a theme edit
            expect(bar.color).toBe(ThemeProvider.get('accent').rgbNumber())
            expect(arrows.color).toBe(bar.color)
        } finally {
            harness.destroy()
        }
    })

    /**
     * THE SWAP ITSELF, on the SHIPPED table rather than on a table this test wrote - the two rows
     * above pin each shape with both cells forced, which is exactly the arrangement that cannot
     * see the transport axis at all. A renderer that read `standby` unconditionally would satisfy
     * every other expectation in this file (the scene comparisons and the glide row all run
     * stopped) and leave the composer showing a box parked over the notes for the whole of
     * playback.
     *
     * It runs in SNAP mode, where the mark is hidden, for two reasons: the geometry is drawn
     * either way (`visible` is the only thing the mode carries - see expectedPlayhead), and with
     * nothing on screen to show, the flip must cost NO render. That is the same claim the repaint
     * table's `only isPlaying changed` row makes, stated here where the drawing that happens
     * underneath it is also read.
     */
    it('swaps the mark on the transport flip, in both directions and without a render', async () => {
        const harness = await mount()
        try {
            const {canvasWidth, columnWidth, height} = harness.geometry()
            const centre = canvasWidth / 2
            const accent = ThemeProvider.get('accent').rgbNumber()
            const line = [
                ['rect', centre - 1.5, 0, 3, height],
                ['fill', {color: accent, alpha: 0.9}],
                ['poly', [centre - 6, 0, centre + 6, 0, centre, 8]],
                ['poly', [centre - 6, height, centre + 6, height, centre, height - 8]],
                ['fill', {color: accent, alpha: 1}],
            ]
            const rectangle = [
                ['roundRect', centre - 0.5, 1.5, columnWidth, height - 3, 4],
                ['stroke', {width: 3, color: accent, alpha: 0.9}],
            ]
            const drawn = () => harness.paintedScene().notes.playhead.ops

            //the harness mounts PLAYING, so init drew the running mark
            expect(harness.context.props.isPlaying).toBe(true)
            expect(drawn()).toEqual(line)

            const beforeStop = harness.renders()
            harness.context.props.isPlaying = false
            harness.push()
            expect(drawn()).toEqual(rectangle)
            expect(harness.renders()).toBe(beforeStop)

            const beforePlay = harness.renders()
            harness.context.props.isPlaying = true
            harness.push()
            expect(drawn()).toEqual(line)
            expect(harness.renders()).toBe(beforePlay)

            //...and an update that moves no transport redraws nothing: the guard, which is what
            //keeps a GraphicsContext rebuild off every playback tick
            harness.push()
            expect(drawn()).toEqual(line)
            expect(harness.renders()).toBe(beforePlay)
        } finally {
            harness.destroy()
        }
    })
})

describe('Timeline viewport middle indicator line', () => {
    it('draws a vertical line in the middle of the viewport', async () => {
        const harness = await mount()
        try {
            const scene = harness.paintedScene()
            const viewport = scene.timeline.viewport
            const {stripWidth, timelineHeight, columnWidth, canvasWidth} = harness.geometry()
            const timelineColumnWidth = stripWidth / harness.context.song.columns.length
            const columnsOnScreen = canvasWidth / columnWidth
            const viewportWidth = Math.floor(timelineColumnWidth * columnsOnScreen)
            expect(viewport.ops).toEqual([
                ['roundRect', 0, 0, viewportWidth, timelineHeight - 3, 6],
                ['moveTo', viewportWidth / 2, 0],
                ['lineTo', viewportWidth / 2, timelineHeight - 3],
                ['stroke', {
                    width: 3,
                    color: ThemeProvider.get('composer_accent').rgb().rgbNumber(),
                    alpha: 0.8,
                }],
            ])
        } finally {
            harness.destroy()
        }
    })
})

describe('Audio recording does not render notes or timeline and avoids rendering updates', () => {
    it('hides timeline strip and performs no rendering updates during recording ticks', async () => {
        const harness = await mount()
        try {
            harness.context.props.isRecordingAudio = true
            harness.push()
            const scene = harness.paintedScene()
            expect(scene.notes.columns).toEqual([])
            expect(scene.notes.playhead.visible).toBe(false)
            expect(scene.timeline.strip.visible).toBe(false)

            const initialRenders = harness.renders()
            // Transport ticks arrive during recording
            for (let i = 0; i < 5; i++) {
                harness.context.song.selected += 1
                harness.push()
            }
            // No renders happened during recording ticks
            expect(harness.renders()).toBe(initialRenders)

            // Once recording finishes, canvas and timeline are restored with a full render
            harness.context.props.isRecordingAudio = false
            harness.push()
            const restoredScene = harness.paintedScene()
            expect(restoredScene.notes.columns.length).toBeGreaterThan(0)
            expect(restoredScene.timeline.strip.visible).toBe(true)
            expect(harness.renders()).toBeGreaterThan(initialRenders)
        } finally {
            harness.destroy()
        }
    })
})

// ---------------------------------------------------------------------------------------------
// PART NINE: THE PRO VIEW'S INPUT (spec §7, phase D).
//
// The same pointer stream PART SEVEN drives, over a canvas where a tap no longer picks a column: it
// EDITS the cell under it, a hold opens the duration popover, and - with the View Lock open - a drag
// pans the frame vertically as well (CONTEXT.md: Pro View, View Lock).
//
// WHAT THESE ROWS CAN SEE, and what they cannot. The renderer's job here is MECHANICAL - resolve a
// column and a Note Number, hand them over - so the two callbacks below are the whole observable
// surface for a tap, and the CAMERA is observed through them too: what a tap at a fixed screen point
// resolves to IS where the camera is, which is a stronger reading than a private field would be. What
// the tap then does to the song is Composer.svelte's and is not reachable from here; the decision it
// makes is pinned in test/composerInput.test.ts, and the row resolution both sides share is pinned in
// test/proViewGeometry.test.ts.
//
// mount() above cannot serve: it asserts the Compressed View's three-child stage, and a Pro View
// stage carries six (the zone's framing, the offscreen-note arrows and the row-label strip join
// it). The harness below is deliberately small - it reads no scene at all.
describe('the Pro View pointer', () => {
    /**
     * A pro renderer over the same fixture song, with the two Pro View callbacks recorded.
     *
     * `takeLongPress` is what Composer.svelte answers when a hold reaches it - true where a popover
     * would open, false where it would not (an empty cell, or any cell while the song plays) - and
     * flipping it is how the rows below state that an unconsumed hold still releases as a tap.
     */
    async function mountPro(
        options: {
            viewLocked?: boolean
            smoothScroll?: boolean
            takeLongPress?: boolean
            keyboardRaised?: boolean
        } = {}
    ) {
        const song = makeSong()
        const canvasEl = document.createElement('div')
        document.body.append(canvasEl)
        let viewLocked = options.viewLocked ?? true
        let takeLongPress = options.takeLongPress ?? true
        //the keyboard sheet, which changes ONE thing about this surface: a settled tap puts it down
        //instead of editing (spec §2). A drag is untouched - that is the point of the rule.
        let keyboardRaised = options.keyboardRaised ?? false
        let dismissals = 0
        let unlocks = 0
        const taps: {column: number, number: number}[] = []
        const longPresses: {
            column: number
            number: number
            rect: {x: number, y: number, width: number, height: number}
        }[] = []
        //the taken hold's span drag: every report is ABSOLUTE travel from the press origin
        const longPressDrags: number[] = []
        //...and how many times a taken hold has ENDED (CONTEXT.md: Duration Hold)
        let longPressEnds = 0
        //every camera report the vertical scrollbar would have been handed, in order
        const proScrolls: ProScroll[] = []
        const selectColumnCalls: number[] = []
        let height = 0
        let timelineHeight = 0
        const state = (): ComposerRendererState => ({
            columns: song.columns,
            structureVersion: song.structureVersion,
            isPlaying: false,
            playbackColumnStartMs: performance.now(),
            playbackAnchorGeneration: 0,
            isRecordingAudio: false,
            instruments: song.instruments,
            songPitch: song.pitch,
            selected: song.selected,
            currentLayer: 0,
            beatMarks: 3,
            columnsPerCanvas: COLUMNS_PER_CANVAS,
            proView: true,
            viewLocked,
            keyboardRaised,
            noteNameType: 'Note name',
            breakpoints: song.breakpoints,
            selectedColumns: [],
            cutColumns: NO_CUT_COLUMNS,
            smoothScroll: options.smoothScroll ?? false,
            bpm: BPM,
        })
        const appsBefore = pixi.applications.length
        const loopsBefore = frameLoops.length
        const renderer = new ComposerRenderer(canvasEl, state(), {
            selectColumn: index => selectColumnCalls.push(index),
            toggleBreakpoint: () => {},
            onGeometryChange: reported => {
                height = reported.height
                timelineHeight = reported.timelineHeight
            },
            onProCellTap: (column, number) => taps.push({column, number}),
            onProCellLongPress: (column, number, rect) => {
                longPresses.push({column, number, rect})
                return takeLongPress
            },
            onProCellLongPressDrag: deltaX => longPressDrags.push(deltaX),
            //CONTEXT.md: Duration Hold - the finger that opened the popover came up. Counted rather
            //than acted on: what Composer.svelte does with it (stop letting the selection move the
            //span, dismiss on the next column change) is not this class's business.
            onProCellLongPressEnd: () => {
                longPressEnds++
            },
            onKeyboardDismiss: () => {
                keyboardRaised = false
                dismissals++
            },
            //THE ZOOM'S OWN CALLBACK (spec §7, user revision 2026-08-22): a pinch or a ctrl+wheel is
            //the user taking the frame, so the padlock follows it. Recorded AND applied, the way the
            //dismissal above is - Composer.svelte flips the same state this harness holds.
            onViewUnlock: () => {
                viewLocked = false
                unlocks++
            },
            onProScroll: scroll => proScrolls.push(scroll),
        })
        await renderer.init()
        //the cache debounce, exactly as mount() waits it out - without a cache nothing paints and
        //applyCameraY has nothing to move
        await vi.advanceTimersByTimeAsync(180)
        const [app] = pixi.applications.slice(appsBefore)
        //the Pro View's stage: columns, the add-page button, the zone's framing, the offscreen-note
        //arrows, the add-page button's plus, the playhead, the COLUMN RULER's band, the row-label
        //strip, the mini-timeline. Stated here for the reason mount() states its own five - the
        //LAST child is what pixi hit-tests first, and the notes container being [0] is what the
        //emits below reach.
        //
        //The add-page button sits right over the columns and UNDER the zone's dim and lines, which
        //frame it the way they frame a column; its plus is OVER them, so the camera can never leave
        //it dimmed. The ruler remains later than the notes container,
        //which lets its press win over a note. The row-label strip is later still so its backing
        //and pitch labels draw above the ruler at the left edge; eventMode `none` makes that a
        //draw-order relationship only. The timeline is last and keeps deciding first over its own
        //band. PART TEN reads the band through this same index and PART ELEVEN presses it.
        expect(app.stage.children).toHaveLength(9)
        const notesColumns = app.stage.children[0]
        expect(app.stage.children[1].children.map(child => child.kind)).toEqual(['graphics'])
        expect(app.stage.children[4].children.map(child => child.kind)).toEqual(['graphics'])
        const proStrip = app.stage.children[7]

        //THE VIEW FUNCTION, restated from the same modules the renderer reads it from (see this
        //part's import note): the axis this song draws on, the row height this region gives EVERY
        //layer (the game's canonical fit, capped at its note size - spec §4's 2026-08-27
        //revision), and the camera the LOCKED framing puts on a layer's Editable Zone.
        const zoneOf = (layer = 0) =>
            editableZone(
                song.instruments[layer].name,
                effectiveTrackPitch(song.instruments[layer], song.pitch)
            )
        const rowHeight = proRowHeight({notesRegionHeight: height})
        const axis: ProViewAxis = proViewAxis(songNumberSpan(song.columns))
        const notesTop = composerNotesRegionY(true, timelineHeight)
        const lockedCamera = (layer = 0) =>
            lockedCameraY({
                axis,
                zone: zoneOf(layer),
                rowHeight,
                notesRegionHeight: height,
            })
        /** The canvas x of a column's middle - the playhead sits at a QUARTER of the width in this view. */
        const xOfColumn = (column: number) =>
            CANVAS_WIDTH * 0.25 + (column - song.selected) * COLUMN_WIDTH + COLUMN_WIDTH / 2
        /** The canvas y of a Note Number's row centre, at a given camera. */
        const yOfNumber = (number: number, cameraY: number) =>
            notesTop + (rowForNumber(axis, number) + 0.5) * rowHeight - cameraY
        /** The Note Number a canvas y stands for at a given camera - the tap's own oracle. */
        const numberAt = (y: number, cameraY: number) =>
            numberAtY({axis, y: y - notesTop, cameraY, rowHeight})

        return {
            song,
            taps,
            longPresses,
            longPressDrags,
            selectColumnCalls,
            axis,
            rowHeight,
            height,
            notesTop,
            lockedCamera,
            xOfColumn,
            yOfNumber,
            numberAt,
            stripWidth: () => proStripWidth(rowHeight),
            noteSprites(columnIndex = song.selected): {y: number, height: number, visible: boolean}[] {
                const column = drawnViews(notesColumns).find(
                    child => Math.round(child.x / COLUMN_WIDTH) === columnIndex
                )
                //the note sprites come after the tail Graphics and the tail sprites, which are the
                //ones on pixi's white texture
                const children = column?.children ?? []
                const tailsAt = children.findIndex(child => child.kind === 'graphics')
                return children.slice(tailsAt + 1).filter(child => child.texture !== pixi.Texture.WHITE).map(sprite => ({
                    y: sprite.y,
                    height: (sprite as unknown as {height: number}).height,
                    visible: draws(sprite),
                }))
            },
            tailRects(columnIndex = song.selected): number[][] {
                const column = drawnViews(notesColumns).find(
                    child => Math.round(child.x / COLUMN_WIDTH) === columnIndex
                )
                const children = column?.children ?? []
                const tailsAt = children.findIndex(child => child.kind === 'graphics')
                if (tailsAt === -1) return []
                const tails = children.slice(tailsAt + 1).filter(child => child.texture === pixi.Texture.WHITE)
                return describeTails(children[tailsAt], tails)
                    .ops.filter((op): op is unknown[] => Array.isArray(op) && op[0] === 'rect')
                    .map(op => op.slice(1) as number[])
            },
            /** The SHOWN row bands of a column as [x, y, width, height], in paint order. */
            bandRects(columnIndex = song.selected): number[][] {
                const column = drawnViews(notesColumns).find(
                    child => Math.round(child.x / COLUMN_WIDTH) === columnIndex
                )
                const mesh = column?.children.find(child => child.kind === 'meshes')
                return mesh
                    ? describeBands(mesh, new Map()).map(band => [band.x, band.y, band.width, band.height])
                    : []
            },
            columnBackground(columnIndex = song.selected): {y: number, height: number} | null {
                const column = drawnViews(notesColumns).find(
                    child => Math.round(child.x / COLUMN_WIDTH) === columnIndex
                )
                const background = column?.children[0] as unknown as
                    | {y: number, height: number}
                    | undefined
                return background ? {y: background.y, height: background.height} : null
            },
            stripBackgroundRects(): number[][] {
                const background = proStrip.children[0] as unknown as {ops?: unknown[][]}
                return (background.ops ?? [])
                    .filter(op => op[0] === 'rect')
                    .map(op => op.slice(1) as number[])
            },
            stripLabels(): {y: number, visible: boolean}[] {
                return proStrip.children
                    .filter(child => child.kind === 'text')
                    .map(child => ({y: child.y, visible: child.visible}))
            },
            longPressEnds: () => longPressEnds,
            dismissals: () => dismissals,
            unlocks: () => unlocks,
            proScrolls,
            /** The vertical scrollbar's own call: a thumb drag's move, or (`smooth`) a track press. */
            scrollTo(cameraY: number, smooth = false) {
                renderer.scrollProCameraTo(cameraY, smooth)
            },
            /** A plain wheel over the scrollbar, which ComposerCanvas.svelte forwards as it came. */
            wheelScrollbar(deltaY: number) {
                renderer.wheelProScrollbar(
                    new WheelEvent('wheel', {deltaY, deltaMode: WheelEvent.DOM_DELTA_PIXEL})
                )
            },
            /**
             * Which offscreen-zone arrow is drawn, read from the arrow Graphics' own ops (stage
             * child 3, between the zone's framing and the playhead): a rounded shape whose TIP -
             * its first point - is in the region's top half is the up arrow, in the bottom half
             * the down one - drawProArrows.
             */
            arrows(): {top: boolean, bottom: boolean} {
                const ops = (app.stage.children[3] as {ops: unknown[][]}).ops
                const tips = ops
                    .filter(op => op[0] === 'roundShape')
                    .map(op => (op[1] as {x: number, y: number}[])[0].y)
                return {
                    top: tips.some(y => y < height / 2),
                    bottom: tips.some(y => y > height / 2),
                }
            },
            /** The row height the user's own zoom multiplies the shared fit to - see proRowHeight. */
            rowHeightAt: (zoom: number) => proRowHeight({notesRegionHeight: height, zoom}),
            /**
             * A ctrl+wheel over the notes canvas - what a browser delivers for a trackpad PINCH, and
             * the Pro View's zoom (spec §7). `canvasY` is the gesture's focal point: jsdom reports
             * `offsetY` as `clientY`, which is what the renderer reads.
             */
            /** A PLAIN wheel over the notes canvas - the song's own horizontal scroll, in both views. */
            wheelOverNotes(deltaY: number) {
                app.canvas.dispatchEvent(
                    new WheelEvent('wheel', {
                        deltaY,
                        deltaMode: WheelEvent.DOM_DELTA_PIXEL,
                        cancelable: true,
                    })
                )
            },
            wheelZoom(deltaY: number, canvasY: number) {
                const event = new WheelEvent('wheel', {
                    deltaY,
                    clientY: canvasY,
                    ctrlKey: true,
                    cancelable: true,
                })
                app.canvas.dispatchEvent(event)
                //the page must not zoom under the gesture - see handleWheel
                return event.defaultPrevented
            },
            /**
             * The mini-timeline's persistent viewport outline ops. PART ONE's compressed snapshot
             * pins the playhead mark inside it at HALF the outline's width; this view stands the
             * playhead a quarter across (ComposerRenderer.playheadXFraction), and the mark is that
             * same playhead seen through the strip's linear map, so it must move with it.
             */
            timelineViewportOps(): unknown[] {
                const strip = app.stage.children[app.stage.children.length - 1]
                const viewport = strip.children.find(
                    child =>
                        child.kind === 'graphics' &&
                        (child as {ops: unknown[]}).ops.some(
                            op => Array.isArray(op) && op[0] === 'roundRect'
                        )
                )
                return viewport ? (viewport as {ops: unknown[]}).ops : []
            },
            setViewLocked(locked: boolean) {
                viewLocked = locked
            },
            setKeyboardRaised(raised: boolean) {
                keyboardRaised = raised
            },
            push() {
                renderer.update(state())
                deliverAskedFrame(frameLoops[loopsBefore])
            },
            press(x: number, y: number, pointerId = PRIMARY_POINTER) {
                notesColumns.emit('pointerdown', {globalX: x, globalY: y, pointerId})
            },
            move(x: number, y: number, pointerId = PRIMARY_POINTER) {
                notesColumns.emit('pointermove', {globalX: x, globalY: y, pointerId})
            },
            release(x: number, y: number, pointerId = PRIMARY_POINTER) {
                notesColumns.emit('pointerup', {globalX: x, globalY: y, pointerId})
            },
            /** Press and release on one point with nothing in between - the settled tap. */
            tap(x: number, y: number) {
                notesColumns.emit('pointerdown', {globalX: x, globalY: y, pointerId: PRIMARY_POINTER})
                notesColumns.emit('pointerup', {globalX: x, globalY: y, pointerId: PRIMARY_POINTER})
            },
            /** A drag from one point to another, ending in a release on the far one. */
            drag(x: number, y: number, toX: number, toY: number) {
                notesColumns.emit('pointerdown', {globalX: x, globalY: y, pointerId: PRIMARY_POINTER})
                notesColumns.emit('pointermove', {
                    globalX: toX,
                    globalY: toY,
                    pointerId: PRIMARY_POINTER,
                })
                notesColumns.emit('pointerup', {globalX: toX, globalY: toY, pointerId: PRIMARY_POINTER})
            },
            destroy() {
                renderer.destroy()
                canvasEl.remove()
            },
        }
    }

    /** A Note Number the current layer can really voice, taken from the middle of its Editable Zone. */
    function addableNumber(harness: {song: ComposedSong}): number {
        const zone = editableZone(
            harness.song.instruments[0].name,
            effectiveTrackPitch(harness.song.instruments[0], harness.song.pitch)
        )
        return [...zone.numbers].sort((a, b) => a - b)[Math.floor(zone.numbers.size / 2)]
    }

    /**
     * Whether a Note Number falls on an INERT row: inside the current layer's Editable Zone and
     * voiced by no button of it. Those rows are the only ones paintProRowBands still shades since
     * the octave alternation was retired (2026-08-29), so they are what a test that needs a row with
     * a background of its own has to pick.
     */
    function isInertNumber(harness: {song: ComposedSong}, number: number): boolean {
        const zone = editableZone(
            harness.song.instruments[0].name,
            effectiveTrackPitch(harness.song.instruments[0], harness.song.pitch)
        )
        return number >= zone.min && number <= zone.max && !zone.numbers.has(number)
    }

    /** A throw fast enough to Coast, released on its last sampled point - PART EIGHT's own recipe. */
    async function throwAndCoast(
        harness: Awaited<ReturnType<typeof mountPro>>,
        y: number
    ): Promise<void> {
        const start = CANVAS_WIDTH * 0.25
        harness.press(start, y)
        for (let step = 1; step <= 3; step++) {
            await vi.advanceTimersByTimeAsync(20)
            harness.move(start - 40 * step, y)
        }
        harness.release(start - 120, y)
        await vi.advanceTimersByTimeAsync(64)
    }

    it('a settled tap reports the cell it landed on, and selects nothing', async () => {
        const harness = await mountPro()
        try {
            const column = SELECTED + 3
            const number = addableNumber(harness)
            harness.tap(harness.xOfColumn(column), harness.yOfNumber(number, harness.lockedCamera()))
            expect(harness.taps).toEqual([{column, number}])
            //THE WHOLE POINT of spec §2's "never column selection": the cursor stays where it was,
            //so an edit three columns away neither moves nor sounds the selection
            expect(harness.selectColumnCalls).toEqual([])
        } finally {
            harness.destroy()
        }
    })

    it('resolves the row under the pointer, one Note Number per row', async () => {
        const harness = await mountPro()
        try {
            const camera = harness.lockedCamera()
            const number = addableNumber(harness)
            for (const offset of [-2, -1, 0, 1, 2]) {
                harness.tap(harness.xOfColumn(SELECTED), harness.yOfNumber(number + offset, camera))
            }
            expect(harness.taps.map(tap => tap.number)).toEqual([
                number - 2,
                number - 1,
                number,
                number + 1,
                number + 2,
            ])
        } finally {
            harness.destroy()
        }
    })

    it('a tap on the row-label strip band reports nothing', async () => {
        const harness = await mountPro()
        try {
            const y = harness.yOfNumber(addableNumber(harness), harness.lockedCamera())
            harness.tap(harness.stripWidth() - 1, y)
            expect(harness.taps).toEqual([])
            //...and one pixel to its right is an ordinary cell again
            harness.tap(harness.stripWidth(), y)
            expect(harness.taps).toHaveLength(1)
        } finally {
            harness.destroy()
        }
    })

    it('the timeline viewport marks the playhead a quarter across, where this view stands it', async () => {
        const harness = await mountPro()
        try {
            const ops = harness.timelineViewportOps()
            const roundRect = ops.find(op => Array.isArray(op) && op[0] === 'roundRect') as
                | unknown[]
                | undefined
            const moveTo = ops.find(op => Array.isArray(op) && op[0] === 'moveTo') as
                | unknown[]
                | undefined
            expect(roundRect).toBeDefined()
            expect(moveTo).toBeDefined()
            //the outline's own width is roundRect's third argument; the mark stands at a QUARTER of
            //it in this view (playheadXFraction) - at the compressed middle it would be double this
            expect(moveTo?.[1]).toBe((roundRect?.[3] as number) * 0.25)
        } finally {
            harness.destroy()
        }
    })

    it('a press that travelled past the slop is a gesture, not a tap', async () => {
        const harness = await mountPro()
        try {
            const x = harness.xOfColumn(SELECTED)
            const y = harness.yOfNumber(addableNumber(harness), harness.lockedCamera())
            //vertically, where the LOCKED frame moves nothing at all - the press still stops being
            //a tap, because a tap here writes a note
            harness.drag(x, y, x, y + 20)
            expect(harness.taps).toEqual([])
        } finally {
            harness.destroy()
        }
    })

    it('a Catch halts the Coast and edits nothing', async () => {
        const harness = await mountPro({smoothScroll: true})
        try {
            const y = harness.yOfNumber(addableNumber(harness), harness.lockedCamera())
            await throwAndCoast(harness, y)
            //the Catch itself: a press on the travelling canvas, released without moving
            const start = CANVAS_WIDTH * 0.25
            harness.tap(start, y)
            expect(harness.taps).toEqual([])
        } finally {
            harness.destroy()
        }
    })

    it('a hold opens the popover on the cell it was held on, and swallows its own release', async () => {
        const harness = await mountPro()
        try {
            const column = SELECTED + 2
            const number = addableNumber(harness)
            const camera = harness.lockedCamera()
            const x = harness.xOfColumn(column)
            const y = harness.yOfNumber(number, camera)
            harness.press(x, y)
            await vi.advanceTimersByTimeAsync(COMPOSER_LONG_PRESS_MS)
            expect(harness.longPresses).toHaveLength(1)
            expect({
                column: harness.longPresses[0].column,
                number: harness.longPresses[0].number,
            }).toEqual({column, number})
            //THE CELL'S OWN BOX, in screen coordinates - what the popover anchors to when there is
            //no element to anchor to. jsdom measures the canvas at the origin, so this is the
            //canvas-space rect itself.
            const rect = harness.longPresses[0].rect
            expect({x: rect.x, width: rect.width, height: rect.height}).toEqual({
                x: x - COLUMN_WIDTH / 2,
                width: COLUMN_WIDTH,
                height: harness.rowHeight,
            })
            //the row's own top edge - to the float, since both sides are a camera subtracted from a
            //row multiple and the two spellings of that differ in the last bit
            expect(rect.y).toBeCloseTo(y - harness.rowHeight / 2, 9)
            harness.release(x, y)
            expect(harness.taps).toEqual([])
        } finally {
            harness.destroy()
        }
    })

    it('a taken hold keeps its finger: travel feeds the span drag, and nothing pans', async () => {
        const harness = await mountPro()
        try {
            const column = SELECTED + 1
            const number = addableNumber(harness)
            const x = harness.xOfColumn(column)
            const y = harness.yOfNumber(number, harness.lockedCamera())
            harness.press(x, y)
            await vi.advanceTimersByTimeAsync(COMPOSER_LONG_PRESS_MS)
            expect(harness.longPresses).toHaveLength(1)
            //ABSOLUTE travel from the press origin, re-reported per move - dragPopoverSpan's own
            //origin+delta contract, so a wander back restores the span it started at. The second
            //move wanders vertically too, and only its x is reported.
            harness.move(x + COLUMN_WIDTH, y)
            harness.move(x + COLUMN_WIDTH * 3, y + 40)
            harness.move(x - COLUMN_WIDTH, y)
            expect(harness.longPressDrags).toEqual([COLUMN_WIDTH, COLUMN_WIDTH * 3, -COLUMN_WIDTH])
            //...and none of that travel became a pan or a drag: the hold owns the rest of its press
            expect(harness.selectColumnCalls).toEqual([])
            harness.release(x - COLUMN_WIDTH, y)
            expect(harness.taps).toEqual([])
        } finally {
            harness.destroy()
        }
    })

    it('an untaken hold keeps its old meaning: travel pans, and feeds no span drag', async () => {
        const harness = await mountPro({takeLongPress: false})
        try {
            const number = addableNumber(harness)
            const x = harness.xOfColumn(SELECTED)
            const y = harness.yOfNumber(number, harness.lockedCamera())
            harness.press(x, y)
            await vi.advanceTimersByTimeAsync(COMPOSER_LONG_PRESS_MS)
            expect(harness.longPresses).toHaveLength(1)
            //past the slop and across two columns: the ordinary stage drag, exactly as before the
            //span-drag existed - the revision touches only the CONSUMED hold
            harness.move(x - COLUMN_WIDTH * 2, y)
            expect(harness.longPressDrags).toEqual([])
            expect(harness.selectColumnCalls.length).toBeGreaterThan(0)
            harness.release(x - COLUMN_WIDTH * 2, y)
            expect(harness.taps).toEqual([])
        } finally {
            harness.destroy()
        }
    })

    it('a hold nothing took still releases as a tap', async () => {
        const harness = await mountPro({takeLongPress: false})
        try {
            const number = addableNumber(harness)
            const x = harness.xOfColumn(SELECTED)
            const y = harness.yOfNumber(number, harness.lockedCamera())
            harness.press(x, y)
            await vi.advanceTimersByTimeAsync(COMPOSER_LONG_PRESS_MS)
            expect(harness.longPresses).toHaveLength(1)
            harness.release(x, y)
            expect(harness.taps).toEqual([{column: SELECTED, number}])
        } finally {
            harness.destroy()
        }
    })

    it('movement past the slop cancels a pending hold', async () => {
        const harness = await mountPro()
        try {
            const x = harness.xOfColumn(SELECTED)
            const y = harness.yOfNumber(addableNumber(harness), harness.lockedCamera())
            harness.press(x, y)
            await vi.advanceTimersByTimeAsync(COMPOSER_LONG_PRESS_MS / 2)
            harness.move(x + 30, y)
            await vi.advanceTimersByTimeAsync(COMPOSER_LONG_PRESS_MS)
            expect(harness.longPresses).toEqual([])
        } finally {
            harness.destroy()
        }
    })

    it('a Catch arms no hold: the press on a moving canvas is the grab', async () => {
        const harness = await mountPro({smoothScroll: true})
        try {
            const y = harness.yOfNumber(addableNumber(harness), harness.lockedCamera())
            await throwAndCoast(harness, y)
            harness.press(CANVAS_WIDTH * 0.25, y)
            await vi.advanceTimersByTimeAsync(COMPOSER_LONG_PRESS_MS)
            expect(harness.longPresses).toEqual([])
        } finally {
            harness.destroy()
        }
    })

    it('locked, a vertical drag moves the frame nowhere', async () => {
        const harness = await mountPro({viewLocked: true})
        try {
            const number = addableNumber(harness)
            const x = harness.xOfColumn(SELECTED)
            const y = harness.yOfNumber(number, harness.lockedCamera())
            harness.drag(x, y, x, y + harness.rowHeight * 4)
            //the same point still resolves the same row, which is the camera not having moved
            harness.tap(x, y)
            expect(harness.taps).toEqual([{column: SELECTED, number}])
        } finally {
            harness.destroy()
        }
    })

    it('unlocked, a drag pans the frame by exactly what the pointer travelled', async () => {
        const harness = await mountPro({viewLocked: false})
        try {
            const number = addableNumber(harness)
            const x = harness.xOfColumn(SELECTED)
            const y = harness.yOfNumber(number, harness.lockedCamera())
            const travel = harness.rowHeight * 3
            harness.drag(x, y, x, y + travel)
            //dragging DOWN brings higher numbers into the same screen point, one per row travelled
            harness.tap(x, y)
            expect(harness.taps).toEqual([
                {column: SELECTED, number: harness.numberAt(y, harness.lockedCamera() - travel)},
            ])
            expect(harness.taps[0].number).toBe(number + 3)
        } finally {
            harness.destroy()
        }
    })

    it('unlocked, the pan stops at the axis rather than running off it', async () => {
        const harness = await mountPro({viewLocked: false})
        try {
            const x = harness.xOfColumn(SELECTED)
            const y = harness.yOfNumber(addableNumber(harness), harness.lockedCamera())
            //far more travel than the axis has above the zone: the clamp is what stops it at 0
            harness.drag(x, y, x, y + harness.rowHeight * 1000)
            harness.tap(x, harness.notesTop + harness.rowHeight / 2)
            //camera 0 = the axis' top row at the region's top edge
            expect(harness.taps).toEqual([{column: SELECTED, number: harness.axis.max}])
        } finally {
            harness.destroy()
        }
    })

    // THE VERTICAL SCROLLBAR (ProViewScrollbar.svelte): a DOM element over the canvas that reads the
    // camera off onProScroll and moves it through scrollProCameraTo - the wheel's clamp and the
    // wheel's padlock. proViewGeometry's suite pins the thumb arithmetic; these rows pin the wiring.

    it('reports the camera to the scrollbar, and stays quiet while it holds still', async () => {
        const harness = await mountPro()
        try {
            expect(harness.proScrolls.at(-1)).toEqual({
                cameraY: harness.lockedCamera(),
                contentHeight: harness.axis.rowCount * harness.rowHeight,
                viewportHeight: harness.height,
            })
            const reports = harness.proScrolls.length
            harness.push()
            expect(harness.proScrolls.length).toBe(reports)
        } finally {
            harness.destroy()
        }
    })

    it('a scrollbar drag puts the camera where it asks, clamped, and unlocks the view once', async () => {
        const harness = await mountPro()
        try {
            harness.scrollTo(0)
            expect(harness.proScrolls.at(-1)!.cameraY).toBe(0)
            expect(harness.unlocks()).toBe(1)
            //read back through the tap oracle: camera 0 is the axis' top row at the region's top
            harness.tap(harness.xOfColumn(SELECTED), harness.notesTop + harness.rowHeight / 2)
            expect(harness.taps.at(-1)!.number).toBe(harness.axis.max)
            //past the far end the clamp holds it at the axis' bottom, and the padlock is not asked twice
            harness.scrollTo(1e9)
            expect(harness.proScrolls.at(-1)!.cameraY).toBeCloseTo(
                harness.axis.rowCount * harness.rowHeight - harness.height,
                6
            )
            expect(harness.unlocks()).toBe(1)
        } finally {
            harness.destroy()
        }
    })

    it('a grab of the thumb that moves nothing leaves a locked view locked', async () => {
        const harness = await mountPro()
        try {
            harness.scrollTo(harness.lockedCamera())
            expect(harness.unlocks()).toBe(0)
        } finally {
            harness.destroy()
        }
    })

    it('a press on the track eases the jump when smooth scrolling is on', async () => {
        const harness = await mountPro({smoothScroll: true})
        try {
            const from = harness.lockedCamera()
            harness.scrollTo(0, true)
            //nothing has moved yet: the frames carry it from here
            expect(harness.proScrolls.at(-1)!.cameraY).toBe(from)
            await vi.advanceTimersByTimeAsync(40)
            const midway = harness.proScrolls.at(-1)!.cameraY
            expect(midway).toBeGreaterThan(0)
            expect(midway).toBeLessThan(from)
            await vi.advanceTimersByTimeAsync(400)
            expect(harness.proScrolls.at(-1)!.cameraY).toBe(0)
            expect(harness.unlocks()).toBe(1)
        } finally {
            harness.destroy()
        }
    })

    it('never moves a camera ease the wrong way, or reads it before its start, on a frame that began before it', async () => {
        const harness = await mountPro({smoothScroll: true})
        try {
            //nothing has run a frame for a while, so the frame below is later than the last one
            await vi.advanceTimersByTimeAsync(40)
            const from = harness.lockedCamera()
            const pressedAt = performance.now()
            harness.scrollTo(0, true)
            //THE FRAME THAT BEGAN 6ms BEFORE the track press was handled: the ease's curve read at a
            //negative time is a step AWAY from 0, and the frame must find the camera where it was
            page.runFrame(pressedAt - 6)
            expect(harness.proScrolls.at(-1)!.cameraY).toBe(from)
            //...and from there only ever toward the target
            let previous = from
            for (let frame = 0; frame < 40; frame++) {
                await vi.advanceTimersByTimeAsync(16)
                const cameraY = harness.proScrolls.at(-1)!.cameraY
                expect(cameraY).toBeLessThanOrEqual(previous)
                expect(cameraY).toBeGreaterThanOrEqual(0)
                previous = cameraY
            }
            expect(previous).toBe(0)
        } finally {
            harness.destroy()
        }
    })

    it('a wheel over the scrollbar pans the frame vertically, with no shift held', async () => {
        const harness = await mountPro({viewLocked: false})
        try {
            const from = harness.proScrolls.at(-1)!.cameraY
            harness.wheelScrollbar(harness.rowHeight * 2)
            expect(harness.proScrolls.at(-1)!.cameraY).toBeCloseTo(from + harness.rowHeight * 2, 6)
            //...and the song did not scroll: this wheel never reached handleWheel
            expect(harness.selectColumnCalls).toEqual([])
        } finally {
            harness.destroy()
        }
    })

    it('keeps a whole row behind the ruler until it is completely above it', async () => {
        const harness = await mountPro({viewLocked: false})
        try {
            //Choose a row with camera travel on both sides, then put a real current-layer note and
            //span there. It is deliberately NOT required to be a shaded row any more: the octave
            //alternation was retired 2026-08-29, and everything the camera can bring to the top edge
            //in this fixture is above the current layer's Editable Zone and so carries no band of
            //its own. The row-band layer is checked at the first INERT row on screen instead - see
            //the third assertion below.
            const maxCameraRows = harness.axis.rowCount - harness.height / harness.rowHeight
            const middleRow = Math.max(1, Math.floor(maxCameraRows / 2))
            const candidateRow = Array.from(
                {length: Math.max(0, Math.floor(maxCameraRows) - 1)},
                (_, index) => index + 1
            )
                .sort((a, b) => Math.abs(a - middleRow) - Math.abs(b - middleRow))[0]
            if (candidateRow === undefined)
                throw new Error('fixture has no row with camera travel on both sides')
            const number = numberForRow(harness.axis, candidateRow)
            harness.song.addNoteAt(SELECTED, 0, number, 3)
            harness.push()
            //Adding the probe can widen the song-derived axis near an edge. Resolve its row again
            //from the exact axis the post-edit renderer paints instead of retaining a stale index.
            const row = rowForNumber(proViewAxis(songNumberSpan(harness.song.columns)), number)
            const cameraAtNotesEdge = (row + 1) * harness.rowHeight
            const tailHeight = Math.max(2, harness.rowHeight * 0.22)
            const tailAtNotesEdge = -harness.rowHeight + (harness.rowHeight - tailHeight) / 2
            const x = harness.xOfColumn(SELECTED)
            //Drive the camera from a stable point inside the notes surface. The row selected above
            //is chosen for the camera destination and may begin outside the locked frame; using
            //its offscreen centre as the pointer origin would correctly decline the press.
            const y = harness.notesTop + harness.height / 2

            //Put the row's bottom on the notes region's top edge. Its upper part is still behind the
            //translucent ruler, so culling against the notes region alone removes visible pixels.
            harness.drag(
                x,
                y,
                x,
                y + harness.lockedCamera() - cameraAtNotesEdge
            )
            expect(
                harness.noteSprites().some(
                    sprite =>
                        sprite.visible && Math.abs(sprite.y + harness.rowHeight) < 0.000001
                )
            ).toBe(true)
            expect(
                harness.tailRects().some(([, tailY]) => Math.abs(tailY - tailAtNotesEdge) < 0.000001)
            ).toBe(true)
            //THE ROW-BAND LAYER, at the same camera: it shares the notes' `row * rowHeight - cameraY`
            //arithmetic and is culled against the same window, so one band placed exactly is the
            //whole of what the layer owes. The FIRST INERT ROW BELOW THE BOUNDARY is the probe -
            //everything above it here is out of zone, where no band is drawn at all.
            const inertRow = Array.from({length: harness.axis.rowCount - row - 1}, (_, i) => row + 1 + i)
                .find(
                    candidate =>
                        isInertNumber(harness, numberForRow(harness.axis, candidate)) &&
                        candidate * harness.rowHeight - cameraAtNotesEdge < harness.height
                )
            if (inertRow === undefined) throw new Error('no inert row on screen at this camera')
            expect(
                harness.bandRects().some(
                    ([bandX, bandY, bandWidth, bandHeight]) =>
                        bandX === 0 &&
                        //a band's corners are 32-bit floats, as the Graphics' became in its batch
                        Math.abs(bandY - (inertRow * harness.rowHeight - cameraAtNotesEdge)) < 0.001 &&
                        isRowBandWidth(bandWidth) &&
                        Math.abs(bandHeight - harness.rowHeight) < 0.001
                )
            ).toBe(true)
            expect(harness.columnBackground()).toEqual({
                y: -COLUMN_RULER_HEIGHT,
                height: harness.height + COLUMN_RULER_HEIGHT,
            })
            expect(harness.stripBackgroundRects()).toContainEqual([
                0,
                -COLUMN_RULER_HEIGHT,
                harness.stripWidth(),
                harness.height + COLUMN_RULER_HEIGHT,
            ])
            const labelAtNotesEdge = -harness.rowHeight / 2
            expect(
                harness
                    .stripLabels()
                    .some(
                        label =>
                            label.visible &&
                            Math.abs(label.y - labelAtNotesEdge) < 0.000001
                    )
            ).toBe(true)

            //Once the same row's bottom reaches the ruler's top edge, no part of either mark is
            //left on screen and the pooled sprite/tail may be culled.
            const beyondRuler = COLUMN_RULER_HEIGHT + 1
            harness.drag(x, y, x, y - beyondRuler)
            expect(
                harness.noteSprites().some(
                    sprite =>
                        sprite.visible &&
                        Math.abs(sprite.y + harness.rowHeight + beyondRuler) < 0.000001
                )
            ).toBe(false)
            expect(
                harness
                    .tailRects()
                    .some(
                        ([, tailY]) =>
                            Math.abs(tailY - (tailAtNotesEdge - beyondRuler)) < 0.000001
                    )
            ).toBe(false)
            expect(
                harness.bandRects().some(
                    ([bandX, bandY, bandWidth, bandHeight]) =>
                        bandX === 0 &&
                        Math.abs(bandY + harness.rowHeight + beyondRuler) < 0.001 &&
                        isRowBandWidth(bandWidth) &&
                        Math.abs(bandHeight - harness.rowHeight) < 0.001
                )
            ).toBe(false)
            expect(
                harness
                    .stripLabels()
                    .some(
                        label =>
                            label.visible &&
                            Math.abs(label.y - (labelAtNotesEdge - beyondRuler)) < 0.000001
                    )
            ).toBe(false)
        } finally {
            harness.destroy()
        }
    })

    it('re-locking brings the frame back to the Editable Zone', async () => {
        const harness = await mountPro({viewLocked: false})
        try {
            const number = addableNumber(harness)
            const x = harness.xOfColumn(SELECTED)
            const y = harness.yOfNumber(number, harness.lockedCamera())
            harness.drag(x, y, x, y + harness.rowHeight * 3)
            harness.setViewLocked(true)
            harness.push()
            harness.tap(x, y)
            expect(harness.taps).toEqual([{column: SELECTED, number}])
        } finally {
            harness.destroy()
        }
    })

    it('...and eases there while smooth motion is on', async () => {
        const harness = await mountPro({viewLocked: false, smoothScroll: true})
        try {
            const number = addableNumber(harness)
            const x = harness.xOfColumn(SELECTED)
            const y = harness.yOfNumber(number, harness.lockedCamera())
            harness.drag(x, y, x, y + harness.rowHeight * 6)
            harness.setViewLocked(true)
            harness.push()
            //MID-EASE: the frame is on its way back rather than already there
            await vi.advanceTimersByTimeAsync(32)
            harness.tap(x, y)
            expect(harness.taps[0].number).toBeGreaterThan(number)
            //...and it arrives on the zone within the scroll's own ease duration
            await vi.advanceTimersByTimeAsync(SCROLL_EASE_MS + 64)
            harness.tap(x, y)
            expect(harness.taps[1]).toEqual({column: SELECTED, number})
        } finally {
            harness.destroy()
        }
    })

    it('locked, a zone change eases the frame to the new zone - the lock follows the layer', async () => {
        const harness = await mountPro({viewLocked: true})
        try {
            const number = addableNumber(harness)
            const x = harness.xOfColumn(SELECTED)
            const y = harness.yOfNumber(number, harness.lockedCamera())
            //the Basepoint moves the whole Editable Zone (spec §9), which is exactly what a closed
            //lock exists to follow
            harness.song.pitch = 'B'
            harness.push()
            const zoneCamera = harness.lockedCamera()
            harness.tap(x, y)
            expect(harness.taps).toEqual([
                {column: SELECTED, number: harness.numberAt(y, zoneCamera)},
            ])
        } finally {
            harness.destroy()
        }
    })

    it('a zone change leaves an UNLOCKED frame exactly where the user put it', async () => {
        const harness = await mountPro({viewLocked: false})
        try {
            const number = addableNumber(harness)
            const x = harness.xOfColumn(SELECTED)
            const y = harness.yOfNumber(number, harness.lockedCamera())
            const travel = harness.rowHeight * 3
            harness.drag(x, y, x, y + travel)
            //the camera the pan left behind, captured BEFORE the zone moves under it
            const pannedCamera = harness.lockedCamera() - travel
            //the Basepoint moves the whole Editable Zone (spec §9) - and since the 2026-08-27
            //revision an OPEN lock ignores it: the zone redraws, the camera holds still, and the
            //row height (a game constant now) re-scales nothing under it. Was: the frame eased to
            //the new zone's framing in either lock state.
            harness.song.pitch = 'B'
            harness.push()
            //the framing really did move - what this row pins is that the camera did NOT follow it
            expect(harness.lockedCamera()).not.toBe(pannedCamera)
            harness.tap(x, y)
            expect(harness.taps).toEqual([
                {column: SELECTED, number: harness.numberAt(y, pannedCamera)},
            ])
            expect(harness.taps[0].number).toBe(number + 3)
            //...and still unlocked: the next drag pans from exactly where the frame held
            harness.drag(x, y, x, y - travel)
            harness.tap(x, y)
            expect(harness.taps[1].number).toBe(harness.taps[0].number - 3)
        } finally {
            harness.destroy()
        }
    })

    it('an offscreen zone shows the arrow pointing to it, and a visible zone shows none', async () => {
        const harness = await mountPro()
        try {
            //LOCKED, the framing contains the whole zone by construction: no arrow, in any game
            expect(harness.arrows()).toEqual({top: false, bottom: false})
            const x = harness.xOfColumn(SELECTED)
            const focalY = harness.yOfNumber(addableNumber(harness), harness.lockedCamera())
            //zoom to the ceiling (which unlocks the view), so the window is a third of the
            //canonical frame and fits inside axis bands no zone reaches at Basepoint C...
            for (let notch = 0; notch < 12; notch++) harness.wheelZoom(-400, focalY)
            harness.push()
            //...the TOPMOST band: the axis padding plus the full Basepoint lift stand above every
            //zone at C, so parked at the axis' top the zone is wholly BELOW the window and the
            //arrow stands at the bottom edge, pointing down toward it
            harness.drag(x, focalY, x, focalY + harness.height * 8)
            expect(harness.arrows()).toEqual({top: false, bottom: true})
            //Basepoint B lifts the zone clear of the axis' bottom band (the unlocked camera holds
            //still through the zone change), so parked at the very bottom the zone is wholly
            //ABOVE the window and the arrow flips to the top edge
            harness.song.pitch = 'B'
            harness.push()
            harness.drag(x, focalY, x, focalY - harness.height * 12)
            expect(harness.arrows()).toEqual({top: true, bottom: false})
            //the edge WITHOUT an arrow stays ordinary cells: a tap on the bottom band, while the
            //arrow is at the top, is the cell's own tap
            const taps = harness.taps.length
            harness.tap(CANVAS_WIDTH / 2, harness.notesTop + harness.height - 8)
            expect(harness.taps.length).toBe(taps + 1)
            //...AND A TAP ON THE ARROW ITSELF IS NAVIGATION: no cell tap, the zone centred in the
            //region at the CURRENT zoom - the locked framing's own arithmetic, without re-locking
            harness.tap(CANVAS_WIDTH / 2, harness.notesTop + 10)
            expect(harness.taps.length).toBe(taps + 1)
            expect(harness.arrows()).toEqual({top: false, bottom: false})
            const rowHeight = harness.rowHeightAt(PRO_ZOOM_MAX)
            const centred = lockedCameraY({
                axis: harness.axis,
                zone: editableZone(
                    harness.song.instruments[0].name,
                    effectiveTrackPitch(harness.song.instruments[0], harness.song.pitch)
                ),
                rowHeight,
                notesRegionHeight: harness.height,
            })
            harness.tap(x, focalY)
            expect(harness.taps.at(-1)!.number).toBe(
                numberAtY({
                    axis: harness.axis,
                    y: focalY - harness.notesTop,
                    cameraY: centred,
                    rowHeight,
                })
            )
        } finally {
            harness.destroy()
        }
    })

    it('a release with no press of ours behind it edits nothing', async () => {
        const harness = await mountPro()
        try {
            //a press taken by a DOM element over the canvas (a side chevron, a key of the raised
            //sheet) still delivers its pointerUP here - pixi hit-tests a page-wide release against
            //the canvas by coordinate - and it must not write a note (spec §7)
            harness.release(
                harness.xOfColumn(SELECTED),
                harness.yOfNumber(addableNumber(harness), harness.lockedCamera())
            )
            expect(harness.taps).toEqual([])
        } finally {
            harness.destroy()
        }
    })

    // THE KEYBOARD SHEET IS UP, and the canvas under it is no longer covered by a backdrop: it is
    // bright, it scrolls, and a settled tap on it is what puts the sheet away (spec §2/§8).
    it('with the sheet up, a settled tap dismisses it and edits nothing', async () => {
        const harness = await mountPro({keyboardRaised: true})
        try {
            harness.tap(
                harness.xOfColumn(SELECTED),
                harness.yOfNumber(addableNumber(harness), harness.lockedCamera())
            )
            expect(harness.dismissals()).toBe(1)
            expect(harness.taps).toEqual([])
            expect(harness.selectColumnCalls).toEqual([])
            //...and the NEXT tap, with the sheet now down, is an ordinary edit again
            harness.push()
            const number = addableNumber(harness)
            harness.tap(harness.xOfColumn(SELECTED), harness.yOfNumber(number, harness.lockedCamera()))
            expect(harness.taps).toEqual([{column: SELECTED, number}])
        } finally {
            harness.destroy()
        }
    })

    it('with the sheet up, a drag still scrolls the song and leaves the sheet alone', async () => {
        const harness = await mountPro({keyboardRaised: true})
        try {
            const y = harness.yOfNumber(addableNumber(harness), harness.lockedCamera())
            const x = harness.xOfColumn(SELECTED)
            //two columns to the left, exactly as it would scroll with the sheet down
            harness.drag(x, y, x - COLUMN_WIDTH * 2, y)
            expect(harness.selectColumnCalls).toContain(SELECTED + 2)
            expect(harness.dismissals()).toBe(0)
            expect(harness.taps).toEqual([])
        } finally {
            harness.destroy()
        }
    })

    it('with the sheet up, a hold opens no popover - the release dismisses instead', async () => {
        const harness = await mountPro({keyboardRaised: true})
        try {
            const x = harness.xOfColumn(SELECTED)
            const y = harness.yOfNumber(addableNumber(harness), harness.lockedCamera())
            harness.press(x, y)
            await vi.advanceTimersByTimeAsync(COMPOSER_LONG_PRESS_MS + 16)
            expect(harness.longPresses).toEqual([])
            harness.release(x, y)
            expect(harness.dismissals()).toBe(1)
        } finally {
            harness.destroy()
        }
    })

    // The unlocked pan is a DRAG, so it goes on working with the sheet up as well - the vertical
    // half of "the canvas scrolls exactly as it does when the sheet is down".
    it('with the sheet up and the view unlocked, a drag still pans the frame', async () => {
        const harness = await mountPro({viewLocked: false, keyboardRaised: true})
        try {
            const number = addableNumber(harness)
            const x = harness.xOfColumn(SELECTED)
            const y = harness.yOfNumber(number, harness.lockedCamera())
            const travel = harness.rowHeight * 3
            harness.drag(x, y, x, y + travel)
            expect(harness.dismissals()).toBe(0)
            //the same screen point now stands three rows higher up the axis
            harness.tap(x, y)
            expect(harness.dismissals()).toBe(1)
            expect(harness.taps).toEqual([])
            harness.push()
            harness.tap(x, y)
            expect(harness.taps).toEqual([{column: SELECTED, number: number + 3}])
        } finally {
            harness.destroy()
        }
    })

    // ─────────────────────────────────────────────────────────────────────────────────────────
    // THE VERTICAL ZOOM (spec §7, user revision 2026-08-22): ctrl+wheel, which is what a browser
    // delivers for a trackpad pinch, and the two-finger pinch itself.
    //
    // READ THROUGH THE SAME TAP ORACLE as everything else in PART NINE: what a tap at a fixed screen
    // point resolves to IS where the rows and the camera are, which is a stronger reading than a
    // private field would be. proViewGeometry's own suite pins the arithmetic (the multiplier's
    // range, the px floor, the focal formula); what these rows pin is that this class wires the
    // gesture to it - and that the gesture is never also a scroll, a tap or an edit.

    it('a ctrl+wheel zooms the rows about the point under the pointer, and unlocks the view', async () => {
        const harness = await mountPro()
        try {
            const x = harness.xOfColumn(SELECTED)
            const number = addableNumber(harness)
            const focalY = harness.yOfNumber(number, harness.lockedCamera())
            harness.tap(x, focalY)
            expect(harness.taps.at(-1)).toEqual({column: SELECTED, number})
            //one big notch IN (a wheel's delta is positive downward), and the page must not zoom
            expect(harness.wheelZoom(-400, focalY)).toBe(true)
            const zoomed = harness.rowHeightAt(Math.exp(400 * PRO_ZOOM_WHEEL_RATE))
            expect(zoomed).toBeGreaterThan(harness.rowHeight * 2)
            //THE FRAME IS THE USER'S NOW - the padlock follows the gesture
            expect(harness.unlocks()).toBe(1)
            harness.push()
            //...and nothing scrolled: a zoom is not a wheel gesture on the song's own axis
            expect(harness.selectColumnCalls).toEqual([])
            //THE FOCAL ROW KEPT ITS SCREEN Y: the same point is still the same row
            harness.tap(x, focalY)
            expect(harness.taps.at(-1)).toEqual({column: SELECTED, number})
            //...and the rows really did grow: a point one OLD row above the focal one has not left
            //the focal row, while one NEW row above is the next row up
            harness.tap(x, focalY - harness.rowHeight)
            expect(harness.taps.at(-1)!.number).toBe(number)
            harness.tap(x, focalY - zoomed)
            expect(harness.taps.at(-1)!.number).toBe(number + 1)
        } finally {
            harness.destroy()
        }
    })

    it('a plain wheel still scrolls the song, in the Pro View as in the Compressed one', async () => {
        const harness = await mountPro()
        try {
            const number = addableNumber(harness)
            const y = harness.yOfNumber(number, harness.lockedCamera())
            harness.wheelOverNotes(COLUMN_WIDTH * 4)
            expect(harness.unlocks()).toBe(0)
            expect(harness.selectColumnCalls.length).toBeGreaterThan(0)
            //the rows are untouched: the same point is the same row
            harness.push()
            harness.tap(harness.xOfColumn(harness.song.selected), y)
            expect(harness.taps.at(-1)!.number).toBe(number)
        } finally {
            harness.destroy()
        }
    })

    it('stops at the range\'s ends, and pins an axis shorter than the region to its top', async () => {
        const harness = await mountPro()
        try {
            const x = harness.xOfColumn(SELECTED)
            const focalY = harness.yOfNumber(addableNumber(harness), harness.lockedCamera())
            //far past the ceiling, then far past the floor - the gesture simply stops at each end
            for (let notch = 0; notch < 12; notch++) harness.wheelZoom(-400, focalY)
            harness.push()
            const ceiling = harness.rowHeightAt(PRO_ZOOM_MAX)
            harness.tap(x, harness.notesTop + ceiling * 0.5)
            const top = harness.taps.at(-1)!.number
            harness.tap(x, harness.notesTop + ceiling * 1.5)
            expect(harness.taps.at(-1)!.number).toBe(top - 1)
            for (let notch = 0; notch < 24; notch++) harness.wheelZoom(400, focalY)
            harness.push()
            const floor = harness.rowHeightAt(PRO_ZOOM_MIN)
            if (harness.axis.rowCount * floor < harness.height) {
                //zoomed all the way out the whole axis is shorter than the region, so the existing
                //camera clamp collapses the travel and the axis sits at the region's top: the first
                //row on screen is the axis' own highest number. Genshin's span states this premise;
                //sky's — C1 to past C7 since the octave registers (meta.json `register`) — is taller
                //than the region even at the zoom floor and takes the branch below.
                harness.tap(x, harness.notesTop + floor * 0.5)
                expect(harness.taps.at(-1)!.number).toBe(harness.axis.max)
            } else {
                //an axis TALLER than the region at the zoom floor: the clamp leaves real travel to
                //scroll through, so nothing collapses — what must hold instead is that the row
                //mapping stays exact at the floor: two vertically adjacent taps are adjacent numbers
                harness.tap(x, harness.notesTop + floor * 0.5)
                const first = harness.taps.at(-1)!.number
                harness.tap(x, harness.notesTop + floor * 1.5)
                expect(harness.taps.at(-1)!.number).toBe(first - 1)
            }
        } finally {
            harness.destroy()
        }
    })

    it('re-locking puts the rows back to the layer\'s own fit', async () => {
        const harness = await mountPro()
        try {
            const x = harness.xOfColumn(SELECTED)
            const number = addableNumber(harness)
            const y = harness.yOfNumber(number, harness.lockedCamera())
            harness.wheelZoom(-400, y)
            harness.push()
            //the frame moved: one old row above the focal point is still the focal row
            harness.tap(x, y - harness.rowHeight)
            expect(harness.taps.at(-1)!.number).toBe(number)
            harness.setViewLocked(true)
            harness.push()
            //...and the lock gives back exactly the framing it always gave: the fit, centred on the
            //zone, with the multiplier reset
            harness.tap(x, y)
            expect(harness.taps.at(-1)).toEqual({column: SELECTED, number})
            harness.tap(x, y - harness.rowHeight)
            expect(harness.taps.at(-1)!.number).toBe(number + 1)
        } finally {
            harness.destroy()
        }
    })

    it('a second finger is a PINCH: it zooms, and never drags, taps or edits', async () => {
        const harness = await mountPro()
        try {
            const x = harness.xOfColumn(SELECTED)
            const number = addableNumber(harness)
            const focalY = harness.yOfNumber(number, harness.lockedCamera())
            //two fingers, symmetric about the focal row, spread to twice their separation
            const reach = harness.rowHeight * 2
            harness.press(x, focalY - reach, PRIMARY_POINTER)
            harness.press(x, focalY + reach, SECOND_POINTER)
            harness.move(x, focalY - reach * 2, PRIMARY_POINTER)
            harness.move(x, focalY + reach * 2, SECOND_POINTER)
            harness.release(x, focalY + reach * 2, SECOND_POINTER)
            harness.release(x, focalY - reach * 2, PRIMARY_POINTER)
            //NEVER AN EDIT, never a column pick, and the padlock followed the gesture
            expect(harness.taps).toEqual([])
            expect(harness.selectColumnCalls).toEqual([])
            expect(harness.unlocks()).toBe(1)
            harness.push()
            //...and the rows doubled about the point between the fingers, which never moved
            const zoomed = harness.rowHeightAt(2)
            harness.tap(x, focalY)
            expect(harness.taps.at(-1)).toEqual({column: SELECTED, number})
            harness.tap(x, focalY - zoomed)
            expect(harness.taps.at(-1)!.number).toBe(number + 1)
        } finally {
            harness.destroy()
        }
    })

    it('a pinch with the keyboard sheet up zooms and leaves the sheet where it is', async () => {
        const harness = await mountPro({keyboardRaised: true})
        try {
            const x = harness.xOfColumn(SELECTED)
            const number = addableNumber(harness)
            const focalY = harness.yOfNumber(number, harness.lockedCamera())
            const reach = harness.rowHeight * 2
            harness.press(x, focalY - reach, PRIMARY_POINTER)
            harness.press(x, focalY + reach, SECOND_POINTER)
            harness.move(x, focalY - reach * 2, PRIMARY_POINTER)
            harness.move(x, focalY + reach * 2, SECOND_POINTER)
            harness.release(x, focalY - reach * 2, PRIMARY_POINTER)
            harness.release(x, focalY + reach * 2, SECOND_POINTER)
            //the sheet is dismissed by a settled TAP, and a pinch is not one
            expect(harness.dismissals()).toBe(0)
            expect(harness.taps).toEqual([])
            expect(harness.unlocks()).toBe(1)
        } finally {
            harness.destroy()
        }
    })

    //CONTEXT.md: Duration Hold. While one is running the second finger is a SCROLL and not a pinch,
    //because the columns it crosses are what grow the span past what one finger can reach.
    it('a second finger during a taken hold scrolls the song instead of pinching', async () => {
        const harness = await mountPro()
        try {
            const x = harness.xOfColumn(SELECTED)
            const y = harness.yOfNumber(addableNumber(harness), harness.lockedCamera())
            harness.press(x, y)
            await vi.advanceTimersByTimeAsync(COMPOSER_LONG_PRESS_MS)
            expect(harness.longPresses).toHaveLength(1)
            //the second finger lands beside the first and drags LEFT by three columns, which is the
            //song moving three columns forward under the hold
            const secondX = x + COLUMN_WIDTH * 2
            harness.press(secondX, y, SECOND_POINTER)
            harness.move(secondX - COLUMN_WIDTH * 3, y, SECOND_POINTER)
            expect(harness.selectColumnCalls).toEqual([SELECTED + 3])
            //...and it zoomed nothing: a pinch here would have taken the frame and opened the padlock
            expect(harness.unlocks()).toBe(0)
            //the hold's own finger never moved, so it reported no travel of its own
            expect(harness.longPressDrags).toEqual([])
            //the second finger leaving settles the canvas and leaves the hold standing
            harness.release(secondX - COLUMN_WIDTH * 3, y, SECOND_POINTER)
            expect(harness.longPressEnds()).toBe(0)
            harness.release(x, y)
            expect(harness.longPressEnds()).toBe(1)
            expect(harness.taps).toEqual([])
        } finally {
            harness.destroy()
        }
    })

    it('only a TAKEN hold reports an end, and only once', async () => {
        const taken = await mountPro()
        try {
            const x = taken.xOfColumn(SELECTED)
            const y = taken.yOfNumber(addableNumber(taken), taken.lockedCamera())
            taken.press(x, y)
            await vi.advanceTimersByTimeAsync(COMPOSER_LONG_PRESS_MS)
            taken.release(x, y)
            //the window-level backstop fires for the same release and must not report a second end
            expect(taken.longPressEnds()).toBe(1)
        } finally {
            taken.destroy()
        }
        const untaken = await mountPro({takeLongPress: false})
        try {
            const x = untaken.xOfColumn(SELECTED)
            const y = untaken.yOfNumber(addableNumber(untaken), untaken.lockedCamera())
            untaken.press(x, y)
            await vi.advanceTimersByTimeAsync(COMPOSER_LONG_PRESS_MS)
            untaken.release(x, y)
            expect(untaken.longPressEnds()).toBe(0)
        } finally {
            untaken.destroy()
        }
    })

    it('a hold interrupted by a second finger opens no popover', async () => {
        const harness = await mountPro()
        try {
            const x = harness.xOfColumn(SELECTED)
            const focalY = harness.yOfNumber(addableNumber(harness), harness.lockedCamera())
            harness.press(x, focalY, PRIMARY_POINTER)
            await vi.advanceTimersByTimeAsync(COMPOSER_LONG_PRESS_MS / 2)
            harness.press(x, focalY + harness.rowHeight * 3, SECOND_POINTER)
            await vi.advanceTimersByTimeAsync(COMPOSER_LONG_PRESS_MS)
            expect(harness.longPresses).toEqual([])
            harness.release(x, focalY, PRIMARY_POINTER)
            expect(harness.taps).toEqual([])
        } finally {
            harness.destroy()
        }
    })
})

// ---------------------------------------------------------------------------------------------
// PART TEN: THE COLUMN RULER (CONTEXT.md: Column Ruler, Ruler Scrub; spec 2026-08-27 §5, phase B).
//
// The ~20px band across the top of the Pro View canvas, between the mini-timeline and the notes
// region: a scale of the VISIBLE WINDOW, ticked on the canvas' own 4-column grouping and marked at
// intervals with the timestamp each labelled column begins at.
//
// THE SCENE ONLY. Every row below reads what the band DRAWS and none of them drives a pointer at
// it: what a press on it means - the hit area, the `ruler` drag surface, the Ruler Scrub and its
// audio throttle - is PART ELEVEN's, and the two are kept apart because they fail on different
// mistakes. The one thing this part states on that part's behalf is the stage child ORDER, which
// mountPro's own assertion carries.
//
// WHAT THESE ROWS CAN SEE. The band is three objects and this file can read all three: the tick
// Graphics' draw ops, the pooled Texts' strings and placements, and the cursor flag's ops and x.
// What it cannot see is anything that needs a rasteriser - a Text's width, and therefore whether
// two readings ACTUALLY collide at a given canvas width. That is columnRuler.ts' MIN_LABEL_SPACING_PX
// and its own suite's business; what is checked here is that the renderer asks the ladder rather
// than inventing a cadence, which the narrow-canvas row below is what makes visible.
//
// THE COMPRESSED VIEW IS A NO-OP and the first row says so directly. Everything else in this part
// mounts pro.
describe('the Column Ruler', () => {
    /**
     * THE RULER'S OWN DRAW CONSTANTS, restated rather than imported - the same discipline the
     * playhead rows above use for its `3`/`6`/`8`/`0.9`, and for the same reason: they are private
     * to ComposerRenderer's draw path, so exporting them purely to compare a scene against itself
     * would make every one of these assertions a tautology. Restated, a change to any of them fails
     * HERE, which is where a band that stopped looking like a ruler would first be noticed.
     */
    const MINOR_TICK_HEIGHT = 4
    const MAJOR_TICK_HEIGHT = 8
    const TICK_WIDTH = 1
    const MINOR_TICK_ALPHA = 0.35
    const MAJOR_TICK_ALPHA = 0.7
    const LABEL_GUTTER = 3
    const LABEL_ALPHA = 0.85
    /** PLAYHEAD_ARROW_HALF_WIDTH, which the flag IS as wide as: one continuous pin, no shoulder. */
    const FLAG_HALF_WIDTH = 6
    /** COMPOSER_PLAYHEAD_CONFIG.borderRadius - the top corners' radius, the bottom two squared. */
    const FLAG_CORNER_RADIUS = 4
    const FLAG_SHAPE_ALPHA = 1
    /** PLAYHEAD_ALPHA: the flag is the playhead's own, so it carries the playhead's alpha. */
    const FLAG_ALPHA = 0.9
    const FLAG_HOVER_ALPHA = 0.5
    /** PLAYHEAD_X_FRACTION.pro - the Pro View stands the playhead a QUARTER across (spec §6). */
    const PRO_PLAYHEAD_FRACTION = 0.25

    /**
     * A pro renderer with the Column Ruler's three objects exposed, and nothing else: mount()
     * asserts the Compressed View's three-child stage and reads a scene this part does not want,
     * and mountPro is PART NINE's pointer harness. This one is deliberately small the same way.
     *
     * `body` is the one option the others hang off. The ladder cannot be reached at a desktop width
     * at ANY shipped `columnsPerCanvas` - a 4-column tick is 140-350px there against a 46px need -
     * so the row that drives it past its base rung mounts a 360px phone, which is the width that
     * genuinely produces a 6px column and a 24px tick.
     */
    async function mountRuler(
        options: {
            proView?: boolean
            smoothScroll?: boolean
            beatMarks?: number
            columnsPerCanvas?: number
            selected?: number
            body?: {width: number, height: number}
        } = {}
    ) {
        const proView = options.proView ?? true
        const columnsPerCanvas = options.columnsPerCanvas ?? COLUMNS_PER_CANVAS
        const beatMarks = options.beatMarks ?? 3
        //BEFORE the renderer is constructed: computeCanvasSize reads the body rect at init(), and
        //the whole point of the narrow case is a canvas that was never 1920 wide
        if (options.body) {
            vi.spyOn(document.body, 'getBoundingClientRect')
                .mockReturnValue(new DOMRect(0, 0, options.body.width, options.body.height))
        }
        const song = makeSong()
        song.selected = options.selected ?? SELECTED
        const canvasEl = document.createElement('div')
        document.body.append(canvasEl)
        let isRecordingAudio = false
        //THE TEMPO IS EDITABLE HERE, unlike in every other harness in this file, because it is the
        //one input to the band's readings that reaches update() as a change nothing else in the
        //renderer notices - see 'a tempo edit reprints the readings'. It is written onto the SONG as
        //well as into the state, because the oracle those readings are compared against is
        //`song.columnsDurationMs`, and ComposedSong builds its grid from its own `bpm`.
        let bpm = BPM
        //ONE ARRAY, HOISTED, and not a `[]` literal inside state(): needsUnconditionalRepaint
        //compares `selectedColumns` BY IDENTITY (it is `$state.raw` in Composer.svelte, replaced
        //rather than edited), so a fresh literal per update makes every push a full repaint - which
        //would quietly satisfy the two rows below that are about what does NOT repaint.
        const selectedColumns: number[] = []
        let reported: {
            width: number
            height: number
            timelineHeight: number
            timelineTop: number
            rulerTop: number
            rulerHeight: number
        } | null = null
        const state = (): ComposerRendererState => ({
            columns: song.columns,
            structureVersion: song.structureVersion,
            isPlaying: false,
            playbackColumnStartMs: performance.now(),
            playbackAnchorGeneration: 0,
            isRecordingAudio,
            instruments: song.instruments,
            songPitch: song.pitch,
            selected: song.selected,
            currentLayer: 0,
            beatMarks,
            columnsPerCanvas,
            proView,
            viewLocked: true,
            keyboardRaised: false,
            noteNameType: 'Note name',
            breakpoints: song.breakpoints,
            selectedColumns,
            cutColumns: NO_CUT_COLUMNS,
            smoothScroll: options.smoothScroll ?? false,
            bpm,
        })
        const appsBefore = pixi.applications.length
        const loopsBefore = frameLoops.length
        const renderer = new ComposerRenderer(canvasEl, state(), {
            selectColumn: () => {},
            toggleBreakpoint: () => {},
            onGeometryChange: geometry => {
                reported = {
                    width: geometry.width,
                    height: geometry.height,
                    timelineHeight: geometry.timelineHeight,
                    timelineTop: geometry.timelineTop,
                    rulerTop: geometry.rulerTop,
                    rulerHeight: geometry.rulerHeight,
                }
            },
            onProCellTap: () => {},
            onProCellLongPress: () => false,
            onProCellLongPressDrag: () => {},
            onProCellLongPressEnd: () => {},
            onKeyboardDismiss: () => {},
            onViewUnlock: () => {},
        })
        await renderer.init()
        //the cache debounce, exactly as mount() waits it out: the ruler's marks are filled in by
        //draw()'s pro branch, and there is no draw before the first cache
        await vi.advanceTimersByTimeAsync(180)
        const [app] = pixi.applications.slice(appsBefore)
        //PART NINE's nine in the Pro View, mount()'s five in the Compressed one - the whole of
        //what this part's first row is about
        expect(app.stage.children).toHaveLength(proView ? 9 : 5)
        const notesColumns = app.stage.children[0]
        //After the notes and before the inert pitch strip - see mountPro for both orderings.
        const band = proView ? app.stage.children[6] : null
        const content = band ? band.children[0] : null
        //THE BAND'S THREE CHILDREN since 2026-08-29: the scrolling content, the hover ghost, and the
        //playhead's own flag last so a hovered column that is also the playhead's draws under it.
        const flagNode = (index: number) =>
            band
                ? (band.children[index] as unknown as {
                      ops: unknown[][]
                      x: number
                      visible: boolean
                      alpha: number
                  })
                : null
        const hoverFlag = flagNode(1)
        const flag = flagNode(2)
        //THE CONTENT'S FIRST CHILD is the selected column's overlay carried up through the band
        //(2026-12-08), drawn under the ticks so they stay legible across it; the ticks come next.
        const selection = content
            ? (content.children[0] as unknown as {ops: unknown[][], x: number, visible: boolean})
            : null
        const ticks = content
            ? (content.children[1] as unknown as {ops: unknown[][], clears: number})
            : null
        //THE BREAKPOINT MARKS are the band's LAST child, after the playhead's flag, so they draw
        //over it (2026-12-10) - not one of the content's
        const breakpointFlags = band
            ? (band.children[3] as unknown as {ops: [string, number[]][]})
            : null

        const geometry = () => {
            if (!reported) throw new Error('the renderer reported no geometry')
            return reported
        }
        const columnWidth = () => nearestEven(geometry().width / columnsPerCanvas)
        const startOfColumn = (column: number) => notesColumns.x + column * columnWidth()
        const xOfColumn = (column: number) => startOfColumn(column) + columnWidth() / 2
        /** The ladder the renderer is asking, evaluated from the pure module rather than guessed. */
        const labelStep = () =>
            columnRulerLabelStep({
                columnWidth: columnWidth(),
                barLength: columnRulerBarLength(beatMarks),
            })
        /**
         * The drawn window, through the SAME predicate the rest of this file states it with - at the
         * PRO playhead fraction, which is the one thing the two views change about the horizontal
         * coordinate system.
         */
        const drawnColumns = (position = song.selected) => {
            const drawn: number[] = []
            for (let i = 0; i < song.columns.length; i++) {
                const visible = isColumnVisible(i, position, {
                    width: geometry().width,
                    columnWidth: columnWidth(),
                    playheadX: geometry().width * PRO_PLAYHEAD_FRACTION,
                })
                if (visible) drawn.push(i)
            }
            return drawn
        }

        /**
         * The tick Graphics' ops as marks: the rects queued before each fill take that fill's alpha,
         * which is exactly how drawColumnRulerTicks separates the two weights (two passes, two
         * fills, one Graphics). A pass that queued nothing contributes nothing here, which is the
         * shape the desktop row asserts.
         */
        const tickMarks = (): {x: number, y: number, width: number, height: number, alpha: number}[] => {
            const marks: {x: number, y: number, width: number, height: number, alpha: number}[] = []
            let pending: number[][] = []
            for (const op of ticks?.ops ?? []) {
                if (op[0] === 'rect') pending.push(op.slice(1) as number[])
                else if (op[0] === 'fill') {
                    const {alpha} = op[1] as {alpha: number}
                    for (const [x, y, width, height] of pending) marks.push({x, y, width, height, alpha})
                    pending = []
                }
            }
            return marks.sort((a, b) => a.x - b.x)
        }

        /** Every SHOWN reading, in the order it is printed across the band. */
        const printedLabels = (): {text: string, x: number, y: number, alpha: number}[] =>
            (content?.children ?? [])
                .filter(child => (child as unknown as {kind: string}).kind === 'text')
                .map(child => child as unknown as {text: string, x: number, y: number, alpha: number, visible: boolean})
                .filter(label => label.visible)
                .map(({text, x, y, alpha}) => ({text, x, y, alpha}))
                .sort((a, b) => a.x - b.x)

        /**
         * The FILL of every SHOWN reading, in print order. Deliberately not a field on
         * printedLabels: two of the rows above compare that shape against a literal, and the ink is
         * only interesting to the one rule that writes it (syncColumnRuler's restyle gate).
         */
        const labelInks = (): unknown[] =>
            (content?.children ?? [])
                .filter(child => (child as unknown as {kind: string}).kind === 'text')
                .map(child => child as unknown as {x: number, visible: boolean, style: {fill: unknown}})
                .filter(label => label.visible)
                .sort((a, b) => a.x - b.x)
                .map(label => label.style.fill)

        return {
            song,
            geometry,
            columnWidth,
            labelStep,
            drawnColumns,
            tickMarks,
            breakpointColumns: () => (breakpointFlags?.ops ?? [])
                .filter(([op]) => op === 'poly')
                .map(([, points]) => points[0] / columnWidth()),
            printedLabels,
            labelInks,
            bandY: () => band?.y ?? null,
            bandVisible: () => band?.visible ?? null,
            timelineVisible: () => app.stage.children[app.stage.children.length - 1].visible,
            notesVisible: () => notesColumns.visible,
            /** The notes group and the renderer, for the row that reads what a frame makes. */
            notesGroup: () => notesColumns,
            renderer,
            renders: () => app.renders,
            contentX: () => content?.x ?? null,
            notesX: () => notesColumns.x,
            flagX: () => flag?.x ?? null,
            flagVisible: () => flag?.visible ?? false,
            flagAlpha: () => flag?.alpha ?? null,
            flagOps: () => flag?.ops ?? [],
            hoverX: () => hoverFlag?.x ?? null,
            hoverVisible: () => hoverFlag?.visible ?? false,
            hoverAlpha: () => hoverFlag?.alpha ?? null,
            hoverOps: () => hoverFlag?.ops ?? [],
            selectionX: () => selection?.x ?? null,
            selectionVisible: () => selection?.visible ?? false,
            selectionOps: () => selection?.ops ?? [],
            xOfColumn,
            hoverColumn(column: number) {
                band?.emit('pointerover', {
                    globalX: xOfColumn(column),
                    globalY: (band?.y ?? 0) + COLUMN_RULER_HEIGHT / 2,
                    pointerId: PRIMARY_POINTER,
                    pointerType: 'mouse',
                })
            },
            leaveRuler() {
                band?.emit('pointerout', {
                    globalX: -1,
                    globalY: -1,
                    pointerId: PRIMARY_POINTER,
                    pointerType: 'mouse',
                })
            },
            /**
             * HOW MANY TIMES THE BAND HAS BEEN REFILLED, read off the tick Graphics' own clear
             * count. syncColumnRuler gates the ticks AND the pooled labels behind ONE key, so a
             * clear here happens exactly when the readings were re-set - which is what makes this
             * the observable for spec §5's "never per frame". A Text's own rasterisation is
             * invisible to this file (nothing rasterises), so counting the clears is the reading
             * that exists.
             */
            refills: () => ticks?.clears ?? 0,
            textsConstructed: () => counters.constructed.texts,
            /** A plain wheel over the notes canvas - the song's own horizontal scroll, in both views. */
            wheelOverNotes(deltaY: number) {
                app.canvas.dispatchEvent(
                    new WheelEvent('wheel', {
                        deltaY,
                        deltaMode: WheelEvent.DOM_DELTA_PIXEL,
                        cancelable: true,
                    })
                )
            },
            setRecording(recording: boolean) {
                isRecordingAudio = recording
            },
            setBpm(next: number) {
                bpm = next
                song.bpm = next
            },
            selectColumn(index: number) {
                song.selected = index
            },
            push() {
                renderer.update(state())
                deliverAskedFrame(frameLoops[loopsBefore])
            },
            destroy() {
                renderer.destroy()
                canvasEl.remove()
            },
        }
    }

    it('the Compressed View has no band at all, and is told so as 0/0', async () => {
        const harness = await mountRuler({proView: false})
        try {
            //THE WHOLE OF THE NO-OP CLAIM this file can make: the stage is mount()'s own three
            //children, so nothing was added; the band's own container is never on it, so nothing it
            //holds can be drawn, cleared or hit-tested; and no pixi Text was ever constructed, which
            //is what says the label pool was not filled behind the scenes either (the Compressed
            //View does not even load the Text class - see ComposerRenderer.proTextClass).
            expect(harness.bandY()).toBeNull()
            expect(harness.textsConstructed()).toBe(0)
            //...and the report carries the shape `rowHeight` already uses for "this view does not
            //have one", rather than a nullable the template would have to unwrap
            expect(harness.geometry().rulerTop).toBe(0)
            expect(harness.geometry().rulerHeight).toBe(0)
        } finally {
            harness.destroy()
        }
    })

    it('the band tiles the canvas between the mini-timeline and the notes region', async () => {
        const harness = await mountRuler()
        try {
            const {timelineTop, timelineHeight, rulerTop, rulerHeight} = harness.geometry()
            //THE REPORT AND THE SCENE ARE ONE STATEMENT. The template positions DOM over the bands
            //this canvas draws, so a report that disagreed with the container would be invisible to
            //everything except a user - which is the same obligation 'the strip is under the notes
            //region' states for the mini-timeline.
            expect(harness.bandY()).toBe(rulerTop)
            expect(rulerTop).toBe(composerColumnRulerY(timelineHeight))
            expect(rulerHeight).toBe(COLUMN_RULER_HEIGHT)
            //...and the three regions TILE, with no gap and no overlap: the strip's band ends where
            //the ruler's begins, and the ruler's ends where the notes region does. Dropping the
            //ruler's term from either composerNotesRegionY or composerCanvasElementHeight leaves
            //the notes region overrunning the canvas by exactly this band, which is what this
            //arithmetic is standing in front of.
            expect(timelineTop + timelineHeight).toBe(rulerTop)
            expect(rulerTop + rulerHeight).toBe(composerNotesRegionY(true, timelineHeight))
            expect(harness.notesX()).toBeCloseTo(
                harness.geometry().width * PRO_PLAYHEAD_FRACTION - SELECTED * harness.columnWidth(),
                6
            )
        } finally {
            harness.destroy()
        }
    })

    it('its contents carry the notes container own offset, so a tick and its column are at one x', async () => {
        const harness = await mountRuler({smoothScroll: true})
        try {
            expect(harness.contentX()).toBe(harness.notesX())
            //A SUB-COLUMN SCROLL, which is the case a per-update sync would miss entirely: the wheel
            //moves the canvas by a fraction of a column and the frame paints it, so the band has to
            //follow on the FRAME and not on the next update. Four hardware px against an 84px column
            //is ~1/20th of one, which keeps the drawn window exactly where it was.
            harness.wheelOverNotes(4)
            await vi.advanceTimersByTimeAsync(32)
            expect(harness.notesX()).not.toBe(
                harness.geometry().width * PRO_PLAYHEAD_FRACTION - SELECTED * harness.columnWidth()
            )
            expect(harness.contentX()).toBe(harness.notesX())
        } finally {
            harness.destroy()
        }
    })

    it('marks the labelled columns and nothing between them at a desktop width', async () => {
        const harness = await mountRuler()
        try {
            const columnWidth = harness.columnWidth()
            const step = harness.labelStep()
            //THE LADDER DOES NOT ENGAGE AT THIS WIDTH, which is the premise of this row: an 84px
            //column makes a 4-column tick 336px against a 46px need, so every 4th column carries a
            //reading and the minor pass has nothing left to draw. That is not a missing tick - it is
            //what "a minor tick every 4th column, a major tick at each labelled column" comes to
            //when the two sets coincide, and the narrow row below is where they part.
            expect(step).toBe(COLUMN_RULER_BASE_LABEL_STEP)
            const expected = harness
                .drawnColumns()
                .filter(index => isColumnRulerLabel(index, step))
            expect(harness.tickMarks()).toEqual(
                expected.map(index => ({
                    x: index * columnWidth,
                    //FLUSH WITH THE BAND'S BOTTOM EDGE and growing upward, so a tick's lower end
                    //lands on the notes region's top edge and continues the column boundary drawn
                    //under it - the visible half of "a tick and its column are always at one x"
                    y: COLUMN_RULER_HEIGHT - MAJOR_TICK_HEIGHT,
                    width: TICK_WIDTH,
                    height: MAJOR_TICK_HEIGHT,
                    alpha: MAJOR_TICK_ALPHA,
                }))
            )
            //...and NOTHING per column (spec §4): at 50 columns/canvas on a phone those are 8px
            //apart and read as a picket fence, and the notes grid immediately below already draws
            //every column boundary. A renderer that ticked every column would put ~24 marks here.
            expect(harness.tickMarks()).toHaveLength(expected.length)
        } finally {
            harness.destroy()
        }
    })

    it('a phone canvas thins the readings and the ticks between them become the minor ones', async () => {
        //360px is the width that actually reaches the ladder: 50 columns over a `85vw - 45px`
        //canvas is a 6px column, so a 4-column tick is 24px against the 46px two readings need.
        const harness = await mountRuler({
            columnsPerCanvas: 50,
            beatMarks: 3,
            body: {width: 360, height: 640},
        })
        try {
            const columnWidth = harness.columnWidth()
            const step = harness.labelStep()
            //THE SECOND RUNG, which is the BAR and not a doubling: at `beatMarks: 3` the canvas'
            //own stripes are 12 columns wide, and 4 -> 8 would put every other reading across a
            //stripe seam. columnRuler.ts states that; this asserts the renderer is asking it.
            expect(step).toBe(columnRulerBarLength(3))
            expect(step).toBeGreaterThan(COLUMN_RULER_BASE_LABEL_STEP)
            const drawn = harness.drawnColumns()
            const marks = harness.tickMarks()
            const minor = marks.filter(mark => mark.alpha === MINOR_TICK_ALPHA)
            const major = marks.filter(mark => mark.alpha === MAJOR_TICK_ALPHA)
            expect(major.map(mark => mark.x)).toEqual(
                drawn.filter(index => isColumnRulerLabel(index, step)).map(index => index * columnWidth)
            )
            expect(minor.map(mark => mark.x)).toEqual(
                drawn
                    .filter(index => index % COLUMN_RULER_BASE_LABEL_STEP === 0)
                    .filter(index => !isColumnRulerLabel(index, step))
                    .map(index => index * columnWidth)
            )
            expect(minor.length).toBeGreaterThan(0)
            //the hierarchy itself: a subdivision mark is SHORTER and FAINTER than a reading's, so
            //the band is legible as a scale before any one reading is legible as a number
            expect(minor.every(mark => mark.height === MINOR_TICK_HEIGHT)).toBe(true)
            expect(major.every(mark => mark.height === MAJOR_TICK_HEIGHT)).toBe(true)
            expect(MINOR_TICK_HEIGHT).toBeLessThan(MAJOR_TICK_HEIGHT)
            expect(MINOR_TICK_ALPHA).toBeLessThan(MAJOR_TICK_ALPHA)
            //...and both stay inside the band, flush with the edge the notes region begins at
            expect(marks.every(mark => mark.y >= 0)).toBe(true)
            expect(marks.every(mark => mark.y + mark.height === COLUMN_RULER_HEIGHT)).toBe(true)
        } finally {
            harness.destroy()
        }
    })

    it('every reading is the ms the transport commits its own column at', async () => {
        const harness = await mountRuler()
        try {
            const columnWidth = harness.columnWidth()
            const step = harness.labelStep()
            const labelled = harness.drawnColumns().filter(index => isColumnRulerLabel(index, step))
            //THE ADR-0008 GRID AND NOT A SECOND ACCUMULATION OF THE SAME DURATIONS. The renderer
            //differences its OWN prefix rather than holding the song, and the two are bit-identical
            //by construction (the same `msPerBeat * changer` additions in the same order), so this
            //compares the drawn string against ComposedSong's answer directly. The DRIFT that makes
            //the distinction matter - 43ms by column 236 at bpm 110, where a naive per-column
            //accumulation rounds away from the grid - is pinned in test/columnRuler.test.ts, on the
            //MS rather than on the printed string, because 43ms only moves the second near a .5s
            //boundary. Never Utilities.calculateSongLength.
            expect(harness.printedLabels()).toEqual(
                labelled.map(index => ({
                    text: formatMs(harness.song.columnsDurationMs(0, index)),
                    //left-anchored a gutter right of its own tick, so the reading names the mark it
                    //stands beside and nothing is ever printed left of column 0's tick
                    x: index * columnWidth + LABEL_GUTTER,
                    y: 7,
                    alpha: LABEL_ALPHA,
                }))
            )
            //the fixture carries a tempo changer at column 5, so these readings are NOT a constant
            //multiple of the column index and a renderer that ignored the changers would differ
            expect(new Set(harness.printedLabels().map(label => label.text)).size).toBe(labelled.length)
        } finally {
            harness.destroy()
        }
    })

    it('updates ruler flags for stored breakpoints and keeps the fixed endpoints', async () => {
        const harness = await mountRuler({selected: 0})
        try {
            const visibleBreakpoints = () => expectedBreakpoints(harness.song)
                .filter(index => harness.drawnColumns().includes(index))
            expect(harness.breakpointColumns()).toEqual(visibleBreakpoints())
            expect(harness.breakpointColumns()).toContain(0)

            harness.song.toggleBreakpoint(4)
            harness.push()
            expect(harness.breakpointColumns()).toContain(4)
            harness.song.toggleBreakpoint(4)
            harness.push()
            expect(harness.breakpointColumns()).not.toContain(4)

            const end = harness.song.columns.length - 1
            harness.selectColumn(end)
            harness.push()
            expect(harness.breakpointColumns()).toEqual(visibleBreakpoints())
            expect(harness.breakpointColumns()).toContain(end)
        } finally {
            harness.destroy()
        }
    })

    it('anchors on the first column of each group, so column 0 reads 0:00 and nothing is drawn left of it', async () => {
        const harness = await mountRuler({selected: 0})
        try {
            const labels = harness.printedLabels()
            //`index % labelStep === 0` and not `(index + 1) % labelStep === 0`: anchoring on the
            //group's FIRST column is what makes column 0 read 0:00, which is the one reading whose
            //value a user can check against nothing at all. The canvas' own "larger" background
            //accent is on columns 3, 7, 11 - the accepted cosmetic mismatch of spec §4 - so a
            //renderer that followed the accent would start this band at 3 and print a beat's worth
            //of ms as its first reading.
            expect(labels[0].text).toBe('0:00')
            expect(labels[0].x).toBe(LABEL_GUTTER)
            //AT SCROLL POSITION 0 THE LEADING QUARTER OF THE BAND IS EMPTY, exactly as the notes
            //region is: no tick and no reading is drawn at a negative time, because the drawn window
            //is clamped to the song and the band inherits the notes' own offset.
            expect(harness.tickMarks().every(mark => mark.x >= 0)).toBe(true)
            expect(labels.every(label => label.x >= 0)).toBe(true)
            expect(harness.contentX()).toBeCloseTo(
                harness.geometry().width * PRO_PLAYHEAD_FRACTION,
                6
            )
        } finally {
            harness.destroy()
        }
    })

    it("carries the selected column's overlay up through the band, in snap mode only", async () => {
        const harness = await mountRuler()
        try {
            //SNAP MODE (the harness' default) puts the overlay on the selected column and hides the
            //flag, so the band carries the overlay on: one column wide, in column space like the
            //ticks, filling the band's height
            const width = harness.columnWidth()
            expect(harness.selectionVisible()).toBe(true)
            expect(harness.selectionX()).toBe(SELECTED * width)
            expect(harness.selectionOps()).toContainEqual(['rect', 0, 0, width, COLUMN_RULER_HEIGHT])
            //...and it moves with the selection, in the same push that moves the overlay below it
            harness.selectColumn(SELECTED + 3)
            harness.push()
            expect(harness.selectionX()).toBe((SELECTED + 3) * width)
        } finally {
            harness.destroy()
        }
        //GLIDE MODE has no overlay - the playhead's line and flag are the mark there - so neither
        //does the band
        const glide = await mountRuler({smoothScroll: true})
        try {
            expect(glide.selectionVisible()).toBe(false)
        } finally {
            glide.destroy()
        }
    })

    it('refills the band only when a tick, a reading or a breakpoint comes or goes, and draws what a refill would at every frame', async () => {
        const harness = await mountRuler({smoothScroll: true, selected: 30})
        try {
            harness.push()
            const width = harness.columnWidth()
            const position = () =>
                (harness.geometry().width * PRO_PLAYHEAD_FRACTION - harness.notesX()) / width
            //what the band shows of a window: the columns carrying a tick, a reading, a breakpoint
            const marks = (drawn: number[]) => ({
                ticks: drawn.filter(index => index % COLUMN_RULER_BASE_LABEL_STEP === 0),
                labels: drawn
                    .filter(index => isColumnRulerLabel(index, harness.labelStep()))
                    .map(index => formatMs(harness.song.columnsDurationMs(0, index))),
                breakpoints: drawn.filter(
                    index => harness.song.breakpoints.includes(index) || index === harness.song.columns.length - 1
                ),
            })
            let shown = marks(harness.drawnColumns(position()))
            let refills = harness.refills()
            let changes = 0
            let windowMoves = 0
            let drawn = harness.drawnColumns(position())
            //a wheel through twenty-odd columns, past the breakpoint at 42, a frame at a time
            for (let event = 0; event < 120; event++) {
                harness.wheelOverNotes(14)
                await vi.advanceTimersByTimeAsync(16)
                const now = harness.drawnColumns(position())
                if (now[0] !== drawn[0] || now[now.length - 1] !== drawn[drawn.length - 1]) windowMoves++
                drawn = now
                const expected = marks(now)
                //THE BAND, read off the Graphics and the pooled Texts, is the window's at every frame
                expect(harness.tickMarks().map(mark => Math.round(mark.x / width))).toEqual(expected.ticks)
                expect(harness.printedLabels().map(label => label.text)).toEqual(expected.labels)
                expect(harness.breakpointColumns()).toEqual(expected.breakpoints)
                if (JSON.stringify(expected) !== JSON.stringify(shown)) changes++
                shown = expected
            }
            refills = harness.refills() - refills
            //not vacuous: the window moved on many frames, more than the marks changed on
            expect(windowMoves).toBeGreaterThan(15)
            expect(changes).toBeGreaterThan(0)
            expect(changes).toBeLessThan(windowMoves)
            //...and the band was refilled exactly when what it shows changed
            expect(refills).toBe(changes)
        } finally {
            harness.destroy()
        }
    })

    it('refills the pooled readings when the visible set moves, and never per frame', async () => {
        const harness = await mountRuler({smoothScroll: true})
        try {
            const before = harness.refills()
            const texts = harness.textsConstructed()
            const labels = harness.printedLabels()
            //A SCROLL THAT STAYS INSIDE ONE COLUMN. The band moves - the frame writes its offset -
            //and not one reading is re-set: a pixi Text re-rasterises on every `text` write, so a
            //band that refilled per frame would rasterise ~6 textures per frame for the whole of
            //every drag, wheel and playback glide (spec §5, and the row-label strip's own rule).
            harness.wheelOverNotes(4)
            await vi.advanceTimersByTimeAsync(32)
            expect(harness.contentX()).toBe(harness.notesX())
            expect(harness.refills()).toBe(before)
            expect(harness.printedLabels()).toEqual(labels)
            //...AND A SCROLL THAT MOVES THE WINDOW does refill, from the pool rather than from new
            //Texts. The gate is not "never", it is "when the label set moved".
            harness.selectColumn(SELECTED + 4)
            harness.push()
            expect(harness.refills()).toBe(before + 1)
            expect(harness.textsConstructed()).toBe(texts)
            const moved = harness.printedLabels()
            expect(moved).not.toEqual(labels)
            expect(moved.map(label => label.text)).toEqual(
                harness
                    .drawnColumns(SELECTED + 4)
                    .filter(index => isColumnRulerLabel(index, harness.labelStep()))
                    .map(index => formatMs(harness.song.columnsDurationMs(0, index)))
            )
        } finally {
            harness.destroy()
        }
    })

    it('a tempo edit reprints the readings, on the flip and with nothing else repainted', async () => {
        const harness = await mountRuler()
        try {
            const before = harness.printedLabels()
            const refills = harness.refills()
            //A bpm EDIT IS THE ONE INPUT TO THIS BAND THAT NOTHING ELSE IN THE RENDERER NOTICES: it
            //changes no column's pixels, moves no `version` counter, is deliberately absent from
            //needsUnconditionalRepaint, and does not move `structureVersion` either - ComposedSong
            //writes bpm outside `#bumpStructure` because there is no graph edit behind it. So this
            //update repaints nothing at all unless syncColumnRulerTempo catches it, and the band
            //would go on printing the previous tempo until an unrelated scroll moved the window.
            harness.setBpm(BPM / 2)
            harness.push()
            const after = harness.printedLabels()
            expect(harness.refills()).toBe(refills + 1)
            //HALF THE TEMPO IS TWICE THE TIME, read through the song's own grid rather than by
            //doubling the previous strings: `formatMs` floors its minutes, so a doubled string is
            //not the string of a doubled time.
            expect(after.map(label => label.text)).toEqual(
                harness
                    .drawnColumns()
                    .filter(index => isColumnRulerLabel(index, harness.labelStep()))
                    .map(index => formatMs(harness.song.columnsDurationMs(0, index)))
            )
            expect(after.map(label => label.text)).not.toEqual(before.map(label => label.text))
            //...and the marks did NOT move: a tempo is not a geometry, so the ticks and the label
            //positions are exactly where they were and only the strings differ
            expect(after.map(label => label.x)).toEqual(before.map(label => label.x))
            //an update that leaves the tempo alone must not refill - the guard is on the FLIP, not
            //on every update that happens to carry a bpm
            harness.push()
            expect(harness.refills()).toBe(refills + 1)
        } finally {
            harness.destroy()
        }
    })

    it('a reading hidden across a theme edit comes back in the NEW ink', async () => {
        const harness = await mountRuler()
        const previousPrimary = ThemeProvider.get('primary').hex()
        try {
            //THE POOL IS INDEXED BY POSITION IN THE LABEL ARRAY and keeps every slot it has ever
            //grown, so the count of SHOWN readings is what moves - and a slot above that count is
            //hidden with whatever ink it was last shown in. The restyle gate is on the INK having
            //moved, which by construction only reaches the slots this refill paints; a slot hidden
            //across the edit and revealed afterwards is the one that gate cannot see.
            const wide = harness.labelInks().length
            harness.selectColumn(0)
            harness.push()
            const narrow = harness.labelInks().length
            //the premise, asserted rather than assumed: at scroll position 0 the leading quarter of
            //the window is clamped away (visibleColumnRange's `Math.max(0, ...)`), so fewer
            //readings are drawn and the slots above `narrow` are sitting hidden
            expect(narrow).toBeLessThan(wide)
            const before = harness.labelInks()[0]
            //`primary` and not `stripText`: the band's ink is
            //getTextColorFromBackground(primary), so a light/dark flip of the background is what
            //moves it - and moves it all the way, which is the case that shows up as white on white
            ThemeProvider.set('primary', '#ffffff')
            //BOTH DEBOUNCES, and that is why this is not the 60ms the accent test above waits: a
            //theme edit reaches this class through subscribeTheme's 50ms debounce, and `this.theme`
            //- which is where `pro.stripText` is read from - is rebuilt by the recalculateCacheAndSizes
            //pass behind a SECOND one. At 60ms the band still prints the previous ink, which is the
            //correct behavior and not the case this row is about.
            await vi.advanceTimersByTimeAsync(260)
            harness.push()
            const after = harness.labelInks()[0]
            expect(after).not.toBe(before)
            //...AND NOW REVEAL THE SLOTS THAT SAT OUT THE EDIT. Every reading on screen must carry
            //the ink the theme currently holds, not the one its slot was last shown in.
            harness.selectColumn(SELECTED)
            harness.push()
            const revealed = harness.labelInks()
            expect(revealed.length).toBe(wide)
            expect(revealed).toEqual(new Array(wide).fill(after))
        } finally {
            harness.destroy()
            //ThemeProvider is a singleton shared by every test in this file
            ThemeProvider.set('primary', previousPrimary)
        }
    })

    it('shows the hover ghost only over a desktop hover, in both scroll modes', async () => {
        for (const smoothScroll of [true, false]) {
            const harness = await mountRuler({smoothScroll})
            try {
                expect(harness.hoverVisible()).toBe(false)
                const hovered = SELECTED + 2
                harness.hoverColumn(hovered)
                expect(harness.hoverVisible()).toBe(true)
                expect(harness.hoverAlpha()).toBe(FLAG_HOVER_ALPHA)
                expect(harness.hoverX()).toBeCloseTo(
                    harness.xOfColumn(hovered) - harness.columnWidth() / 2,
                    6
                )
                //THE PLAYHEAD'S FLAG at a lower alpha, with its foot rounded as well: a rectangle
                //filling the band, drawn at the Graphics' OWN ORIGIN so that moving it costs an `x`
                //write rather than a GraphicsContext rebuild - viewportGraphics' own trade. ONE
                //closed subpath each, traced by hand: `roundRect` plus a squaring second primitive
                //would overlap, which pixi blends TWICE (see drawColumnRulerFlags). The playhead's
                //bottom edge is square because it is a SEAM - its own arrowhead continues out of the
                //band there; the ghost has no arrowhead, so its bottom corners are rounded too.
                const H = COLUMN_RULER_HEIGHT
                const R = FLAG_CORNER_RADIUS
                const W = FLAG_HALF_WIDTH
                const fill = ['fill', {color: ThemeProvider.get('accent').rgbNumber(), alpha: FLAG_SHAPE_ALPHA}]
                const top = [
                    ['lineTo', -W, R],
                    ['quadraticCurveTo', -W, 0, -W + R, 0],
                    ['lineTo', W - R, 0],
                    ['quadraticCurveTo', W, 0, W, R],
                ]
                expect(harness.flagOps()).toEqual([
                    ['moveTo', -W, H],
                    ...top,
                    ['lineTo', W, H],
                    ['closePath'],
                    fill,
                ])
                expect(harness.hoverOps()).toEqual([
                    ['moveTo', -W, H - R],
                    ...top,
                    ['lineTo', W, H - R],
                    ['quadraticCurveTo', W, H, W - R, H],
                    ['lineTo', -W + R, H],
                    ['quadraticCurveTo', -W, H, -W, H - R],
                    ['closePath'],
                    fill,
                ])
                harness.leaveRuler()
                expect(harness.hoverVisible()).toBe(false)
            } finally {
                harness.destroy()
            }
        }
    })

    it("stands the playhead's flag at the anchor at rest, and hides it in snap mode with the playhead", async () => {
        //THE FLAG IS THE PLAYHEAD'S (ADR-0014, drawn literally since 2026-08-29), so at rest it
        //stands where the playhead does - a quarter across in the Pro View - and it follows the
        //playhead's own visibility: `playheadIsVisible` is false with smooth scrolling OFF, where
        //the selected-column overlay is the mark instead and nothing hangs off the band.
        const gliding = await mountRuler({smoothScroll: true})
        try {
            expect(gliding.flagVisible()).toBe(true)
            expect(gliding.flagAlpha()).toBe(FLAG_ALPHA)
            expect(gliding.flagX()).toBeCloseTo(gliding.geometry().width * PRO_PLAYHEAD_FRACTION, 6)
        } finally {
            gliding.destroy()
        }
        const snapping = await mountRuler({smoothScroll: false})
        try {
            expect(snapping.flagVisible()).toBe(false)
        } finally {
            snapping.destroy()
        }
    })

    it('hides with the notes stage while recording audio, and comes back with it', async () => {
        const harness = await mountRuler()
        try {
            expect(harness.bandVisible()).toBe(true)
            harness.setRecording(true)
            harness.push()
            //A SCALE MARKED IN THE TIMESTAMPS OF COLUMNS NOBODY CAN SEE IS A SCALE FOR NOTHING, so
            //the band goes with the columns it scales (spec §7) - the same gate the zone's framing
            //and the row-label strip take.
            expect(harness.notesVisible()).toBe(false)
            expect(harness.bandVisible()).toBe(false)
            //THE MINI-TIMELINE IS HIDDEN TOO, and that is a rule that predates the ruler - see
            //'Audio recording does not render notes or timeline', which is where it is pinned. Spec
            //§7 reads "the mini-timeline stays up, unchanged"; only the second half of that is true
            //of this code, and phase B deliberately does not touch the strip's own gate to make the
            //first half true. Asserted here so the divergence is a decision on the record rather
            //than something rediscovered as a bug.
            expect(harness.timelineVisible()).toBe(false)
            harness.setRecording(false)
            harness.push()
            expect(harness.bandVisible()).toBe(true)
            expect(harness.notesVisible()).toBe(true)
        } finally {
            harness.destroy()
        }
    })

    it('builds no list, map, set or iterator in a steady frame of a wheel, the band and the camera included', async () => {
        const harness = await mountRuler({smoothScroll: true})
        try {
            harness.push()
            const renderer = harness.renderer
            const onFrame: (frameTimeMs: number) => void = renderer['onFrame']
            const window = renderer['drawnWindow']
            //a wheel's first event starts the motion; its frames apply where the events have put it
            harness.wheelOverNotes(3)
            onFrame(performance.now())
            const pro = renderer['proPaint']
            expect(pro).not.toBeNull()
            const spies = allocationSpies()
            const steady: number[][] = []
            let crossings = 0
            try {
                for (let frame = 1; frame <= 40; frame++) {
                    //the event between two frames is the hand's, and is not measured
                    harness.wheelOverNotes(3)
                    const first = window.first
                    const last = window.last
                    const x = harness.notesX()
                    const renders = harness.renders()
                    const before = spies.read()
                    onFrame(performance.now() + frame)
                    const made = countsBetween(before, spies.read())
                    expect(harness.notesX()).not.toBe(x)
                    expect(harness.renders()).toBe(renders + 1)
                    if (window.first === first && window.last === last) steady.push(made)
                    else crossings++
                }
            } finally {
                spies.restore()
            }
            expect(steady.length).toBeGreaterThan(30)
            expect(crossings).toBeGreaterThan(0)
            for (const made of steady) expect(made).toEqual(made.map(() => 0))
            //...and the Pro View's paint geometry is the one object every paint writes
            expect(renderer['proPaint']).toBe(pro)
            expect(renderer['drawnWindow']).toBe(window)
        } finally {
            harness.destroy()
        }
    })
})

// ---------------------------------------------------------------------------------------------
// PART ELEVEN: THE RULER SCRUB (CONTEXT.md: Column Ruler, Ruler Scrub; spec 2026-08-27 §6, phase C).
//
// PART TEN drives no pointer at all - the band draws there and does nothing. This part is the other
// half: what a press on it MEANS. The band is the Pro View's only click-to-select surface (a settled
// tap on the notes stage edits a cell there), so these rows are the whole of "pressing a column
// selects it, sounds it, and brings the canvas to it".
//
// THE ONE CLAIM THAT IS NOT LIKE THE OTHER GESTURES, and the one spec §10 flagged as the place the
// existing machinery does not simply extend: THE CANVAS HOLDS STILL. Every other pointer gesture on
// this canvas moves it - that is what `motion.position` is for - and a Ruler Scrub is a drag that
// deliberately never writes one, so `syncScrollSchedule`'s suspension holds the canvas where the
// press found it while the selection walks. Two consequences the rows below state separately,
// because they are covered by two different pieces of code:
//  - the canvas must not move for the WHOLE gesture, however many round-trips land inside it;
//  - the MARK must move anyway. update() suppresses the overlay repaint while a drag runs (it would
//    paint the new column against pixels the frame has not shifted yet), and here there is nothing
//    to be early against - so that suppression is lifted for this surface alone, and the cursor flag
//    is painted by the crossing itself, which is what covers the glide mode where update() has
//    nothing to notice at all.
//
// WHAT THESE ROWS CAN SEE: every `selectColumn` the renderer makes, with its `ignoreAudio` (which IS
// the sounding - the preview itself is Composer.svelte's and is not reachable from here), the notes
// container's own offset as the scroll position, the drawn overlay, and the flag's x. The audio
// throttle is read off the `ignoreAudio` stream against this file's driven clock.
describe('the Ruler Scrub', () => {
    /** PLAYHEAD_ALPHA - the flag is the playhead's own, so it carries the playhead's alpha. */
    const PLAYHEAD_ALPHA = 0.9
    /** PLAYHEAD_X_FRACTION.pro, restated as PART TEN restates it. */
    const PRO_PLAYHEAD_FRACTION = 0.25

    /**
     * A pro renderer whose band is pressable and whose selection ROUND-TRIPS, which is the one thing
     * mountRuler (a scene reader) does not need and every row here does: `selectColumn` writes
     * `song.selected` the way Composer.svelte does, and the test calls `push()` where Svelte would
     * hand the new state back. Keeping the push explicit is what lets a row assert what is true
     * BEFORE the round-trip lands - which is where the flag's own repaint lives.
     */
    async function mountScrub(options: {smoothScroll?: boolean} = {}) {
        const song = makeSong()
        const canvasEl = document.createElement('div')
        document.body.append(canvasEl)
        //hoisted for the reason mountRuler hoists it: `selectedColumns` is compared BY IDENTITY, so
        //a fresh literal per update makes every push a full repaint and any "this did not repaint"
        //claim pass for free
        const selectedColumns: number[] = []
        const selectColumnCalls: {index: number, ignoreAudio: boolean, forceAnchor: boolean}[] = []
        let reported: {
            width: number
            height: number
            timelineHeight: number
            rulerTop: number
            rowHeight: number
        } | null = null
        const state = (): ComposerRendererState => ({
            columns: song.columns,
            structureVersion: song.structureVersion,
            isPlaying: false,
            playbackColumnStartMs: performance.now(),
            playbackAnchorGeneration: 0,
            isRecordingAudio: false,
            instruments: song.instruments,
            songPitch: song.pitch,
            selected: song.selected,
            currentLayer: 0,
            beatMarks: 3,
            columnsPerCanvas: COLUMNS_PER_CANVAS,
            proView: true,
            viewLocked: true,
            keyboardRaised: false,
            noteNameType: 'Note name',
            breakpoints: song.breakpoints,
            selectedColumns,
            cutColumns: NO_CUT_COLUMNS,
            smoothScroll: options.smoothScroll ?? false,
            bpm: BPM,
        })
        const appsBefore = pixi.applications.length
        const loopsBefore = frameLoops.length
        const renderer = new ComposerRenderer(canvasEl, state(), {
            //COMPOSER.SVELTE'S OWN ORDER: the selection is written whatever `ignoreAudio` says - that
            //flag decides only whether the column is PREVIEWED, which happens downstream of the
            //write and is not this class's business
            selectColumn: (index, ignoreAudio, forceAnchor) => {
                selectColumnCalls.push({
                    index,
                    ignoreAudio: ignoreAudio ?? false,
                    forceAnchor: forceAnchor ?? false,
                })
                song.selected = index
            },
            toggleBreakpoint: () => {},
            onGeometryChange: geometry => {
                reported = {
                    width: geometry.width,
                    height: geometry.height,
                    timelineHeight: geometry.timelineHeight,
                    rulerTop: geometry.rulerTop,
                    rowHeight: geometry.rowHeight,
                }
            },
            onProCellTap: () => {},
            onProCellLongPress: () => false,
            onProCellLongPressDrag: () => {},
            onProCellLongPressEnd: () => {},
            onKeyboardDismiss: () => {},
            onViewUnlock: () => {},
        })
        await renderer.init()
        //the cache debounce, as every harness in this file waits it out: with no cache nothing is
        //painted and the overlay these rows read does not exist
        await vi.advanceTimersByTimeAsync(180)
        const [app] = pixi.applications.slice(appsBefore)
        expect(app.stage.children).toHaveLength(9)
        const notesColumns = app.stage.children[0]
        const band = app.stage.children[6]
        //the band's three children: content, hover ghost, the playhead's flag. The PLAYHEAD's line
        //rides the same seam - it is stage child 5, moved by an `x` OFFSET from the anchor it was
        //drawn at, so `playheadOffset` below is what says the whole mark travelled and not just the
        //part standing in the band.
        const hoverFlag = band.children[1] as unknown as {x: number, visible: boolean, alpha: number}
        const flag = band.children[2] as unknown as {x: number, visible: boolean, alpha: number}
        //stage child 5 in the Pro View: columns, the add-page button, the zone's framing, the
        //offscreen-note arrows, the add-page plus, the PLAYHEAD, the ruler's band, the row-label
        //strip, the mini-timeline (see mountPro).
        const playheadGraphics = app.stage.children[5] as unknown as {x: number, visible: boolean}
        const geometry = () => {
            if (!reported) throw new Error('the renderer reported no geometry')
            return reported
        }
        const columnWidth = () => nearestEven(geometry().width / COLUMNS_PER_CANVAS)
        const playheadX = () => geometry().width * PRO_PLAYHEAD_FRACTION
        /**
         * THE CANVAS x OF A COLUMN'S OWN LEFT EDGE, read off the live container offset rather than
         * computed from `song.selected`: during a scrub those two deliberately disagree - the
         * selection has moved and the canvas has not - so a column's x has to come from where the
         * canvas actually is. It is columnAtCanvasX's exact inverse, which is what makes the presses
         * below land on the column they name however the canvas got where it is.
         */
        const startOfColumn = (column: number) => notesColumns.x + column * columnWidth()
        const xOfColumn = (column: number) => startOfColumn(column) + columnWidth() / 2
        /**
         * THE TWO EDGE BANDS, as the renderer resolves them: the chevron buttons' own footprint
         * (CANVAS_SIDE_BUTTON_WIDTH), the left one held clear of the row-label strip by the same
         * proStripWidth ComposerCanvas.svelte insets the left chevron with. `depth` is 0 at the
         * band's inner boundary and 1 at the canvas' edge, which is the ramp's own parameter - so a
         * row can ask for the speed it wants rather than for a pixel and hope.
         */
        const stripInset = () => proStripWidth(geometry().rowHeight)
        const leftBandX = (depth: number) =>
            stripInset() + CANVAS_SIDE_BUTTON_WIDTH * (1 - depth)
        const rightBandX = (depth: number) =>
            geometry().width - CANVAS_SIDE_BUTTON_WIDTH * (1 - depth)

        return {
            song,
            geometry,
            columnWidth,
            playheadX,
            startOfColumn,
            xOfColumn,
            stripInset,
            leftBandX,
            rightBandX,
            selectColumnCalls,
            /** Every column handed to selectColumn, in order - the SELECTION stream. */
            selected: () => selectColumnCalls.map(call => call.index),
            /** ...and the subset of it that was allowed to sound: the AUDIO stream. */
            sounded: () =>
                selectColumnCalls.filter(call => !call.ignoreAudio).map(call => call.index),
            bandY: () => band.y,
            notesTop: () => notesColumns.y,
            flagX: () => flag.x,
            flagVisible: () => flag.visible,
            flagAlpha: () => flag.alpha,
            hoverVisible: () => hoverFlag.visible,
            /** The playhead's bar and arrowheads, as their offset from the anchor they are drawn at. */
            playheadOffset: () => playheadGraphics.x,
            playheadVisible: () => playheadGraphics.visible,
            renders: () => app.renders,
            /** Where the canvas is, in columns, read back through the offset the frame writes. */
            scrollPosition: () => (playheadX() - notesColumns.x) / columnWidth(),
            /**
             * The drawn columns carrying the SELECTED overlay - slot 2 at alpha 0.8, exactly what
             * selectedColumnsOf reads for the Compressed View's harness (ColumnView.paintSelection
             * draws the tools-only state at 0.4 and nothing here selects a range).
             */
            overlayColumns: () =>
                drawnViews(notesColumns)
                    .filter(column => {
                        const overlay = column.children[1]
                        return draws(overlay) && overlay.alpha === 0.8
                    })
                    .map(column => Math.round(column.x / columnWidth()))
                    .sort((a, b) => a - b),
            /** Whether a canvas point reaches the BAND, through its own hitarea in band-local space. */
            rulerAccepts(canvasX: number, canvasY: number) {
                const hitArea = band.hitArea as {contains(x: number, y: number): boolean}
                return hitArea.contains(canvasX - band.x, canvasY - band.y)
            },
            /** ...and whether it reaches the NOTES STAGE, which must never be the same point. */
            notesStageAccepts(canvasX: number, canvasY: number) {
                const hitArea = notesColumns.hitArea as {contains(x: number, y: number): boolean}
                return hitArea.contains(canvasX - notesColumns.x, canvasY - notesColumns.y)
            },
            /** The stage indexes the hit ORDER rests on - pixi walks children in reverse. */
            childOrder: () => ({
                notes: app.stage.children.indexOf(notesColumns),
                band: app.stage.children.indexOf(band),
                timeline: app.stage.children.length - 1,
            }),
            press(canvasX: number, pointerId = PRIMARY_POINTER) {
                band.emit('pointerdown', {globalX: canvasX, globalY: band.y + 10, pointerId})
            },
            move(canvasX: number, pointerId = PRIMARY_POINTER) {
                band.emit('pointermove', {globalX: canvasX, globalY: band.y + 10, pointerId})
            },
            release(canvasX: number, pointerId = PRIMARY_POINTER) {
                band.emit('pointerup', {globalX: canvasX, globalY: band.y + 10, pointerId})
            },
            pressOverNotes(canvasX: number) {
                notesColumns.emit('pointerdown', {
                    globalX: canvasX,
                    globalY: notesColumns.y + 10,
                    pointerId: PRIMARY_POINTER,
                })
            },
            /** A pointercancel, which pixi delivers to nothing and the window listener catches. */
            cancelPointer() {
                window.dispatchEvent(new Event('pointercancel'))
            },
            selectColumn(index: number) {
                song.selected = index
            },
            push() {
                renderer.update(state())
                deliverAskedFrame(frameLoops[loopsBefore])
            },
            destroy() {
                renderer.destroy()
                canvasEl.remove()
            },
        }
    }

    it('answers its own band across the whole canvas, and leaves the notes region to the stage', async () => {
        const harness = await mountScrub()
        try {
            const {width, rulerTop} = harness.geometry()
            const y = rulerTop + COLUMN_RULER_HEIGHT / 2
            expect(harness.bandY()).toBe(rulerTop)
            expect(harness.rulerAccepts(width / 2, y)).toBe(true)
            //THE FULL WIDTH, AND NO TIMELINE_INSET_* (spec §6). Those two bands exist to decline the
            //presses the three DOM timeline buttons stand over - and those buttons stand over the
            //MINI-TIMELINE, a different band flush above this one. Nothing floats over the ruler, so
            //its first and last columns are as pressable as the ones in the middle.
            expect(harness.rulerAccepts(0, y)).toBe(true)
            expect(harness.rulerAccepts(width, y)).toBe(true)
            expect(harness.rulerAccepts(TIMELINE_INSET_LEFT - 1, y)).toBe(true)
            expect(harness.rulerAccepts(width - TIMELINE_INSET_RIGHT + 1, y)).toBe(true)
            //...and its own y range and nothing either side of it: the mini-timeline's band above,
            //the notes region below
            expect(harness.rulerAccepts(width / 2, rulerTop - 0.5)).toBe(false)
            expect(harness.rulerAccepts(width / 2, rulerTop + COLUMN_RULER_HEIGHT - 0.5)).toBe(true)
            expect(harness.rulerAccepts(width / 2, rulerTop + COLUMN_RULER_HEIGHT + 0.5)).toBe(false)
            expect(harness.rulerAccepts(width / 2, harness.notesTop() + 100)).toBe(false)
            //THE STAGE DOES NOT ANSWER THE BAND, which is the half that keeps a scrub from also
            //editing a cell: testStageHitarea's `y` bound is the notes REGION, and the band is above
            //it, so this needs no exclusion of its own (spec §6)
            expect(harness.notesStageAccepts(width / 2, y)).toBe(false)
            //...and there is no dead row between the two: the first pixel past the band is the notes
            //region's own first row
            expect(harness.notesStageAccepts(width / 2, rulerTop + COLUMN_RULER_HEIGHT + 0.5)).toBe(true)
            //THE CHILD ORDER, which is what makes any of the above reachable: pixi's EventBoundary
            //walks children in REVERSE and returns on the first hit, so the band must be a LATER
            //child than the notes container or a press on it would be claimed by the columns
            //underneath - the same load-bearing rule testTimelineHitarea documents for the strip.
            const order = harness.childOrder()
            expect(order.band).toBeGreaterThan(order.notes)
            expect(order.band).toBeLessThan(order.timeline)
        } finally {
            harness.destroy()
        }
    })

    it('defers to a press that already owns the notes surface, and claims everything once it owns the gesture', async () => {
        const harness = await mountScrub()
        try {
            const {width, rulerTop} = harness.geometry()
            const y = rulerTop + COLUMN_RULER_HEIGHT / 2
            harness.pressOverNotes(width / 2)
            //THE DEFERRAL, inherited from the mini-timeline's own: the band is hit-tested BEFORE the
            //notes container, so without it a stage drag whose finger wanders up into the band is
            //claimed here and the drag freezes until it comes back down. It is also what keeps a
            //Duration Hold's second finger on its documented path (CONTEXT.md: Duration Hold) - with
            //the popover open under a finger on the canvas, a second finger anywhere scrolls the
            //song, and that press has to reach the stage rather than start a scrub.
            expect(harness.rulerAccepts(width / 2, y)).toBe(false)
            harness.cancelPointer()
            expect(harness.rulerAccepts(width / 2, y)).toBe(true)
            //...AND THE OTHER DIRECTION: once a scrub owns the gesture the band answers every point,
            //which is what puts it on the composed path pixi dispatches the moves and the release
            //along. A finger that wanders off the band - onto the notes, onto the mini-timeline, off
            //the canvas entirely - goes on tracking columns and still settles on release.
            harness.press(harness.xOfColumn(SELECTED))
            expect(harness.rulerAccepts(width / 2, harness.notesTop() + 100)).toBe(true)
            expect(harness.rulerAccepts(-1000, -1000)).toBe(true)
        } finally {
            harness.destroy()
        }
    })

    it('a press selects the column under it and sounds it, and re-pressing that column sounds it again', async () => {
        const harness = await mountScrub()
        try {
            const column = SELECTED + 3
            harness.press(harness.xOfColumn(column))
            //WITH AUDIO - `ignoreAudio` false - which is what makes this surface an instrument rather
            //than a scrollbar, and what every other gesture in this class deliberately does not do
            //(a drag, a wheel and a timeline scrub all publish silently).
            expect(harness.selectColumnCalls).toEqual([
                {index: column, ignoreAudio: false, forceAnchor: false},
            ])
            harness.push()
            harness.release(harness.xOfColumn(column))
            harness.push()
            //THE RE-PRESS (spec §2). The press is NOT gated on the column having changed: the band
            //is pressed to HEAR a column, so "you are already there" is not a reason to stay silent.
            //Every other publish in this file is behind a `column !== state.selected` test, which is
            //what this row is standing in front of.
            harness.press(harness.xOfColumn(column))
            expect(harness.selectColumnCalls.at(-1)).toEqual({
                index: column,
                ignoreAudio: false,
                forceAnchor: false,
            })
            expect(harness.sounded()).toEqual([column, column])
        } finally {
            harness.destroy()
        }
    })

    it('holds the canvas exactly where the press found it, and moves it on the release', async () => {
        const harness = await mountScrub()
        try {
            const frozen = harness.scrollPosition()
            expect(frozen).toBe(SELECTED)
            harness.press(harness.xOfColumn(SELECTED))
            harness.push()
            for (let step = 1; step <= 4; step++) {
                harness.move(harness.xOfColumn(SELECTED + step))
                //SVELTE HANDING `selected` BACK, which is the write that would move the canvas: with
                //no gesture running, an update carrying a new `selected` takes syncScrollSchedule's
                //snap branch and rest() assigns the position from it. The suspension is the drag,
                //and a `ruler` drag never writes a position for a frame to apply either.
                harness.push()
                await vi.advanceTimersByTimeAsync(48)
                expect(harness.scrollPosition()).toBeCloseTo(frozen, 6)
                expect(harness.selected().at(-1)).toBe(SELECTED + step)
            }
            //THE RELEASE IS WHAT MOVES IT (ADR-0014): the recentring is the feature the band was
            //asked for, not a side effect of it - and it settles on the column the finger LANDED on,
            //which is `state.selected` by then.
            harness.release(harness.xOfColumn(SELECTED + 4))
            expect(harness.scrollPosition()).toBeCloseTo(SELECTED + 4, 6)
            //A touch scrub has no hover state to preserve, and in snap mode there is no playhead for
            //the flag to be part of, so it ends with the gesture.
            expect(harness.flagVisible()).toBe(false)
            expect(harness.hoverVisible()).toBe(false)
        } finally {
            harness.destroy()
        }
    })

    it('sounds at most one column per throttle window while the selection tracks every crossing', async () => {
        const harness = await mountScrub()
        try {
            //THE PRESS OPENS THE WINDOW by sounding, so the first crossing of a slow scrub is already
            //past it - see RULER_SCRUB_AUDIO_MS.
            harness.press(harness.xOfColumn(SELECTED))
            expect(harness.sounded()).toEqual([SELECTED])
            //FOUR CROSSINGS INSIDE ONE 50ms WINDOW, 10ms apart. Every one of them is SELECTED - the
            //composer downstream reasons in columns, and a sweep that skipped some would leave the
            //mark, the readout and a running Duration Hold's span behind the finger - and not one of
            //them may sound.
            for (let step = 1; step <= 4; step++) {
                await vi.advanceTimersByTimeAsync(10)
                harness.move(harness.xOfColumn(SELECTED + step))
                harness.push()
            }
            expect(harness.selected()).toEqual([
                SELECTED,
                SELECTED + 1,
                SELECTED + 2,
                SELECTED + 3,
                SELECTED + 4,
            ])
            expect(harness.sounded()).toEqual([SELECTED])
            //THE COLUMN THE FINGER IS ON *NOW* sounds when the window opens, never a queued one: what
            //passed silently is gone, and the reading is always where the hand is.
            await vi.advanceTimersByTimeAsync(10)
            harness.move(harness.xOfColumn(SELECTED + 5))
            harness.push()
            expect(harness.sounded()).toEqual([SELECTED, SELECTED + 5])
            //...and the next crossing inside the NEW window is silent again, which is what says the
            //window is re-opened by the crossing that used it rather than by a fixed cadence
            await vi.advanceTimersByTimeAsync(10)
            harness.move(harness.xOfColumn(SELECTED + 6))
            harness.push()
            expect(harness.sounded()).toEqual([SELECTED, SELECTED + 5])
            //A SLOW SCRUB PAYS NOTHING FOR THE THROTTLE EXISTING: past the window every crossing
            //sounds, which is the ordinary case of browsing a song a column at a time.
            await vi.advanceTimersByTimeAsync(60)
            harness.move(harness.xOfColumn(SELECTED + 7))
            harness.push()
            await vi.advanceTimersByTimeAsync(60)
            harness.move(harness.xOfColumn(SELECTED + 8))
            harness.push()
            expect(harness.sounded()).toEqual([SELECTED, SELECTED + 5, SELECTED + 7, SELECTED + 8])
            //ONE EVENT THAT CROSSES SEVERAL COLUMNS PUBLISHES THE ONE IT LANDED ON, and not the run
            //between: the resolution is "the column under x", asked per event, so a pointer stream
            //slower than the hand is sparse in the same way the audio is.
            await vi.advanceTimersByTimeAsync(60)
            harness.move(harness.xOfColumn(SELECTED + 12))
            expect(harness.selected().at(-1)).toBe(SELECTED + 12)
            expect(harness.selected()).not.toContain(SELECTED + 10)
        } finally {
            harness.destroy()
        }
    })

    it('repaints the mark under the finger, over a canvas that is holding still', async () => {
        //SPEC §10'S FIRST RISK, and the one place the existing machinery does not simply extend.
        //update() suppresses the overlay repaint for the whole of a drag, because during a STAGE
        //drag the canvas is moving and painting the mark from an update puts it on the new column
        //against pixels the frame has not shifted yet - once per column crossed, which is what read
        //as the highlight flickering behind the drag. A Ruler Scrub is the opposite case: the canvas
        //is deliberately still, nothing is coming to reconcile with, and NOTHING ELSE would ever
        //repaint the mark - so with the suppression left in place the overlay freezes on the column
        //the scrub started from for the entire gesture.
        const harness = await mountScrub()
        try {
            harness.press(harness.xOfColumn(SELECTED))
            harness.push()
            expect(harness.overlayColumns()).toEqual([SELECTED])
            //THE FLAG IS THE MARK IN SNAP MODE, where `playheadIsVisible` is false and the bar and
            //arrowheads are not drawn at all - without it the surface the finger is on would give
            //back nothing. Full playhead alpha, distinct from the 50% mouse preview beside it.
            expect(harness.flagVisible()).toBe(true)
            expect(harness.playheadVisible()).toBe(false)
            expect(harness.flagAlpha()).toBe(PLAYHEAD_ALPHA)
            const frozen = harness.scrollPosition()
            for (let step = 1; step <= 3; step++) {
                harness.move(harness.xOfColumn(SELECTED + step))
                //the round-trip is the only thing that can paint the OVERLAY: the crossing knows the
                //column but not which view is losing the mark, and `overlayColumn` is written by
                //update() and by the constructor and by nothing else
                harness.push()
                expect(harness.overlayColumns()).toEqual([SELECTED + step])
                expect(harness.scrollPosition()).toBeCloseTo(frozen, 6)
                //...and THE FLAG, which is the other mark and comes from the crossing itself rather
                //than from the update - at the scrubbed column's own left edge, which is where the
                //playhead will be standing once the release has settled the canvas there
                expect(harness.flagX()).toBeCloseTo(harness.startOfColumn(SELECTED + step), 6)
            }
            //THE SUPPRESSION IS LIFTED FOR THIS SURFACE AND NO OTHER: a stage drag reaching the same
            //branch still waits for its frame, which the rows in PART SEVEN state.
            harness.release(harness.xOfColumn(SELECTED + 3))
            harness.push()
            expect(harness.overlayColumns()).toEqual([SELECTED + 3])
            //...and in snap mode the release takes the flag with it: the canvas arrived at once
            //(easeTo settles outright there), so there is nothing left to ride home
            expect(harness.flagVisible()).toBe(false)
        } finally {
            harness.destroy()
        }
    })

    it('moves the flag with the finger while gliding, where no update paints anything at all', async () => {
        const harness = await mountScrub({smoothScroll: true})
        try {
            harness.press(harness.xOfColumn(SELECTED))
            harness.push()
            //GLIDE MODE DRAWS NO SELECTED OVERLAY AT ALL (R1's mutual exclusion), so the flag is the
            //only mark this mode has above the playhead line - and update() has nothing whatever to
            //notice here: `overlayColumn` is NO_OVERLAY_COLUMN before and after, and the scroll
            //position is frozen by the gesture. The crossing's own repaint is what draws this.
            expect(harness.overlayColumns()).toEqual([])
            const before = harness.renders()
            harness.move(harness.xOfColumn(SELECTED + 2))
            expect(harness.flagX()).toBeCloseTo(harness.startOfColumn(SELECTED + 2), 6)
            //THE WHOLE MARK TRAVELLED, not just the part standing in the band: the bar and its two
            //arrowheads are moved by an OFFSET from the anchor they were drawn at, which is one
            //property write against the GraphicsContext rebuild a redraw at a new centre would cost.
            expect(harness.playheadOffset()).toBeCloseTo(
                harness.startOfColumn(SELECTED + 2) - harness.playheadX(),
                6
            )
            //...and RENDERED BY THE NEXT FRAME, which the crossing asked for itself (ADR-0029: a
            //change renders in a frame, once): the scrub's frames move nothing, and no update would
            //ask in this mode. The scene above was written by the move, BEFORE the round-trip, which
            //is the point of it being the crossing's own - a mark pinned to a fingertip cannot wait
            //a microtask for Svelte - and the frame runs before the browser next paints.
            await vi.advanceTimersByTimeAsync(16)
            expect(harness.renders()).toBeGreaterThan(before)
            expect(harness.selectColumnCalls.at(-1)?.index).toBe(SELECTED + 2)
            harness.push()
            expect(harness.flagX()).toBeCloseTo(harness.startOfColumn(SELECTED + 2), 6)
            //A MOVE INSIDE ONE COLUMN REPAINTS NOTHING: the flag is column-addressed, so it moves
            //once per crossing and never per event (CONTEXT.md: Column Ruler - "no press lands
            //between two columns")
            await vi.advanceTimersByTimeAsync(16)
            const settled = harness.renders()
            harness.move(harness.xOfColumn(SELECTED + 2) + 2)
            await vi.advanceTimersByTimeAsync(16)
            expect(harness.renders()).toBe(settled)
            expect(harness.selectColumnCalls.at(-1)?.index).toBe(SELECTED + 2)
        } finally {
            harness.destroy()
        }
    })

    it('a scrub the page forgets settles instead of leaving the canvas frozen', async () => {
        const harness = await mountScrub()
        try {
            harness.press(harness.xOfColumn(SELECTED))
            harness.push()
            harness.move(harness.xOfColumn(SELECTED + 2))
            harness.push()
            //A pointercancel REACHES NO PIXI HANDLER AT ALL - EventSystem registers nothing for it -
            //so the window backstop is the only thing that can end this gesture. A `dragging` motion
            //nothing ends freezes the whole canvas for the life of the renderer: syncScrollSchedule
            //would return at its first statement on every update after it, with the song playing on.
            harness.cancelPointer()
            expect(harness.scrollPosition()).toBeCloseTo(SELECTED + 2, 6)
            expect(harness.flagVisible()).toBe(false)
            //...and the canvas follows the selection again, which is the suspension being over
            harness.selectColumn(SELECTED + 6)
            harness.push()
            expect(harness.scrollPosition()).toBeCloseTo(SELECTED + 6, 6)
        } finally {
            harness.destroy()
        }
    })

    it('is one gesture at a time: a second pointer neither walks the scrub nor ends it', async () => {
        const harness = await mountScrub()
        try {
            harness.press(harness.xOfColumn(SELECTED))
            harness.push()
            harness.move(harness.xOfColumn(SELECTED + 1))
            harness.push()
            const walked = harness.selected().length
            //THE SECOND POINTER, which pixi delivers to this same container - a second finger, or a
            //right-button press during a left-button drag (see rulerPointer's `id`). The composer has
            //ONE selection, so it cannot be a second scrub: it could only walk this one's column and
            //spend its throttle.
            harness.press(harness.xOfColumn(SELECTED + 9), SECOND_POINTER)
            harness.move(harness.xOfColumn(SELECTED + 9), SECOND_POINTER)
            expect(harness.selected()).toHaveLength(walked)
            //...and its release is not this gesture ending: the canvas must not settle under the
            //finger still holding it
            harness.release(harness.xOfColumn(SELECTED + 9), SECOND_POINTER)
            expect(harness.scrollPosition()).toBeCloseTo(SELECTED, 6)
            //the owning pointer still owns it, and its own release still settles
            harness.move(harness.xOfColumn(SELECTED + 2))
            harness.push()
            harness.release(harness.xOfColumn(SELECTED + 2))
            expect(harness.scrollPosition()).toBeCloseTo(SELECTED + 2, 6)
        } finally {
            harness.destroy()
        }
    })

    // ── THE EDGE CREEP (CONTEXT.md: Ruler Scrub; spec 2026-08-27, USER REVISION) ─────────────────
    //
    // The rows above are the gesture as it was first shipped: the canvas holds still and the
    // selection follows the finger. The rows below are the ONE carve-out of that, which the user
    // asked for after first rejecting it - a scrub held inside either of the two edge bands (the
    // chevron buttons' own footprint) walks the canvas toward the song's start or end, faster the
    // deeper the push, while the selection rides the columns going past under the held finger.
    //
    // WHAT MAKES THESE ROWS DIFFERENT FROM EVERY OTHER ROW IN THIS PART: they advance the CLOCK and
    // nothing else. A finger held motionless in a band emits no pointer events at all, so there is
    // no move to drive, and the whole feature is a frame reading a stored x - which is exactly why
    // it could regress without a single row above noticing.

    it('creeps toward the song end while the finger is held in the right band, and not before', async () => {
        const harness = await mountScrub()
        try {
            harness.press(harness.xOfColumn(SELECTED))
            harness.push()
            //THE OLD INVARIANT, STILL TRUE OF EVERYTHING BUT THE BANDS: a whole second of frames on a
            //scrub held in the middle of the canvas moves nothing. This is the regression guard the
            //carve-out is measured against, and it is a SECOND rather than the 48ms the row above
            //advances - at the floor speed of 2 columns/second even a mis-scoped band would show.
            await vi.advanceTimersByTimeAsync(1000)
            expect(harness.scrollPosition()).toBeCloseTo(SELECTED, 6)
            expect(harness.selected()).toEqual([SELECTED])
            //...and now into the band, halfway between its inner boundary and the canvas edge, which
            //is the ramp's midpoint: 4 columns a second.
            harness.move(harness.rightBandX(0.5))
            harness.push()
            const atEdge = harness.selected().at(-1)!
            expect(atEdge).toBeGreaterThan(SELECTED)
            await vi.advanceTimersByTimeAsync(1000)
            //FOUR COLUMNS OF CANVAS, and the position is a WHOLE one because this harness snaps -
            //the creep keeps its own unrounded accumulator so that a rate below one column per frame
            //is not rounded away, and publishes the snapped value the mode asks for.
            const mid = (RULER_EDGE_SCROLL_MIN_COLUMNS_PER_SECOND +
                RULER_EDGE_SCROLL_MAX_COLUMNS_PER_SECOND) / 2
            expect(harness.scrollPosition()).toBe(SELECTED + mid)
            //THE SELECTION RIDES THE COLUMNS GOING PAST, which is the half of the feature that is not
            //scrolling: the finger has not moved, so what changed under it is the song.
            expect(harness.selected().at(-1)).toBe(atEdge + mid)
            harness.push()
            expect(harness.overlayColumns()).toEqual([atEdge + mid])
            //...and the flag stays pinned to the column under the finger while the canvas moves
            expect(harness.flagX()).toBeCloseTo(harness.startOfColumn(atEdge + mid), 6)
        } finally {
            harness.destroy()
        }
    })

    it('creeps only over the time since the press, even on a frame that began before it', async () => {
        const harness = await mountScrub({smoothScroll: true})
        try {
            //nothing has run a frame for a while, so the frames below are later than the last one
            await vi.advanceTimersByTimeAsync(40)
            //PRESSED IN THE BAND, which stamps the creep's clock in the handler
            const pressedAt = performance.now()
            harness.press(harness.rightBandX(0.5))
            const at = harness.scrollPosition()
            //the frame that began 6ms before the press was handled: no creep, and no stamp moved back
            page.runFrame(pressedAt - 6)
            expect(harness.scrollPosition()).toBe(at)
            //...so the creeps of a frame 4ms after the press and of a whole frame after that stand
            //as 4 to 16 - not 10 to 16, which is what a stamp moved back to the early frame gives
            page.runFrame(pressedAt + 4)
            const first = harness.scrollPosition() - at
            page.runFrame(pressedAt + 20)
            const second = harness.scrollPosition() - at - first
            expect(first).toBeGreaterThan(0)
            expect(first / second).toBeCloseTo(4 / 16, 9)
        } finally {
            harness.destroy()
        }
    })

    it('mirrors it in the left band, at the speed the depth of the push asks for', async () => {
        const harness = await mountScrub()
        try {
            harness.press(harness.xOfColumn(SELECTED))
            harness.push()
            //DEPTH 1 IS THE CANVAS' EDGE - here the row-label strip's own inside edge, which is where
            //ComposerCanvas.svelte stands the left chevron so it does not cover the pitch labels.
            harness.move(harness.leftBandX(1))
            harness.push()
            const atEdge = harness.selected().at(-1)!
            await vi.advanceTimersByTimeAsync(1000)
            expect(harness.scrollPosition()).toBe(
                SELECTED - RULER_EDGE_SCROLL_MAX_COLUMNS_PER_SECOND
            )
            expect(harness.selected().at(-1)).toBe(atEdge - RULER_EDGE_SCROLL_MAX_COLUMNS_PER_SECOND)
            //...AND THE INNER BOUNDARY IS THE FLOOR SPEED, not zero: a band whose first pixel did
            //nothing would have a dead strip exactly where the user is already pushing.
            harness.move(harness.leftBandX(0))
            await vi.advanceTimersByTimeAsync(1000)
            expect(harness.scrollPosition()).toBe(
                SELECTED -
                    RULER_EDGE_SCROLL_MAX_COLUMNS_PER_SECOND -
                    RULER_EDGE_SCROLL_MIN_COLUMNS_PER_SECOND
            )
            //LEAVING THE BAND STOPS IT, and leaves the canvas where the creep got it to: the finger
            //is still down, the gesture is still a scrub, and the selection goes on following it.
            const stopped = harness.scrollPosition()
            harness.move(harness.xOfColumn(SELECTED))
            await vi.advanceTimersByTimeAsync(1000)
            expect(harness.scrollPosition()).toBe(stopped)
        } finally {
            harness.destroy()
        }
    })

    it('stops at the last column and stays a scrub there', async () => {
        const harness = await mountScrub()
        try {
            const last = harness.song.columns.length - 1
            harness.selectColumn(last - 19)
            harness.push()
            expect(harness.scrollPosition()).toBeCloseTo(last - 19, 6)
            harness.press(harness.xOfColumn(last - 19))
            harness.push()
            harness.move(harness.rightBandX(1))
            //ten seconds at the top speed is ~60 columns against the ~19 that remain, so this is the
            //clamp being asked for rather than the song being long enough to hide it
            await vi.advanceTimersByTimeAsync(10_000)
            expect(harness.scrollPosition()).toBe(last)
            expect(harness.selected().at(-1)).toBe(last)
            //THE CLAMP IS NOT AN ENDING: nothing here releases the pointer or leaves the motion, so a
            //finger held against the edge of a song that has run out simply stops moving it, and the
            //release still recentres from wherever it ended up.
            const arrived = harness.selected().length
            await vi.advanceTimersByTimeAsync(2000)
            expect(harness.scrollPosition()).toBe(last)
            expect(harness.selected()).toHaveLength(arrived)
            harness.push()
            harness.release(harness.rightBandX(1))
            expect(harness.scrollPosition()).toBe(last)
        } finally {
            harness.destroy()
        }
    })

    it("puts the creep's own crossings through the scrub's audio throttle", async () => {
        const harness = await mountScrub({smoothScroll: true})
        try {
            const columnWidth = harness.columnWidth()
            //A HELD x ONE PIXEL SHORT OF A COLUMN'S RIGHT EDGE, deep in the right band: the creep
            //needs 1/columnWidth of a column to cross it, i.e. ~2ms at the top speed, which is what
            //puts a CREEP crossing inside the 50ms window a MOVE crossing has just opened. Every
            //other crossing a creep makes is a sixth of a second apart and sounds; this is the one
            //case where the two sources of crossings meet, and they must meet at one throttle.
            const edgeColumn = Math.floor(
                (harness.geometry().width - 2 - harness.startOfColumn(0)) / columnWidth
            )
            const held = harness.startOfColumn(edgeColumn) + columnWidth - 1
            harness.press(harness.xOfColumn(SELECTED))
            expect(harness.sounded()).toEqual([SELECTED])
            //the move's own crossing, at the same instant as the press's sound: silent
            harness.move(held)
            expect(harness.selected().at(-1)).toBe(edgeColumn)
            expect(harness.sounded()).toEqual([SELECTED])
            await vi.advanceTimersByTimeAsync(30)
            //...and the creep's first crossing, still inside that window: also silent, and SELECTED
            //all the same - the selection is never throttled, only the preview is
            expect(harness.selected().at(-1)).toBe(edgeColumn + 1)
            expect(harness.sounded()).toEqual([SELECTED])
            //past the window a creep sounds every column it walks over, which at 10 columns a second
            //is what a run through a song is supposed to be
            await vi.advanceTimersByTimeAsync(400)
            expect(harness.sounded().length).toBeGreaterThan(1)
            expect(harness.sounded().at(-1)).toBe(harness.selected().at(-1))
        } finally {
            harness.destroy()
        }
    })
})

// ---------------------------------------------------------------------------------------------
// THE PRO VIEW'S ROW BANDS (ComposerRenderer.paintProRowBands).
//
// The inert rows inside the current layer's Editable Zone are marked by each column view's band
// mesh - a quad of the repeating hatch per inert row on screen, whose corners, tile coordinates and
// tint a paint rewrites in place - where they were rects filled into the view's tail Graphics, whose
// every change made pixi rebuild the notes group's instructions. What is pinned here: that a glide, a
// wheel, a camera ease and a zoom change no Graphics, no structure of the notes group and no mesh's
// count of vertices for them; that the bands
// a column shows are the ones a freshly mounted renderer shows, over a long run across layers,
// tempo changers, the counter alternation and the song's end; and that they are made again with
// the cache on every path that makes it again, and none is left behind on destroy.
describe("the Pro View's row bands", () => {
    /**
     * A pro renderer whose layer, playback, smooth scrolling and View Lock the test drives, with the
     * notes group's columns read as describeColumn reads them. `song` lets a second one be mounted
     * on the first one's song, which is the fresh-mount reference.
     */
    async function mountBands(
        options: {song?: ComposedSong, currentLayer?: number, smoothScroll?: boolean, viewLocked?: boolean} = {}
    ) {
        const song = options.song ?? makeSong()
        const canvasEl = document.createElement('div')
        document.body.append(canvasEl)
        //hoisted, as every pro harness here does: a fresh literal per update is a full repaint
        const selectedColumns: number[] = []
        const props = {
            currentLayer: options.currentLayer ?? 0,
            isPlaying: false,
            playbackColumnStartMs: performance.now(),
            playbackAnchorGeneration: 0,
            smoothScroll: options.smoothScroll ?? false,
            viewLocked: options.viewLocked ?? true,
        }
        const state = (): ComposerRendererState => ({
            columns: song.columns,
            structureVersion: song.structureVersion,
            isPlaying: props.isPlaying,
            playbackColumnStartMs: props.playbackColumnStartMs,
            playbackAnchorGeneration: props.playbackAnchorGeneration,
            isRecordingAudio: false,
            instruments: song.instruments,
            songPitch: song.pitch,
            selected: song.selected,
            currentLayer: props.currentLayer,
            beatMarks: 3,
            columnsPerCanvas: COLUMNS_PER_CANVAS,
            proView: true,
            viewLocked: props.viewLocked,
            keyboardRaised: false,
            noteNameType: 'Note name',
            breakpoints: song.breakpoints,
            selectedColumns,
            cutColumns: NO_CUT_COLUMNS,
            smoothScroll: props.smoothScroll,
            bpm: BPM,
        })
        const appsBefore = pixi.applications.length
        const loopsBefore = frameLoops.length
        const renderer = new ComposerRenderer(canvasEl, state(), {
            selectColumn: () => {},
            toggleBreakpoint: () => {},
            onGeometryChange: () => {},
            onProCellTap: () => {},
            onProCellLongPress: () => false,
            onProCellLongPressDrag: () => {},
            onProCellLongPressEnd: () => {},
            onKeyboardDismiss: () => {},
            //Composer.svelte opens the padlock when the renderer asks, as a zoom does
            onViewUnlock: () => {
                props.viewLocked = false
            },
        })
        await renderer.init()
        await vi.advanceTimersByTimeAsync(180)
        const [app] = pixi.applications.slice(appsBefore)
        //the notes group, which a replacement Application after a lost context takes over as it is
        const notesColumns = app.stage.children[0]
        /** The cache this renderer built last, on the Application it draws with now. */
        const currentCache = (): ComposerCache => {
            const application: unknown = renderer['notesApp']
            for (let i = caches.length - 1; i >= 0; i--) {
                if (caches[i].app === application) return caches[i].cache
            }
            throw new Error('this renderer has built no ComposerCache')
        }
        return {
            song,
            props,
            renderer,
            app,
            notesGroup: () => notesColumns,
            /** Every drawn column, as the rest of this file describes one. */
            columns(): PaintedColumn[] {
                const slots = textureSlots(currentCache())
                return drawnViews(notesColumns).map(view => describeColumn(view, slots, COLUMN_WIDTH))
            },
            push() {
                renderer.update(state())
                deliverAskedFrame(frameLoops[loopsBefore])
            },
            /** A PLAIN wheel over the notes canvas: the song's own horizontal scroll. */
            wheelOverNotes(deltaY: number) {
                app.canvas.dispatchEvent(
                    new WheelEvent('wheel', {deltaY, deltaMode: WheelEvent.DOM_DELTA_PIXEL, cancelable: true})
                )
            },
            /** A ctrl+wheel over the notes canvas: the Pro View's zoom, about `canvasY`. */
            wheelZoom(deltaY: number, canvasY: number) {
                app.canvas.dispatchEvent(
                    new WheelEvent('wheel', {deltaY, clientY: canvasY, ctrlKey: true, cancelable: true})
                )
            },
            destroy() {
                renderer.destroy()
                canvasEl.remove()
            },
        }
    }
    type BandsHarness = Awaited<ReturnType<typeof mountBands>>

    /** Every column of this renderer draws what one freshly mounted at its state draws. */
    async function expectFreshMount(harness: BandsHarness) {
        const reference = await mountBands({song: harness.song, currentLayer: harness.props.currentLayer})
        try {
            reference.push()
            expect(harness.columns()).toEqual(reference.columns())
        } finally {
            reference.destroy()
        }
    }

    /** Points the structure and Graphics counters at the notes group, from zero. */
    function watch(harness: BandsHarness) {
        counters.reset()
        counters.watched = harness.notesGroup()
    }

    /** The inert Note Numbers of an instrument's zone at the song's Basepoint, as one key. */
    function inertNumbers(name: string, song: ComposedSong): string {
        const zone = editableZone(name, song.pitch)
        const inert: number[] = []
        for (let number = zone.min; number <= zone.max; number++) if (!zone.numbers.has(number)) inert.push(number)
        return inert.join(',')
    }

    it('moves, sizes, tints and offsets them in a glide, a wheel, a camera ease and a zoom, changing no Graphics and no structure of the notes group', async () => {
        const song = makeSong()
        //no held note anywhere, so that the tails' own Graphics has nothing to say either
        for (let column = 0; column < song.columns.length; column += 8) {
            song.setNoteSpan(column, 0, numberOf(column % 7, 0), 1)
        }
        const harness = await mountBands({song, smoothScroll: true, viewLocked: false})
        try {
            harness.push()
            const props = harness.props
            //the ring warmed as in the pool's glide rows, so that no view grows a note sprite
            for (let step = 0; step < 26; step++) {
                song.selected -= 1
                harness.push()
            }
            for (let step = 0; step < 66; step++) {
                song.selected += 1
                harness.push()
            }
            song.selected = 30
            harness.push()
            await vi.advanceTimersByTimeAsync(400)

            //A GLIDE, playing
            const WHOLE = Math.round(60000 / BPM)
            props.playbackAnchorGeneration += 1
            props.playbackColumnStartMs = performance.now()
            props.isPlaying = true
            harness.push()
            await vi.advanceTimersByTimeAsync(WHOLE)
            const firstBefore = harness.columns()[0].index
            watch(harness)
            for (let column = 0; column < 20; column++) {
                props.playbackColumnStartMs = performance.now()
                song.selected += 1
                harness.push()
                await vi.advanceTimersByTimeAsync(WHOLE)
            }
            //not vacuous: twenty columns entered, and every drawn column shows bands
            expect(harness.columns()[0].index - firstBefore).toBe(20)
            expect(harness.columns().every(column => column.bands.length > 0)).toBe(true)
            expect(counters.graphicsRedrawn).toBe(0)
            expect(counters.meshResizes).toBe(0)
            expect(counters.structure).toMatchObject({added: 0, removed: 0, visibleFlips: 0})
            props.isPlaying = false
            harness.push()
            await vi.advanceTimersByTimeAsync(400)

            //A WHEEL, stopped
            const x = harness.notesGroup().x
            watch(harness)
            for (let event = 0; event < 12; event++) {
                harness.wheelOverNotes(40)
                await vi.advanceTimersByTimeAsync(16)
            }
            await vi.advanceTimersByTimeAsync(400)
            expect(harness.notesGroup().x).not.toBe(x)
            expect(counters.graphicsRedrawn).toBe(0)
            expect(counters.meshResizes).toBe(0)
            expect(counters.structure).toMatchObject({added: 0, removed: 0, visibleFlips: 0})

            //A CAMERA EASE, the scrollbar's track press: every band moves with the rows
            const rowHeight: number = harness.renderer['proRowHeightPx']()
            const cameraY: number = harness.renderer['cameraY']
            const before = harness.columns()
            watch(harness)
            harness.renderer.scrollProCameraTo(cameraY + 3.5 * rowHeight, true)
            await vi.advanceTimersByTimeAsync(300)
            const moved: number = harness.renderer['cameraY'] - cameraY
            expect(moved).toBeGreaterThan(0)
            expect(counters.graphicsRedrawn).toBe(0)
            expect(counters.meshResizes).toBe(0)
            expect(counters.structure).toMatchObject({added: 0, removed: 0, swapped: 0, visibleFlips: 0})
            const after = harness.columns()
            //the rows that stayed on screen are the same rows, `moved` higher
            const kept = before[0].bands.filter(band =>
                after[0].bands.some(other => Math.abs(other.y - (band.y - moved)) < 0.001)
            )
            expect(kept.length).toBeGreaterThan(0)

            //A ZOOM, before the cache is made again for it: the bands take the new row height
            watch(harness)
            harness.wheelZoom(-120, 400)
            await vi.advanceTimersByTimeAsync(16)
            const zoomedRow: number = harness.renderer['proRowHeightPx']()
            expect(zoomedRow).not.toBe(rowHeight)
            for (const column of harness.columns()) {
                for (const band of column.bands) expect(band.height).toBeCloseTo(zoomedRow, 3)
            }
            expect(counters.graphicsRedrawn).toBe(0)
            expect(counters.meshResizes).toBe(0)
            expect(counters.structure).toMatchObject({added: 0, removed: 0, swapped: 0, visibleFlips: 0})
        } finally {
            harness.destroy()
        }
    })

    it("shows on every column the bands a fresh mount shows, over a run across layers, tempo changers, the counter alternation and the song's end", async () => {
        const song = makeSong()
        //every tempo changer, on a run of columns the window crosses
        for (let column = 44; column < 56; column++) {
            song.setTempoChangerAt(column, TEMPO_CHANGERS[1 + (column % (TEMPO_CHANGERS.length - 1))])
        }
        //a third layer on an instrument whose inert rows are not the first layer's
        const other = INSTRUMENTS.find(name => inertNumbers(name, song) !== inertNumbers(INSTRUMENTS[0], song))
        if (other === undefined) throw new Error('no instrument of this game has other inert rows')
        song.addInstrument(other)
        const harness = await mountBands({song})
        try {
            harness.push()
            const seen: PaintedColumn[][] = []
            const checkpoint = async () => {
                seen.push(harness.columns())
                await expectFreshMount(harness)
            }
            const walk = (by: number, steps: number) => {
                for (let step = 0; step < steps; step++) {
                    song.selected += by
                    harness.push()
                }
            }
            //forward over the tempo changers and two bars of the alternation
            walk(1, 12)
            await checkpoint()
            //onto the third layer, and back over them
            harness.props.currentLayer = 2
            harness.push()
            await checkpoint()
            walk(-1, 9)
            await checkpoint()
            harness.props.currentLayer = 1
            harness.push()
            walk(1, 5)
            await checkpoint()
            //to the song's end, where the window runs past the last column
            song.selected = song.columns.length - 8
            harness.push()
            walk(1, 7)
            await checkpoint()
            harness.props.currentLayer = 2
            harness.push()
            walk(-1, 20)
            await checkpoint()
            harness.props.currentLayer = 0
            harness.push()
            walk(-1, 30)
            await checkpoint()

            //NOT VACUOUS: the run showed both line widths, both colours of the alternation and the
            //tempo changers' own, layers with different inert rows, and the song's last column
            const bands = seen.flat().flatMap(column => column.bands)
            expect(bands.length).toBeGreaterThan(0)
            expect(new Set(bands.map(band => band.width))).toEqual(
                new Set([COLUMN_WIDTH - GRID_LINE_WIDTH, COLUMN_WIDTH - GRID_BAR_LINE_WIDTH])
            )
            const {inertRows} = harness.renderer['theme'].pro
            const tints = new Set(bands.map(band => band.tint))
            for (const tint of inertRows.standard) expect(tints).toContain(tint)
            expect(inertRows.tempo.slice(1).some((tint: number) => tints.has(tint))).toBe(true)
            //(the two layers' inert rows differ as Note Numbers; where they fall on screen depends on
            //each zone's framing too, so that is left to the fresh mount)
            expect(inertNumbers(other, song)).not.toBe(inertNumbers(INSTRUMENTS[0], song))
            expect(seen[4].at(-1)?.index).toBe(song.columns.length - 1)
            for (const band of bands) expect(band.texture).toBe('hatch')
            //...and the tile starts where the Graphics' fill started it: `index * width` into the
            //song across, the camera's top down, modulo the tile, in the tile's own units
            const cameraY: number = harness.renderer['cameraY']
            for (const column of seen[6]) {
                for (const band of column.bands) {
                    expect(band.u).toBeCloseTo(((column.index * COLUMN_WIDTH) % GRID_HATCH_SPACING) / GRID_HATCH_SPACING, 5)
                    expect(band.v).toBeCloseTo((band.y + (cameraY % GRID_HATCH_SPACING)) / GRID_HATCH_SPACING, 3)
                }
            }
        } finally {
            harness.destroy()
        }
    })

    it('makes them again with the cache on a resize, a theme change, a zoom and a lost context, and leaves none behind on destroy', async () => {
        const previousPrimary = ThemeProvider.get('primary').hex()
        counters.reset()
        const harness = await mountBands()
        try {
            harness.push()
            /** Every drawn column shows bands, all on the CURRENT cache's tile, and no view is lost. */
            const expectMadeAgain = () => {
                const columns = harness.columns()
                expect(columns.length).toBeGreaterThan(0)
                for (const column of columns) {
                    expect(column.bands.length).toBeGreaterThan(0)
                    for (const band of column.bands) expect(band.texture).toBe('hatch')
                }
                //the band meshes of every pool dropped so far are destroyed with it: one per view
                const live = counters.constructed.meshes - counters.destroyed.meshes
                expect(live).toBe(harness.renderer['columnViews'].length)
            }
            expectMadeAgain()

            //A RESIZE to a shorter window: another row height, another cache
            const rowHeight: number = harness.renderer['proRowHeightPx']()
            vi.spyOn(document.body, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1920, 860))
            window.dispatchEvent(new Event('resize'))
            await vi.advanceTimersByTimeAsync(180)
            expect(harness.renderer['proRowHeightPx']()).not.toBe(rowHeight)
            expectMadeAgain()
            await expectFreshMount(harness)

            //A THEME CHANGE, which retints every band
            const tint = harness.columns()[0].bands[0].tint
            ThemeProvider.set('primary', '#ffffff')
            await vi.advanceTimersByTimeAsync(200)
            expect(harness.columns()[0].bands[0].tint).not.toBe(tint)
            expectMadeAgain()
            await expectFreshMount(harness)

            //A ZOOM, once its cache lands
            harness.wheelZoom(-120, 400)
            await vi.advanceTimersByTimeAsync(200)
            expectMadeAgain()

            //A LOST CONTEXT: a replacement Application, a new cache, a new pool
            harness.app.canvas.dispatchEvent(new Event('webglcontextlost', {cancelable: true}))
            await vi.advanceTimersByTimeAsync(WEBGL_CONTEXT_RECOVERY_TIMEOUT_MS + 200)
            expect(pixi.applications.at(-1)).not.toBe(harness.app)
            expectMadeAgain()
        } finally {
            harness.destroy()
            ThemeProvider.set('primary', previousPrimary)
        }
        expect(counters.constructed.meshes).toBeGreaterThan(0)
        expect(counters.destroyed.meshes).toBe(counters.constructed.meshes)
    })
})
