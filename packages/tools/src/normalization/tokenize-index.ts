/**
 * Shared word tokenizer and stopword list for the offline text tools (T147, T423).
 *
 * `stat-freq` counts frequencies and the search-index builder tokenizes documents; both must
 * agree on what a word is, so the regex, the lowercasing and the built-in stopword list live
 * here and every caller imports them. Pure and dependency-free.
 */

/** Unicode word token: letters/digits, apostrophes kept inside a word. */
const WORD = /[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu

/** Built-in stopwords: English + Russian function words. */
export const INDEX_STOPWORDS: ReadonlySet<string> = new Set(
  // English
  (
    'a about above after again against all also am an and another any are as at back be because been before ' +
    'being below between both but by came can cannot come could did do does doing don down during each even ' +
    'every few for from further get got go went had has have having he her here hers herself him himself his ' +
    'how i if in into is it its itself just know knew let like made make many may me might more most much must ' +
    'my myself never new no nor not now of off on once one only or other others ought our ours ourselves out ' +
    'over own per perhaps said same say see shall she should since so some someone something still such take ' +
    'than that the their theirs them themselves then there these they thing things this those though through ' +
    'thus to too two under until up upon us use used very via was way we well were what when where whether which ' +
    'while who whom whose why will with without would yet you your yours yourself yourselves ' +
    // Russian
    'а без более больше будет будто бы был была были было быть в вам вас вдруг ведь во вот все всегда всего ' +
    'всех всю вы где да даже для до другой его ее ей ему если есть еще же за здесь и из или им иногда их к как ' +
    'какая какой когда конечно кто куда ли лучше между меня мне много может можно мой моя мы на над надо наконец ' +
    'нас не него нее ней нельзя нет ни нибудь никогда ним них ничего но ну о об один он она они опять от перед ' +
    'по под после потом потому почти при про раз разве с сам свое свою себя сейчас со совсем так такой там тебя ' +
    'тем теперь то тогда того тоже только том тот тут ты у уже хотя чего чем через что чтоб чтобы чуть эти этого ' +
    'этой этом этот я'
  ).split(' '),
)

/** Lowercased word tokens of a text (unicode-aware). */
export function tokenizeWords(text: string): string[] {
  return (text.match(WORD) ?? []).map((w) => w.toLowerCase())
}

/**
 * Tokenize text for indexing: lowercased word tokens in order, stopwords removed.
 *
 * Position order follows the filtered stream, so a posting list is the sequence of term
 * positions in this array. `compare` is an optional extra filter (length caps, …).
 */
export function tokenizeIndexText(text: string, extraStopwords?: ReadonlySet<string>): string[] {
  const tokens = tokenizeWords(text)
  if (tokens.length === 0) return tokens
  return tokens.filter(
    (token) => !INDEX_STOPWORDS.has(token) && !(extraStopwords?.has(token) ?? false),
  )
}
