import { config } from 'zod';

// Zod compiles its validators with `new Function` when it can. The content policy
// (app/firebase.json) forbids that, and Zod's test for it would report a violation on every visit.
// Imported before anything that builds a schema.
config({ jitless: true });
