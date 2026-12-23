import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vite-plus/test';

// What the two editors do with a save the device did not take (a full disk, test/
// storageFullDisk.test.ts): it is said, the song stays unsaved, and the page can still be left. The
// functions are taken from the pages' own sources and run with stand-ins for what they use, as no
// harness mounts either page (test/composerUndoWiring.test.ts).

/** The function `name` of the Svelte file `file`, as JavaScript, given `scope` as what it closes over. */
function functionOf(file: string, name: string, scope: Record<string, unknown>): () => Promise<unknown> {
  const script = readFileSync(file, 'utf8').match(/<script lang="ts">([\s\S]*?)<\/script>/)?.[1];
  if (script === undefined) throw new Error(`${file} has no script`);
  const source = ts.createSourceFile('page.ts', script, ts.ScriptTarget.Latest, true);
  const found = source.statements.find(
    (statement): statement is ts.FunctionDeclaration =>
      ts.isFunctionDeclaration(statement) && statement.name?.text === name
  );
  if (found === undefined) throw new Error(`${file} has no function ${name}`);
  const { outputText } = ts.transpileModule(found.getText(), {
    compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext },
  });
  const make = new Function('scope', `with (scope) { ${outputText}; return ${name}; }`);
  return make(scope);
}

const COMPOSER = 'src/lib/components/pages/Composer/Composer.svelte';
const VSRG_COMPOSER = 'src/routes/vsrg-composer/+page.svelte';
const full = () => Promise.reject(new DOMException('', 'QuotaExceededError'));
const t = (key: string) => key;

describe('a save the device did not take', () => {
  it('is said by the Composer, which goes on with the song unsaved', async () => {
    const saySongNotSaved = vi.fn();
    const scope = { writeSong: full, saySongNotSaved, changes: 9 };
    const updateSong: (song: unknown) => Promise<unknown> = functionOf(COMPOSER, 'updateSong', scope);
    expect(await updateSong({ name: 'Mine' })).toBe(false);
    expect(saySongNotSaved).toHaveBeenCalledWith('Mine', expect.any(DOMException));
    // The autosave waits for as many edits as after a save, and does not try at each one.
    expect(scope.changes).toBe(0);
  });

  it('is said by the VSRG Composer, which counts the chart unsaved', async () => {
    const saySongNotSaved = vi.fn();
    const chart = { id: 'chart-1', name: 'Mine', set() {}, tracks: [] };
    const emit = vi.fn();
    const saveSong = functionOf(VSRG_COMPOSER, 'saveSong', {
      vsrg: chart,
      history: null,
      editing: { tracks: () => false },
      writtenAsBegun: (_: unknown, write: () => Promise<unknown>) => write(),
      savedForm: async () => ({}),
      songsStore: { updateSong: full },
      saySongNotSaved,
      emit,
      t,
    });
    expect(await saveSong()).toBeNull();
    expect(saySongNotSaved).toHaveBeenCalledWith('Mine', expect.any(DOMException));
    expect(emit).not.toHaveBeenCalled();
  });

  it.each([
    ["don't save", false, true, 1],
    ['cancel', null, false, 1],
    ['save, which fails again', true, false, 2],
  ])('by the autosave on leaving the Composer is asked about: %s', async (_, answer, left, saves) => {
    const updateSong = vi.fn(async () => false);
    const asyncConfirm = vi.fn(async () => answer);
    const prepareToLeave = functionOf(COMPOSER, 'prepareToLeave', {
      songIsDirty: true,
      autoSaves: () => true,
      song: { name: 'Mine' },
      asyncConfirm,
      updateSong,
      t,
    });
    expect(await prepareToLeave()).toBe(left);
    expect(asyncConfirm).toHaveBeenCalledTimes(1);
    expect(updateSong).toHaveBeenCalledTimes(saves);
  });

  it('by the autosave on leaving the VSRG Composer is asked about', async () => {
    const asyncConfirm = vi.fn(async () => false);
    const prepareToLeave = functionOf(VSRG_COMPOSER, 'prepareToLeave', {
      history: { isDirty: true },
      settings: { autosave: { value: true } },
      vsrg: { name: 'Mine' },
      saveSong: async () => null,
      asyncConfirm,
      t,
    });
    expect(await prepareToLeave()).toBe(true);
    expect(asyncConfirm).toHaveBeenCalledTimes(1);
  });
});
