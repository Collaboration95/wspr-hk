// English medical terms → one-line Tamil/Tanglish explanation. STUB: owned by the logic agent.
export const GLOSSARY: Record<string, string> = {
  'BP tablet': 'Ratha azhuththam kuraikka saapdura maathirai.',
  'sugar test': 'Rathaththula sugar evlo irukkunu paakura test.',
};

/** Terms from GLOSSARY that appear in the text (case-insensitive), in order of appearance. */
export function findTerms(text: string): string[] {
  const t = text.toLowerCase();
  return Object.keys(GLOSSARY).filter((k) => t.includes(k.toLowerCase()));
}
