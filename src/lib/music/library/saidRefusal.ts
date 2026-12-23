/**
 * A song's file not read because the Listening Limit refused it [0042], which its own question has
 * said already (./listeningPrompts.ts): what waited for the song stops with no message of its own,
 * so that the person is not told twice. Imports nothing.
 */
export class SaidRefusal extends Error {
  constructor(code: string) {
    super(`the Listening Limit refused the file: ${code}`);
    this.name = 'SaidRefusal';
  }
}
