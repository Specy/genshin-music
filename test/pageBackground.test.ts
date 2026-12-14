import {flushSync, mount, unmount} from 'svelte'
import {afterEach, beforeEach, describe, expect, it} from 'vite-plus/test'

/**
 * ONE answer to "does this page show a background image": AppBackground decides it, puts
 * `has-background-image` on its wrapper for the stylesheets (the VSRG Player's and the VSRG
 * Composer's see-through opacity) and hands the same answer to the components inside it
 * (src/lib/components/theme/pageBackground.ts), which the VSRG Composer's canvas mixes its colours
 * by. The two must agree whatever moves while the page is open: the theme's image for the page, and
 * the reduced-motion preference (which swaps the Snow background's GIF for its still).
 *
 * jsdom has no `matchMedia`: it is stubbed with a list whose `change` a test fires, as the
 * browser's does when the OS setting moves.
 */

import {ThemeProvider} from '../src/lib/core/theme/ThemeProvider.svelte'
import {Snow_Theme, Snow_Theme_Still} from '../src/lib/core/theme/themeImages'
import {REDUCED_MOTION_QUERY} from '../src/lib/utils/reducedMotion'
import {canvasPaint, CANVAS_SEE_THROUGH, rgbHex} from '../src/lib/components/pages/VsrgComposer/canvasOpacity'
import Probe from './fixtures/pageBackground/Probe.svelte'

let reducedMotion = false
let lists: (EventTarget & {matches: boolean})[] = []
const original = {
    matchMedia: window.matchMedia,
    composer: ThemeProvider.getOther('backgroundImageComposer'),
    main: ThemeProvider.getOther('backgroundImageMain'),
}

function setReducedMotion(value: boolean) {
    reducedMotion = value
    for (const list of lists) {
        list.matches = value
        list.dispatchEvent(new Event('change'))
    }
}

beforeEach(() => {
    reducedMotion = false
    lists = []
    window.matchMedia = (query: string) => {
        const list = Object.assign(new EventTarget(), {
            matches: reducedMotion && query === REDUCED_MOTION_QUERY,
            media: query,
            onchange: null,
            addListener: () => {},
            removeListener: () => {},
        })
        lists.push(list)
        return list as unknown as MediaQueryList
    }
})

afterEach(() => {
    window.matchMedia = original.matchMedia
    ThemeProvider.setOther('backgroundImageComposer', original.composer)
    ThemeProvider.setOther('backgroundImageMain', original.main)
    flushSync()
    document.body.replaceChildren()
})

describe('AppBackground answers whether the page has a background image, once', () => {
    function mounted() {
        const target = document.createElement('div')
        document.body.append(target)
        const component = mount(Probe, {target, props: {page: 'Composer'}})
        flushSync()
        const read = () => {
            const wrapper = target.querySelector('.app')
            const reader = target.querySelector('.page-background-reader')
            if (wrapper === null || reader === null) throw new Error('the probe page did not render')
            return {
                stylesheet: wrapper.classList.contains('has-background-image'),
                component: reader.getAttribute('data-has-image'),
                image: (wrapper as HTMLElement).style.backgroundImage,
            }
        }
        return {read, destroy: () => unmount(component)}
    }

    it('gives the stylesheet and the components the same answer as the theme\'s image comes and goes', () => {
        ThemeProvider.setOther('backgroundImageComposer', '')
        flushSync()
        const page = mounted()
        try {
            expect(page.read()).toMatchObject({stylesheet: false, component: 'false'})

            ThemeProvider.setOther('backgroundImageComposer', 'https://example.invalid/image.webp')
            flushSync()
            expect(page.read()).toMatchObject({stylesheet: true, component: 'true'})

            //an image for another page is not this page's
            ThemeProvider.setOther('backgroundImageComposer', '')
            ThemeProvider.setOther('backgroundImageMain', 'https://example.invalid/image.webp')
            flushSync()
            expect(page.read()).toMatchObject({stylesheet: false, component: 'false'})
        } finally {
            page.destroy()
        }
    })

    it('keeps them together when the reduced-motion preference moves while the page is open', () => {
        ThemeProvider.setOther('backgroundImageComposer', Snow_Theme)
        flushSync()
        const page = mounted()
        try {
            expect(page.read()).toMatchObject({stylesheet: true, component: 'true'})
            expect(page.read().image).toContain(Snow_Theme)

            setReducedMotion(true)
            flushSync()
            //the still in the GIF's place: still an image, and both still say so
            expect(page.read().image).toContain(Snow_Theme_Still)
            expect(page.read()).toMatchObject({stylesheet: true, component: 'true'})

            setReducedMotion(false)
            flushSync()
            expect(page.read().image).toContain(Snow_Theme)
            expect(page.read()).toMatchObject({stylesheet: true, component: 'true'})
        } finally {
            page.destroy()
        }
    })
})

describe('canvasPaint mixes a colour as opacity would, only without an image', () => {
    it('draws every colour as it is over an image', () => {
        const paint = canvasPaint(true, 0x102030)
        for (const rgb of [0x000000, 0xffffff, 0x63aea7, 0x394248]) expect(paint(rgb)).toBe(rgb)
    })

    it('mixes each channel with the colour behind by the see-through share, rounded', () => {
        expect(CANVAS_SEE_THROUGH).toBe(0.1)
        const behind = 0x151b2b
        const paint = canvasPaint(false, behind)
        for (const rgb of [0x000000, 0xffffff, 0x63aea7, 0x394248, behind]) {
            const channel = (shift: number) =>
                Math.round(((rgb >> shift) & 0xff) * 0.9 + ((behind >> shift) & 0xff) * 0.1)
            expect(paint(rgb)).toBe((channel(16) << 16) | (channel(8) << 8) | channel(0))
        }
        //the colour behind is a fixed point: a pixel of it looks the same through the canvas
        expect(paint(behind)).toBe(behind)
        expect(rgbHex(paint(0xffffff))).toBe('#e8e8ea')
    })
})
