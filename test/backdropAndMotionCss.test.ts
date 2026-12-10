/**
 * THE BACKDROP BLUR AND THE REDUCED MOTION, read from the stylesheets as text: jsdom computes no
 * animation and no backdrop, so nothing mounted could show either.
 *
 * THE BLUR. Utility.scss's `delayBackdrop` brings a surface's blur in as the surface appears. It
 * used to end on a blur of its own, held there by `forwards`, and that fill overrode the blur the
 * theme decides (App.css's GLASS TOKENS, ThemeVars' FLOATING SURFACES): every theme got the
 * default theme's glass. Now it has no end keyframe, so it ends on the element's own
 * `backdrop-filter`. Three things have to hold together for that, and each is a test below: the
 * keyframes end on nothing, no user holds them with a fill, and every element that runs them
 * declares the theme's filter itself. The last is checked PER ELEMENT, not per rule: the Logger's
 * pill runs the animation from its `.pill-visible` state and declares the filter on `.pill`.
 *
 * THE MOTION. Under the OS's reduce-motion setting an entrance keeps its fade and drops its
 * movement. The keyframes that move are defined again, opacity only, inside the query, where the
 * later definition wins.
 */
import {describe, expect, it} from 'vite-plus/test'
import {readFileSync, readdirSync} from 'node:fs'
import {join} from 'node:path'

//repo-relative, like test/composerCanvasCss.test.ts's own reads - vitest runs from the root
const UTILITY_SCSS = 'src/lib/css/Utility.scss'
const APP_CSS = 'src/lib/css/App.css'
const REDUCED_MOTION = '@media (prefers-reduced-motion: reduce)'

/** Comments removed, so a `{`, `}` or `;` inside one cannot end a block. `//` only after no `:`,
 *  so a `url(https://...)` keeps its slashes. */
function withoutComments(css: string): string {
    return css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
}

/** A component's `<style>` block, comments removed. */
function componentStyle(file: string): string {
    const match = /<style[^>]*>([\s\S]*?)<\/style>/.exec(readFileSync(file, 'utf8'))
    if (!match) throw new Error(`${file} has no <style> block`)
    return withoutComments(match[1])
}

/** A component's markup and script: everything but its `<style>` block. */
function componentMarkup(file: string): string {
    return readFileSync(file, 'utf8').replace(/<style[^>]*>[\s\S]*?<\/style>/, '')
}

interface CssBlock {
    /** What stands before the `{`: a selector list or an at-rule's prelude. */
    prelude: string
    /** Between the braces, anything nested included. */
    body: string
    /** The `@media`/`@supports` preludes this block is inside, outermost first. */
    within: string[]
    /** Where its `{` is in the text it was read from, for source order. */
    at: number
}

/**
 * Every block of a stylesheet, the ones inside `@media` and `@supports` included (each knows what
 * it is inside), with braces counted so a nested block cannot end its parent early. A rule's own
 * nested blocks (SCSS's `&...`) and a `@keyframes`' steps are left in its body: blocksOf(body)
 * reads those when a test needs them.
 */
function blocksOf(css: string, within: string[] = [], offset = 0): CssBlock[] {
    const found: CssBlock[] = []
    let from = 0
    for (;;) {
        const open = css.indexOf('{', from)
        if (open < 0) return found
        const before = css.slice(from, open)
        const prelude = before.slice(before.lastIndexOf(';') + 1).trim().replace(/\s+/g, ' ')
        let depth = 0
        let close = open
        for (; close < css.length; close++) {
            if (css[close] === '{') depth++
            else if (css[close] === '}' && --depth === 0) break
        }
        if (close >= css.length) throw new Error(`\`${prelude}\` is never closed`)
        const body = css.slice(open + 1, close)
        found.push({prelude, body, within, at: offset + open})
        if (prelude.startsWith('@media') || prelude.startsWith('@supports')) {
            found.push(...blocksOf(body, [...within, prelude], offset + open + 1))
        }
        from = close + 1
    }
}

/** A block's own declarations, by property; anything nested in it is left out. */
function declarationsIn(body: string): Map<string, string> {
    let flat = ''
    let depth = 0
    for (const char of body) {
        if (char === '{') {
            //the nested block's selector is not a declaration either
            if (depth === 0) flat = flat.slice(0, flat.lastIndexOf(';') + 1)
            depth++
        } else if (char === '}') depth--
        else if (depth === 0) flat += char
    }
    const declarations = new Map<string, string>()
    for (const piece of flat.split(';')) {
        const colon = piece.indexOf(':')
        if (colon < 0) continue
        declarations.set(piece.slice(0, colon).trim(), piece.slice(colon + 1).trim().replace(/\s+/g, ' '))
    }
    return declarations
}

/** A selector list, one selector each, with Svelte's `:global(...)` read as what it wraps. */
function selectorsOf(prelude: string): string[] {
    return prelude.replace(/:global\(([^()]*)\)/g, '$1').split(',').map(selector => selector.trim())
}

/** An `animation` value's entries, split on the commas between them and not those inside a `calc()`. */
function animationEntries(value: string): string[] {
    const entries: string[] = []
    let depth = 0
    let start = 0
    for (let i = 0; i < value.length; i++) {
        if (value[i] === '(') depth++
        else if (value[i] === ')') depth--
        else if (value[i] === ',' && depth === 0) {
            entries.push(value.slice(start, i).trim())
            start = i + 1
        }
    }
    entries.push(value.slice(start).trim())
    return entries
}

/** The properties a `@keyframes` block's steps declare, all steps together. */
function keyframeProperties(keyframes: CssBlock): Set<string> {
    return new Set(blocksOf(keyframes.body).flatMap(step => [...declarationsIn(step.body).keys()]))
}

/** Every `.svelte` file under src/ that names `delayBackdrop`. */
function delayBackdropUsers(): string[] {
    return readdirSync('src', {recursive: true, encoding: 'utf8'})
        .filter(path => path.endsWith('.svelte'))
        .map(path => join('src', path))
        .filter(file => readFileSync(file, 'utf8').includes('delayBackdrop'))
        .sort()
}

/** The rules of a component that run `delayBackdrop`, and the entry that names it. */
function rulesRunningDelayBackdrop(file: string): {rule: CssBlock, entry: string}[] {
    return blocksOf(componentStyle(file)).flatMap(rule => {
        const animation = declarationsIn(rule.body).get('animation') ?? ''
        const entry = animationEntries(animation).find(part => /\bdelayBackdrop\b/.test(part))
        return entry === undefined ? [] : [{rule, entry}]
    })
}

/** A backdrop-filter the theme decides: the glass's (`--glass-filter`) or a floating surface's. */
const THEMED_FILTER = /var\(--glass-filter\b|var\(--floating-[a-z0-9-]+-blur\)/

/**
 * SAME ELEMENT, ANOTHER RULE: the rule that runs delayBackdrop is a state the element is sometimes
 * in, and the filter is declared on a class the element always carries. The markup is checked for
 * each entry (`base` always on the element, `state` only sometimes), so this cannot name a rule of
 * some other element.
 */
const FILTER_ON_BASE_CLASS: Record<string, {state: string, base: string}> = {
    'src/lib/components/shell/Logger.svelte': {state: '.pill-visible', base: '.pill'},
}

describe('delayBackdrop ends on the blur the theme decides', () => {
    const utility = withoutComments(readFileSync(UTILITY_SCSS, 'utf8'))
    const users = delayBackdropUsers()

    it('is found where it is known to run', () => {
        expect(users).toEqual(expect.arrayContaining([
            'src/lib/components/pages/Composer/ComposerTools.svelte',
            'src/lib/components/pages/Composer/InstrumentSettingsPopup.svelte',
            'src/lib/components/pages/Composer/MidiParser/MidiParser.svelte',
            'src/lib/components/pages/Player/PlayerSheetCard.svelte',
            'src/lib/components/pages/VsrgComposer/VsrgGenerateDialog.svelte',
            'src/lib/components/shell/DialogFrame.svelte',
            'src/lib/components/shell/Home.svelte',
            'src/lib/components/shell/Logger.svelte',
        ]))
        for (const file of users) expect(rulesRunningDelayBackdrop(file), file).not.toEqual([])
    })

    it('has no end step that sets a blur of its own', () => {
        const keyframes = blocksOf(utility).filter(block => block.prelude === '@keyframes delayBackdrop')
        expect(keyframes).toHaveLength(1)
        const steps = blocksOf(keyframes[0].body)
        //the fade-in's shape is kept: none at first, still none at 80%
        expect(steps.map(step => step.prelude)).toEqual(['0%', '80%'])
        for (const step of steps) {
            const ends = step.prelude.split(',').map(part => part.trim()).some(part => part === '100%' || part === 'to')
            if (ends) expect(declarationsIn(step.body).has('backdrop-filter'), step.prelude).toBe(false)
        }
    })

    it('is not defined again in a component, which would rebind its users there to the copy', () => {
        for (const file of users) {
            expect(componentStyle(file), file).not.toMatch(/@keyframes\s+delayBackdrop\b/)
        }
    })

    it('is never held at its end by a fill', () => {
        for (const file of users) {
            for (const {rule, entry} of rulesRunningDelayBackdrop(file)) {
                const where = `${file}: ${rule.prelude}`
                expect(entry, where).not.toMatch(/\b(forwards|both)\b/)
                expect(declarationsIn(rule.body).has('animation-fill-mode'), where).toBe(false)
            }
        }
    })

    it('runs only on an element that declares the theme\'s filter, in both spellings', () => {
        for (const file of users) {
            const rules = blocksOf(componentStyle(file))
            for (const {rule} of rulesRunningDelayBackdrop(file)) {
                const where = `${file}: ${rule.prelude}`
                let declaring = declarationsIn(rule.body)
                if (!declaring.has('backdrop-filter')) {
                    const onBase = FILTER_ON_BASE_CLASS[file]
                    expect(onBase, `${where} declares no backdrop-filter of its own`).toBeDefined()
                    expect(selectorsOf(rule.prelude), where).toContain(onBase.state)
                    const base = rules.filter(other =>
                        other.within.join() === rule.within.join() && selectorsOf(other.prelude).includes(onBase.base)
                        && declarationsIn(other.body).has('backdrop-filter'))
                    expect(base, `${file}: no \`${onBase.base}\` rule declares the filter`).toHaveLength(1)
                    declaring = declarationsIn(base[0].body)
                }
                expect(declaring.get('backdrop-filter'), where).toMatch(THEMED_FILTER)
                expect(declaring.get('-webkit-backdrop-filter'), where).toBe(declaring.get('backdrop-filter'))
            }
        }
    })

    it('finds the base class on the very element that is sometimes in the state', () => {
        for (const [file, {state, base}] of Object.entries(FILTER_ON_BASE_CLASS)) {
            const markup = componentMarkup(file)
            const stateName = state.slice(1)
            const at = markup.indexOf(`'${stateName}'`)
            expect(at, `${file} never adds \`${stateName}\``).toBeGreaterThan(-1)
            //the class array that adds the state, and nothing past it
            const open = markup.lastIndexOf('class={[', at)
            const close = markup.indexOf(']}', at)
            const classes = markup.slice(open, close)
            expect(classes, file).toMatch(new RegExp(`&&\\s*'${stateName}'`))
            expect(classes, file).toMatch(new RegExp(`[\\[,]\\s*'${base.slice(1)}'\\s*,`))
        }
    })

    it('leaves no `--backdrop-amount`, which the keyframes no longer read', () => {
        for (const file of [UTILITY_SCSS, APP_CSS, ...users]) {
            expect(readFileSync(file, 'utf8'), file).not.toContain('--backdrop-amount')
        }
    })
})

describe('the side panel\'s blur', () => {
    const app = blocksOf(withoutComments(readFileSync(APP_CSS, 'utf8')))
    const topLevel = (selector: string) => {
        const rules = app.filter(block => block.within.length === 0 && block.prelude === selector)
        expect(rules, selector).toHaveLength(1)
        return declarationsIn(rules[0].body)
    }

    it('is the glass\'s when open, so it follows the theme', () => {
        const open = topLevel('.side-menu-open')
        expect(open.get('backdrop-filter')).toBe('var(--glass-filter, blur(4px))')
        expect(open.get('-webkit-backdrop-filter')).toBe('var(--glass-filter, blur(4px))')
    })

    it('grows from none on the default theme: closed, it is still a blur to transition from', () => {
        const closed = topLevel('.side-menu')
        expect(closed.get('backdrop-filter')).toBe('blur(0px)')
        expect(closed.get('-webkit-backdrop-filter')).toBe('blur(0px)')
    })
})

describe('without motion, entrances fade and do not move', () => {
    /** The keyframes of that name defined at the top level, and those inside the reduced-motion query. */
    function definitions(blocks: CssBlock[], name: string) {
        const all = blocks.filter(block => block.prelude === `@keyframes ${name}`)
        return {
            plain: all.filter(block => block.within.length === 0),
            reduced: all.filter(block => block.within.length === 1 && block.within[0] === REDUCED_MOTION),
        }
    }

    it('Utility.scss defines each keyframes that moves again, as a fade, after the moving one', () => {
        const blocks = blocksOf(withoutComments(readFileSync(UTILITY_SCSS, 'utf8')))
        const moving = blocks
            .filter(block => block.within.length === 0 && block.prelude.startsWith('@keyframes '))
            .filter(block => keyframeProperties(block).has('transform'))
            .map(block => block.prelude.slice('@keyframes '.length))
        expect(moving).toContain('fadeIn')
        for (const name of moving) {
            const {plain, reduced} = definitions(blocks, name)
            expect(reduced, name).toHaveLength(1)
            expect([...keyframeProperties(reduced[0])], name).toEqual(['opacity'])
            expect(reduced[0].at, name).toBeGreaterThan(plain[0].at)
        }
    })

    it.each([
        ['src/lib/components/shell/DialogFrame.svelte', 'prompt-show'],
        ['src/lib/components/pages/VsrgComposer/VsrgGenerateDialog.svelte', 'generate-appear'],
        ['src/lib/components/shell/Home.svelte', 'home-appear'],
        ['src/lib/components/SongFolder.svelte', 'folder-open'],
    ])('%s defines %s again as a fade', (file, name) => {
        const {plain, reduced} = definitions(blocksOf(componentStyle(file)), name)
        expect(plain).toHaveLength(1)
        expect(reduced).toHaveLength(1)
        //Home's keeps its blur off as the moving one does; nothing else is drawn but the fade
        const properties = [...keyframeProperties(reduced[0])].filter(property => property !== 'backdrop-filter')
        expect(properties).toEqual(['opacity'])
        expect(reduced[0].at).toBeGreaterThan(plain[0].at)
    })

    it('the composer\'s tools panel fades in place: no scale, and no `bottom` while it fades', () => {
        const rules = blocksOf(componentStyle('src/lib/components/pages/Composer/ComposerTools.svelte'))
            .filter(block => block.within.length === 1 && block.within[0] === REDUCED_MOTION)
        const rule = (selector: string) => {
            const found = rules.filter(block => selectorsOf(block.prelude).includes(selector))
            expect(found, selector).toHaveLength(1)
            return declarationsIn(found[0].body)
        }
        const closed = rule('.floating-tools')
        expect(closed.get('transform')).toBe('scale(1)')
        const closing = animationEntries(closed.get('transition') ?? '')
        expect(closing).toContain('opacity 0.4s')
        expect(closing).toContain('bottom 0s 0.4s')
        expect(closing.some(entry => /^(all|transform)\b/.test(entry))).toBe(false)
        expect(rule('.tools-visible').get('transition')).toBe('opacity 0.4s')
    })

    it('the status pill\'s spinner stands still', () => {
        const rules = blocksOf(componentStyle('src/lib/components/shell/Logger.svelte'))
            .filter(block => block.within.length === 1 && block.within[0] === REDUCED_MOTION)
            .filter(block => selectorsOf(block.prelude).some(selector => selector.endsWith('.pill-spinner')))
        expect(rules).toHaveLength(1)
        expect(declarationsIn(rules[0].body).get('animation')).toBe('none')
    })

    it('a pressed key sends out no ring, on desktop and on a phone alike', () => {
        const blocks = blocksOf(withoutComments(readFileSync(APP_CSS, 'utf8')))
        const ringRules = blocks.filter(block => !block.prelude.startsWith('@')
            && selectorsOf(block.prelude).some(selector => /^\.note-animation(-sky)?$/.test(selector)))
        const hidden = ringRules.filter(block => block.within.length === 1 && block.within[0] === REDUCED_MOTION)
        expect(hidden).toHaveLength(1)
        expect(selectorsOf(hidden[0].prelude)).toEqual(['.note-animation', '.note-animation-sky'])
        const declarations = declarationsIn(hidden[0].body)
        expect(declarations.get('animation')).toBe('none')
        expect(declarations.get('display')).toBe('none')
        //after the desktop rules and the phone ones it overrides, which are of the same specificity
        const others = ringRules.filter(block => block !== hidden[0])
        expect(others.length).toBeGreaterThan(0)
        for (const other of others) expect(hidden[0].at).toBeGreaterThan(other.at)
    })
})
