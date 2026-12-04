import ts from 'typescript'
import {dirname, join} from 'node:path'
import {describe, expect, it} from 'vite-plus/test'

// The options of the App's questions (src/lib/stores/AsyncPromptStore.svelte.ts) and of its dialog
// frame (src/lib/components/shell/dialogFrame.ts) are typed so that a wrong combination cannot be
// written. The checker is asked about a file of calls, each right one beside each wrong one: every
// line marked WRONG is refused, and no other.

const root = join(__dirname, '..')
const file = join(root, 'src', 'lib', 'options-check.ts')
const calls = `
import {asyncPromptStore, asyncPrompt, asyncConfirm, asyncSelect} from '$stores/AsyncPromptStore.svelte'
import type {DialogHead, DialogLook} from '$cmp/shell/dialogFrame'
void asyncPrompt('Name?', true, {width: 'wide', actions: 'end', emphasis: 'main', footer: 'A hint'})
void asyncPromptStore.promptSong('Name?', null, {actions: 'end', emphasis: 'main'})
void asyncConfirm('Sure?', true, {safe: true, actions: 'end', footer: 'A hint'})
void asyncConfirm('Sure?', true, {emphasis: 'main'}) // WRONG: a confirm's emphasis follows safe
void asyncSelect('Which?', [{value: 1, text: 'One', tone: 'main'}], true, {width: 'wide', footer: 'A hint', focus: 1})
void asyncSelect('Which?', [{value: 1, text: 'One'}], true, {actions: 'end'}) // WRONG: a select has no answers to place
void asyncSelect('Which?', [{value: 1, text: 'One'}], true, {emphasis: 'main'}) // WRONG: nor to emphasise
void asyncPromptStore.prompt('Name?', true, {safe: true}) // WRONG: safe is a confirm's
export const one: DialogHead = {question: 'Delete the folder?'}
export const two: DialogHead = {title: 'Move songs', text: 'They are kept in your account.'}
export const both: DialogHead = {question: 'Delete?', title: 'Move songs'} // WRONG: one text, or a title with a text
export const lineAlone: DialogHead = {text: 'A line with no title'} // WRONG: a line goes with a title
export const look: DialogLook = {width: 'wide', actions: 'end'}
export const emphasised: DialogLook = {emphasis: 'main'} // WRONG: the frame emphasises nothing
export const footer: DialogLook = {footer: 'A hint'} // WRONG: the footer line is the frame's footer prop
`

describe('the options of the App\'s questions and of its dialog frame', () => {
    it('refuse every wrong combination, and only those', () => {
        const configPath = join(root, 'tsconfig.json')
        const read = ts.readConfigFile(configPath, ts.sys.readFile)
        const parsed = ts.parseJsonConfigFileContent(read.config, ts.sys, dirname(configPath))
        const host = ts.createCompilerHost({...parsed.options, noEmit: true})
        const readFile = host.readFile.bind(host)
        const fileExists = host.fileExists.bind(host)
        const getSourceFile = host.getSourceFile.bind(host)
        host.readFile = name => (name === file ? calls : readFile(name))
        host.fileExists = name => name === file || fileExists(name)
        host.getSourceFile = (name, version, onError, create) =>
            name === file ? ts.createSourceFile(name, calls, version, true) : getSourceFile(name, version, onError, create)
        const program = ts.createProgram([file], {...parsed.options, noEmit: true}, host)
        const source = program.getSourceFile(file)
        if (source === undefined) throw new Error('the file of calls was not read')
        const refused = new Set(program.getSemanticDiagnostics(source).map(diagnostic =>
            source.getLineAndCharacterOfPosition(diagnostic.start ?? 0).line))
        const lines = calls.split('\n')
        const wrong = lines.flatMap((line, at) => (line.includes('// WRONG') ? [at] : []))
        expect(wrong).toHaveLength(8)
        expect([...refused].sort((a, b) => a - b)).toEqual(wrong)
    }, 60_000)
})
