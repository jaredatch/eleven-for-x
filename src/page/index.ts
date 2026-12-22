// Runs in X's own JavaScript world (MAIN) at document_start, before X's bundles load.
//
// Where Eleven sits a page out (X's new client, see x/client.ts) nothing is installed: no XHR,
// fetch or history hooks. Where it runs, the hooks go in as soon as the page says which client it
// is, which is at once or while its first tags are parsed, before any of X's code. installHooks()
// does nothing the second time, so an answer that changes is safe.

import { followClient, runsOn } from '../x/client.ts';
import { installHooks } from './hooks.ts';

followClient((client) => {
  if (runsOn(client)) installHooks(client);
});
