/**
 * Word lists shared by the glossary heuristics (candidate scan, type guess, NER seeding).
 *
 * Kept in its own module so the extractor and the NER backend can use the same lists
 * without an import cycle.
 */

/** Weekday names (lower-cased): capitalised by the date, never a proper name on their own. */
// constants-allow: value derived from runtime/module state
const WEEKDAY_WORDS: readonly string[] = 'Monday Tuesday Wednesday Thursday Friday Saturday Sunday'
  .split(' ')
  .map((word) => word.toLowerCase())

/**
 * Month and weekday names (lower-cased): always capitalised in a date, never a proper name.
 *
 * The statistical vocabulary drops a term that names a date (`march`, `friday`) — such a word is
 * capitalised by the calendar, not by the name.
 */
export const CALENDAR_WORDS: ReadonlySet<string> = new Set([
  ...'January February March April May June July August September October November December'
    .split(' ')
    .map((word) => word.toLowerCase()),
  ...WEEKDAY_WORDS,
])

/** Very common English words (lower-cased): never a proper name on their own. */
export const COMMON_WORDS: ReadonlySet<string> = new Set(
  [
    ...(
      'The A An He She It They We I You His Her Its Their Our Your My This That These Those What ' +
      'When Where Why How Who Whom Which But And Or So Then Now If As At In On Of To For With ' +
      'Without By From After Before Chapter Yes No Not Just Even Still There Here Suddenly Perhaps ' +
      'Maybe Please Thank Thanks Well Oh Ah Hmm Okay Ok Once Every Some Many Most Each Both All ' +
      'Another Other Only Also Though Although While Because Since Until Unless Whether Either ' +
      'Neither Nothing Something Anything Everything Someone Anyone Everyone Mr Mrs Ms Dr Sir ' +
      'Do Does Did Is Are Was Were Be Can Could Would Should Will Shall May Might Must Let Look ' +
      'See Come Go Get Got Take Make Know Think Tell Say Said Ask Asked Wait Stop Listen Sorry ' +
      'Good Great Little Big Old New First Last Next One Two Three Four Five Six Seven Eight Nine Ten ' +
      'Today Tomorrow Yesterday Tonight ' +
      'Never Always Maybe Really Actually Finally Instead Meanwhile However Therefore Besides ' +
      'Later Soon Earlier Afterward Eventually Slowly Quickly Then Again Perhaps Inside Outside Behind Above Below Beyond Between Through During Within Against Among'
    ).split(' '),
    ...WEEKDAY_WORDS,
  ].map((w) => w.toLowerCase()),
)

/**
 * Frequent English words, as base forms: too common to be a recurring term of their own.
 *
 * The list holds base forms — {@link FREQUENT_WORDS} adds the inflections, so `smiled` is
 * covered by `smile` and `boxes` by `box`. The irregular forms the inflections cannot derive
 * (`became`, `chosen`) are in the list themselves.
 */
// constants-allow: value derived from runtime/module state
const FREQUENT_BASE_WORDS = (
  'able about above accept across act add adult advance afraid after afternoon again against ' +
  'age ago agree air alarm alive allow almost alone along already also although always among ' +
  'amount anger angle angry animal answer anybody anymore anyone anything anyway anywhere apart ' +
  'appeal appear apple area arm arms army around arrange arrival arrive arrived art article ' +
  'artist ash aspect assist assume attack attempt attend attention aunt autumn available avoid ' +
  'awake award aware away baby back background bad badly bag ball band bank bar base basic ' +
  'basket bath battle beach bear beard became bed beer begin beginning behalf behavior ' +
  'behaviour behind belief bell belong below belt bench bend beneath beside besides best better ' +
  'between beyond big bill bird birth bit bite bitter black blade blame blank blanket blind ' +
  'block blood blow blue board boat body boil bomb bone book boot border born borrow both ' +
  'bother bottle bottom bowl box boy brain branch break breath breathe brick bridge brief ' +
  'bright bring broad broke broken brother brought brown brush build built burn burst bury bus ' +
  'business busy butter button buy buyer cable cake call calm came camp can candle cap capable ' +
  'capital captain car card care careful carefully cargo carry case cash cast cat catalog catch ' +
  'caught cause caution cell center central centre century certain chain chair chance change ' +
  'channel character charge charm chart chase cheap check cheek cheese chest chief child ' +
  'children choice choose chosen church circle city claim class clean clear clearly clerk click ' +
  'cliff climb clock close cloth clothes cloud club coat code coffee coin cold collar collect ' +
  'color colour column come comfort command comment common company compare compete complain ' +
  'complete completely computer concrete condition consider continue continuous control cook ' +
  'copy corner correct cost cotton could count counter country county couple courage course ' +
  'court cousin cover cow crack crash crazy cream create creature credit crew crime crisis ' +
  'critical cross crowd crown cry cup curious current custom customer cut daily damage damp ' +
  'danger dark date daughter dawn dead deal dear death decide decision deck declare deep degree ' +
  'delay deliver demand depend depth describe description desert deserve design desire desk ' +
  'despite destroy detail determine develop development device devote dialogue diet differ ' +
  'difference different difficult difficulty dinner direct direction dirt disagree disappear ' +
  'discover dislike divide division doctor dog door double doubt down dozen drag drain draw ' +
  'drawer dream dress drink drive driver drop dry due dull dust duty each eager ear early earn ' +
  'earth ease easily east eastern easy eat economy edge education effect effort egg eight ' +
  'either elderly elect election electric element eliminate else elsewhere emerge emergency ' +
  'emotion employ employee empty enable encourage end enemy energy engine engineer english ' +
  'enjoy enormous enough ensure enterprise entertainment entire entirely entrance entry ' +
  'environment episode equal equipment error escape especially essential establish estate ' +
  'estimate ethnic evaluate even evening event eventually ever every everybody everyday ' +
  'everyone everything everywhere evidence evil exact exactly example excellent except exchange ' +
  'excite excuse exercise exist existence expand expect expectation expense expensive ' +
  'experience experiment expert explain expose express expression extend extent external extra ' +
  'extreme face fact factory faded fail failure fair fall false familiar family famous far farm ' +
  'fast faster fat father fault fear feed feel feeling fellow female fence few field fierce ' +
  'fight figure fill final find finding fine finger finished fire firm first fish fit five fix ' +
  'flag flame flash flat flesh flight float flood floor flow flower fly fold folk follow food ' +
  'foot force forget form former forward found four free freedom freeze fresh friend friendly ' +
  'friendship frighten front fruit fuel full fully fun function fund furniture further future ' +
  'gain gallery game gap garden gas gate gather gear gender general generation gentle gentleman ' +
  'ghost gift girl give glad glass global glove go goal god gold good govern government ' +
  'governor grade grain grand grandmother grant grass grateful grave gray great green greet ' +
  'grey ground group grow growth guard guess guest guide guilty gun habit hair half hall hand ' +
  'handful handle hang happen happened happy hard hardly hat hate have head headline health ' +
  'healthy hear hearing heart heat heaven heavy heel height hell hello help helpful hence her ' +
  'here herself high him himself his history hit hold hole holiday home honest honey honor ' +
  'honour hook hope horizon horror horse hospital host hot hotel hour house household housing ' +
  'however huge human humour hundred hung hungry hunt hurry hurt husband ice idea ideal ' +
  'identify ignore ill illegal illness image imagine immediate immigrant impact implement ' +
  'importance important impossible impress improve improvement include including income ' +
  'increase indeed independent individual industry influence inform information initial injure ' +
  'injury innocent inquiry inside insist install instance instead institute instruction ' +
  'instrument insurance intelligence intend intense intensity intention interest interested ' +
  'interesting internal interpret interview introduce introduction invent invest investigate ' +
  'investigation investment invite involve involved iron island issue item jacket jail job join ' +
  'joint joke journal journey joy judge juice jump jury just justice keep key kick kid kill ' +
  'kind king kiss kitchen knee knife knock know knowledge known lab labor lack lady lake lamp ' +
  'land landscape language large last late later laugh law lawn lay lead leader leaf league ' +
  'lean learn learning least leather leave lecture left leg legal lemon length less lesson let ' +
  'letter letters level library license lie life lift light like likely limit line lip liquid ' +
  'list listen lit little live living load loan local locate location lock log lonely long look ' +
  'loose lose loss lost lot loud love low lower luck lucky lunch lung machine mad magazine mail ' +
  'main mainly maintain major make maker male man manage manager manner many map march mark ' +
  'market marry mass master match material matter meal mean meaning measure meat meet meeting ' +
  'member memory mention menu middle might mile milk mind minute miss mistake moment money ' +
  'month more moreover morning most mother mouth move movement much mud muscle museum music ' +
  'must myself name narrow nation natural nature near nearly neat neck need needed needle net ' +
  'network never new news newspaper next nice night nine nobody none nor normal north northern ' +
  'nose not note notes nothing notice number nurse object ocean offer office officer official ' +
  'often oil okay old on once one only onto open opening operate operation opinion opportunity ' +
  'opposite option order ordinary organize other otherwise ought our out outside over own owner ' +
  'pace pack package page pain paint pair panel paper paragraph parent park part particular ' +
  'partner party pass past path patient pattern pause pay payment peace pen people per percent ' +
  'perfect perfectly perform performance perhaps period permission permit person personal phone ' +
  'photograph phrase pick picture piece pile pin pipe pity place plain plan plant plastic plate ' +
  'platform play player please pleasure plenty plot pocket point pole police policy polite pool ' +
  'poor pop popular population port position possible possibly post pot pound power practical ' +
  'practice prepare present press pressure pretty price pride priest primary print prison ' +
  'private probably problem proceed process produce product profession professor profile profit ' +
  'program progress project promise promote proof proper properly property protect proud prove ' +
  'provide public pull push quality quarter queen question quick quickly quiet quietly quite ' +
  'quote race radio rail rain raise range rank rapid rare rate rather reach read reader ready ' +
  'real realize really reason receive recent record recording recover red reduce refer reflect ' +
  'refuse regard region regular reject relate relation relationship relative release relevant ' +
  'relief religion religious remain remember remind remove repeat replace reply report ' +
  'represent representative republic reputation request require requirement rescue research ' +
  'resemble reserve resident resist resolve resource respect respond response responsibility ' +
  'rest result retain retire return reveal review reward rich ride right ring rise risk river ' +
  'road rock role roll roof room root rope rose rough round route row royal rub rule run rush ' +
  'rust sad safe sail salt same sand sat save saw say scale scared scene schedule scheme school ' +
  'science scientist scope score scream screen script sea search season seat second seconds ' +
  'secret secretary section sector secure security see seed seek seem seen sell send sense ' +
  'sentence separate sequence series serious seriously serve service session set setting settle ' +
  'seven several severe shade shadow shake shall shape share sharp she sheep sheet shelf shell ' +
  'shift shine ship shirt shock shoe shoot shop shore short shot shoulder shout show shut sick ' +
  'side sign signal signature silence silent silver similar simple simply since sing single ' +
  'sink sir sister sit site situation six size skin sky sleep slept slice slid slide slight ' +
  'slow small smart smell smile smoke smooth snap snow soft soil soldier solid solution solve ' +
  'some somebody somehow someone something sometimes somewhat somewhere son song soon sorry ' +
  'sort soul sound soup source south southern space spare speak speed spend spirit split spoke ' +
  'spokesman sport spot spread spring square stack stand star stare start state statement ' +
  'static station stay steady steal steam steel steep step stick still stir stock stomach stone ' +
  'stop store storm story straight strange stranger strategy street strength stress stretch ' +
  'strict strike string strip stroke strong strongly structure struggle student study stuff ' +
  'style subject submit substance succeed success successful such sudden suddenly suffer sugar ' +
  'suggest suggestion suit sum summary summer sun supply support suppose sure surface surprise ' +
  'surround survey survive suspect swear sweep sweet swim swing switch symbol system table tail ' +
  'take taken tale talk talking tall tape target task taste tax tea teach teacher teaching team ' +
  'tear telephone television tell ten term test text than thank theatre their them themselves ' +
  'then therefore these thick thin thing think thinking third thirty this those though thought ' +
  'thousand threat threaten three throat through throw thus ticket tie tied tight time tiny tip ' +
  'tire tired title to today together tomorrow tone tongue tonight too tool tooth top topic ' +
  'total touch touched toward towel tower town toy track trade tradition traffic trail trailer ' +
  'train training travel treat treatment tree trial trip trouble truck true truly trust truth ' +
  'try tube turn turned twice twin two type typical ugly unable uncle under understand ' +
  'unfortunately uniform union unique unit unite universe university unless unlike until ' +
  'unusual upon upper upset urge us use used useful user usual usually vacation valley valuable ' +
  'value van variable variety various vary vast vegetable vehicle version versus very vessel ' +
  'veteran via victim victory video view village violence violent virtue virus visible vision ' +
  'visit visitor visual vital voice volume vote wait walk walking want war warm warn wash waste ' +
  'watch water wave way weak weakness wealth wear weather wedding week weight welcome well west ' +
  'western wet wheel whisper white whole wide widely wife wild will win wind window wine wing ' +
  'winner winter wire wise wish with withdraw within without witness woman women wonder wood ' +
  'word work worker world worry worse worth wound wrap write writer writing wrong yard year ' +
  'years yellow yes yesterday yet young your yourself zero zip'
).split(' ')

/**
 * The inflected forms of a base word that the noise filter must recognise.
 *
 * English spells the same word half a dozen ways (`smiled`, `smiles`, `smiling`); the lexicon
 * keeps the base form and derives the rest.
 */
function inflectionsOf(base: string): string[] {
  const forms = [base, `${base}s`, `${base}ed`, `${base}ing`, `${base}d`]
  if (base.endsWith('e')) {
    const stem = base.slice(0, -1)
    forms.push(`${stem}ed`, `${stem}ing`)
  }
  if (base.endsWith('y') && !'aeiou'.includes(base.at(-2) ?? '')) {
    const stem = base.slice(0, -1)
    forms.push(`${stem}ies`, `${stem}ied`)
  }
  return forms
}

/**
 * Frequent English words (lower-cased): too common to be a recurring term of their own.
 *
 * A superset of {@link COMMON_WORDS}: the two answer different questions — `COMMON_WORDS` guards
 * the name heuristics ("never a proper name on their own"), `FREQUENT_WORDS` guards the
 * statistical vocabulary ("never a recurring term of its own").
 */
export const FREQUENT_WORDS: ReadonlySet<string> = new Set(
  [...COMMON_WORDS, ...FREQUENT_BASE_WORDS.flatMap(inflectionsOf)].map((w) => w.toLowerCase()),
)

/** Last word of a term that marks a place. */
export const PLACE_WORDS =
  /^(City|Kingdom|Mountains?|Forest|River|Lake|Valley|Castle|Village|Town|Temple|Realm|Island|Sea|Desert|Cave|Tower|Gate|Hall|Capital|Plains|Hills?|Swamp|Fortress|Fort|Keep|Citadel|Abbey|Monastery|Basilica|Court|Camp|Station|Docks|Harbor|Port|Market|Crossroads|Square|Street|Alley|Yard|Base|Depot|Lodge|Ridge|Hill|Dale|Glen|Cove|Bay|Grotto|Tavern|Inn|Peak|Canyon|Ruins|Land|Lands|Mount|Mt)$/

/** Last word of a term that marks an object. */
export const ITEM_WORDS =
  /^(Sword|Blade|Ring|Staff|Amulet|Potion|Stone|Armor|Armour|Shield|Crown|Orb|Elixir|Scroll|Bow|Axe|Key|Cloak|Dagger|Spear|Pendant|Necklace|Helm|Helmet|Gauntlets?|Boots|Wand|Tome|Book|Crystal|Gem|Pill|Egg)$/

/** Last word of a term that marks an ability. */
export const SKILL_WORDS =
  /^(Strike|Slash|Blast|Bolt|Art|Arts|Technique|Skill|Spell|Breath|Aura|Style|Burst|Form|Dash|Shot|Fire|Fireball|Heal|Healing|Step|Shield|Barrier|Roar|Charge|Smash|Cleave|Mastery|Sense|Vision|Resistance)$/

/** Last word of a term that marks a faction, rank or other abstract concept. */
export const CONCEPT_WORDS =
  /^(Order|Guild|Sect|Clan|Academy|Empire|Church|System|Class|Rank|Council|Army|Legion|Alliance|Dynasty|House|Tribe|Race|Level|Quest|Status|Title|Realm|Dragons?|Elf|Elves|Dwarf|Dwarves|Orc|Orcs)$/

/** Last word of a term that marks an organisation (a NER organisation kind). */
export const ORG_WORDS =
  /^(Order|Guild|Sect|Clan|Academy|Empire|Church|Council|Army|Legion|Alliance|Dynasty|House|Tribe|Company|Brotherhood|Circle|Union|Federation)$/

/** True when the word (any case) is a common English word. */
export function isCommonWord(word: string): boolean {
  return COMMON_WORDS.has(word.toLowerCase())
}
