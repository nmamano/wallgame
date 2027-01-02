/**
 * The word filter for a name that a player chooses. It stops the clear cases;
 * a player can report the rest. An ordinary name can be caught too ("Cumin"), so
 * the answer to the player says only "Please choose another name.".
 */
import {
  DataSet,
  RegExpMatcher,
  englishDataset,
  englishRecommendedTransformers,
  parseRawPattern,
} from "obscenity";

/** "|" is the edge of a word: "Ignazio" and "Computador" are good names. */
const OWN_WORDS = [
  "hitler",
  "holocaust",
  "kill[ ]yourself",
  "|kys|",
  "|puta|",
  "|puto|",
  "|putas|",
  "hijo[ ]de[ ]puta",
  "mierda",
  "maricon",
  "|cabron",
];

const words = new DataSet<{ originalWord: string }>().addAll(englishDataset);
for (const word of OWN_WORDS)
  words.addPhrase((phrase) => phrase.addPattern(parseRawPattern(word)));

words.addPhrase((phrase) => {
  phrase.addPattern(parseRawPattern("|nazi"));
  // Common first names, also longer ones: "nazir" is in "Nazira".
  for (const name of "nazia nazif nazih nazik nazil nazim nazir nazish".split(
    " ",
  ))
    phrase.addWhitelistedTerm(name);
  return phrase;
});

const matcher = new RegExpMatcher({
  ...words.build(),
  ...englishRecommendedTransformers,
});

const SIGNS = /[^\p{L}\p{N} ]/gu;

/** "f_u_c_k" and "f u c k" are one word. Other spaces stay: "Bass Hit". */
const joined = (name: string): string =>
  name
    .replace(SIGNS, "")
    .replace(/(?<!\p{L})(\p{L}) (?=\p{L}(?!\p{L}))/gu, "$1");

export const hasBadWord = (name: string): boolean =>
  // The middle one is for the edges of a word: "_" is a letter to the matcher.
  [name, name.replace(SIGNS, " "), joined(name)].some((text) =>
    matcher.hasMatch(text),
  );
