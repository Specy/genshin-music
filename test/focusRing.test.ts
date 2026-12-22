/** The ring around what has the focus: for whoever moves with Tab, not after a press. */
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
