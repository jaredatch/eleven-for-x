// Runs in X's own JavaScript world (MAIN) at document_start, before X's bundles load.
//
// Eleven supports X's old web client only. On the rewritten one (x/client.ts) nothing is
// installed: no XHR, fetch or history hooks, no listeners. The check is repeated once the
// document is parsed, and only to undo a wrong "new": if the old client's markup turns up after
// all, the hooks go in late rather than never.

import { detectClient, recheckClient } from '../x/client.ts';
import { installHooks } from './hooks.ts';

const client = detectClient();
if (client === 'old') installHooks();
else recheckClient(client, installHooks);
