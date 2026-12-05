import {describe, expect, it} from 'vite-plus/test'
// @ts-expect-error -- a script of the repository, in plain JavaScript with no types
import {previewPlan} from '../scripts/previewPlan.js'

// pnpm run preview:<game> (scripts/previewApp.js): a build for the root of its domain is served by the
// game's Worker; one built under its subpath (pnpm run build:<game>-no-root) asks for its files under
// /skyMusic or /genshinMusic, which that Worker does not serve, and is sent to pnpm run preview.

describe("a game's preview", () => {
    it('serves a build for the root with the game\'s Worker, against the local service or Beta\'s', () => {
        expect(previewPlan('sky', 'skyMusic', 'local', {basePath: ''})).toEqual({kind: 'root', environment: 'sky'})
        expect(previewPlan('genshin', 'genshinMusic', 'beta', {basePath: ''})).toEqual({kind: 'root', environment: 'genshin-local-beta'})
    })

    it('sends a build under its subpath to pnpm run preview, at that path', () => {
        const plan = previewPlan('sky', 'skyMusic', 'local', {basePath: '/skyMusic'})
        expect(plan.kind).toBe('refused')
        expect(plan.message).toContain('pnpm run preview,')
        expect(plan.message).toContain('http://localhost:8787/skyMusic')
        expect(plan.message).toContain('pnpm run build:sky)')
    })

    it('says when there is no build to preview', () => {
        expect(previewPlan('genshin', 'genshinMusic', 'local', null)).toEqual({kind: 'refused', message: 'There is no build of genshinMusic to preview: run pnpm run build:genshin first.'})
    })
})
