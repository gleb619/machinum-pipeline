/**
 * Sample-facing input API. The book a stage reads is a literal mt.json alias in the pipeline
 * file, so nothing is selected here any more; this module only keeps the path/number helpers a
 * consumer of the sample's artefacts needs.
 */
export { chapterNumberOf, expandUri, uriPath } from './config.js'
