// The deploy workflows upload each game's source maps to the private maps bucket of their
// environment with specy-maps (specy-services decision 0068): one step per game after the step that
// keeps its artifact, never failing the deploy, skipped cleanly without the bucket's token, Beta's
// token from the repository's secrets and production's from the `production` environment.
import {spawnSync} from 'node:child_process'
import {mkdtempSync, readFileSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {describe, expect, it} from 'vite-plus/test'

const WORKFLOWS = join(__dirname, '..', '.github', 'workflows')
const GAMES = [['genshinMusic', 'Genshin'], ['skyMusic', 'Sky']] as const

function workflow(file: string): string {
    return readFileSync(join(WORKFLOWS, file), 'utf8')
}

/** The text of the step named `name`, up to the next step or job. */
function step(text: string, name: string): string {
    const start = text.indexOf(`- name: ${name}\n`)
    if (start === -1) throw new Error(`no step ${name}`)
    const rest = text.slice(start + 1)
    const end = rest.search(/\n {6}- |\n {2}[a-z]|\n\n {2}#/)
    return end === -1 ? rest : rest.slice(0, end)
}

/** The shell script of a step's `run: |`, as the runner gives it to bash. */
function script(stepText: string): string {
    const lines = stepText.split('\n')
    const at = lines.findIndex(line => line.trim() === 'run: |')
    return lines.slice(at + 1).map(line => line.replace(/^ {10}/, '')).join('\n')
}

describe('the source maps upload in the deploy workflows', () => {
    for (const file of ['deployBeta.yml', 'deployBetaSingleDomain.yml']) {
        it(`${file}: uploads each game's maps to specy-maps-beta after keeping them, with the Beta token`, () => {
            const text = workflow(file)
            for (const [folder, game] of GAMES) {
                expect(text.indexOf(`- name: Upload ${game}'s source maps`), game)
                    .toBeGreaterThan(text.indexOf(`- name: Keep ${game}'s source maps`))
                const upload = step(text, `Upload ${game}'s source maps`)
                expect(upload).toContain('continue-on-error: true')
                for (const name of ['SPECY_MAPS_ACCOUNT_ID', 'SPECY_MAPS_ACCESS_KEY_ID', 'SPECY_MAPS_SECRET_ACCESS_KEY']) {
                    expect(upload).toContain(`${name}: ${'$'}{{ secrets.${name}_BETA }}`)
                }
                expect(upload).toContain(`dir=build/maps/${folder}`)
                expect(upload).toContain('pnpm exec specy-maps upload --app "$(cat "$dir/APP")" --build "$(cat "$dir/BUILD")" --dir "$dir" --bucket specy-maps-beta')
                // Without the secrets the step says so and does nothing, successfully.
                const run = spawnSync('bash', ['-e', '-c', script(upload)], {env: {PATH: process.env.PATH}, encoding: 'utf8'})
                expect(run.status).toBe(0)
                expect(run.stdout).toContain(`No SPECY_MAPS_*_BETA secrets: ${game}'s source maps are kept as the artifact only.`)
            }
            // The artifacts stay.
            expect(text).toContain('uses: actions/upload-artifact@v4')
        })
    }

    it('Deploy.yml: uploads to specy-maps in a job of the production environment, after the deploy, which stays as it was', () => {
        const text = workflow('Deploy.yml')
        const maps = text.slice(text.indexOf('\n  maps:\n'))
        expect(maps).toContain('needs: deploy')
        expect(maps).toContain('environment: production')
        expect(maps).toContain('continue-on-error: true')
        for (const [folder, game] of GAMES) {
            const upload = step(maps, `Upload ${game}'s source maps`)
            expect(upload).toContain("if: steps.token.outputs.ready == 'true'")
            expect(upload).toContain('continue-on-error: true')
            expect(upload).toMatch(/--bucket specy-maps$/m)
            expect(upload).toContain(`dir=build/maps/${folder}`)
            expect(step(maps, `Fetch ${game}'s source maps`)).toContain(`name: ${'$'}{{ needs.deploy.outputs.${folder} }}`)
            expect(text).toContain(`${folder}: ${'$'}{{ steps.maps.outputs.${folder} }}`)
        }
        for (const name of ['SPECY_MAPS_ACCOUNT_ID', 'SPECY_MAPS_ACCESS_KEY_ID', 'SPECY_MAPS_SECRET_ACCESS_KEY']) {
            expect(maps).toContain(`${name}: ${'$'}{{ secrets.${name} }}`)
        }
        // Without the secrets the job says so and goes no further.
        const look = step(maps, 'Look for the maps bucket\'s token')
        const folder = mkdtempSync(join(tmpdir(), 'maps-upload-'))
        try {
            const output = join(folder, 'output')
            const run = spawnSync('bash', ['-e', '-c', script(look)], {env: {PATH: process.env.PATH, GITHUB_OUTPUT: output}, encoding: 'utf8'})
            expect(run.status, run.stderr).toBe(0)
            expect(readFileSync(output, 'utf8')).toBe('ready=false\n')
        } finally {
            rmSync(folder, {recursive: true, force: true})
        }
        // The release of the maps is still made, until production's maps are read from the bucket.
        expect(text).toContain('- name: Attach the source maps to a release')
    })
})
