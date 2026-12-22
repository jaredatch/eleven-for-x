// Runs in X's own JavaScript world (MAIN) at document_start, before X's bundles load.
//
// The hooks go in as soon as the page says which client it is, which is at once or while its
// first tags are parsed, before any of X's bundles. installHooks() does nothing the second time, so
// an answer that changes is safe.

import { followClient } from '../x/client.ts';
import { installHooks } from './hooks.ts';

followClient(installHooks);
