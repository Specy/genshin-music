/**
 * THE BACKDROP BLUR, read from the stylesheets as text: jsdom computes no animation and no
 * backdrop, so nothing mounted could show it.
 *
 * THE BLUR. Utility.scss's `delayBackdrop` brings a surface's blur in as the surface appears. It
 * used to end on a blur of its own, held there by `forwards`, and that fill overrode the blur the
 * theme decides (App.css's GLASS TOKENS, ThemeVars' FLOATING SURFACES): every theme got the
 * default theme's glass. Now it has no end keyframe, so it ends on the element's own
 * `backdrop-filter`. Three things have to hold together for that, and each is a test below: the
 * keyframes end on nothing, no user holds them with a fill, and every element that runs them
 * declares the theme's filter itself. The last is checked PER ELEMENT, not per rule: the Logger's
 * pill runs the animation from its `.pill-visible` state and declares the filter on `.pill`.
 */
import {describe, expect, it} from 'vite-plus/test'
import {readFileSync, readdirSync} from 'node:fs'
import {join} from 'node:path'

//repo-relative, like test/composerCanvasCss.test.ts's own reads - vitest runs from the root
const UTILITY_SCSS = 'src/lib/css/Utility.scss'
const APP_CSS = 'src/lib/css/App.css'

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
