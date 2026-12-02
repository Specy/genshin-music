/**
 * The address /library (src/routes/[library=library]) and the pages under it are there only in a
 * build that can turn the music switch on, as /account is: ./account.ts says how, and decides it
 * for both.
 */
import { musicPagesBuilt } from './account';

export function match(param: string): boolean {
  return param === 'library' && musicPagesBuilt();
}
