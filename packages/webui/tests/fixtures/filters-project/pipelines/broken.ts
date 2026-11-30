/**
 * Broken fixture module: its top-level throw must surface as a `warnings` entry in
 * `GET /api/filters` while the rest of the catalogue still answers.
 */
throw new Error('fixture module deliberately fails to load')
