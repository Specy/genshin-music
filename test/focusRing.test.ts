/** The ring around what has the focus: for whoever moves with Tab, not after a press. */
import {readFileSync} from 'node:fs'
import {afterEach, expect, it} from 'vite-plus/test'
import {markTabbing} from '../src/lib/components/shell/tabbing'

let stop = () => {}
afterEach(() => stop())

const press = (key: string) => dispatchEvent(new KeyboardEvent('keydown', {key}))
const tabbing = () => document.documentElement.hasAttribute('data-tabbing')

it('marks the document from a Tab until the next press, and not for a note played on the keyboard', () => {
    stop = markTabbing()
    press('q')
    expect(tabbing()).toBe(false)
    press('Tab')
    press('q')
    expect(tabbing()).toBe(true)
    dispatchEvent(new Event('pointerdown'))
    expect(tabbing()).toBe(false)
})

it('draws the ring after the rule that takes rings away, with no more weight than it', () => {
    const css = readFileSync('src/lib/css/App.css', 'utf8')
    const away = css.indexOf(':where(*:not(input)) {\n  outline: none;')
    const ring = css.indexOf(':where([data-tabbing] :focus-visible:not(input, textarea)) {\n  outline: 2px solid var(--accent);')
    expect(away).toBeGreaterThan(-1)
    expect(ring).toBeGreaterThan(away)
    expect(css).not.toMatch(/^\*[^{]*\{[^}]*outline: none/m)
})
