/**
 * Pronunciation rules for names and words the voices get wrong, one per line: "Priya = Preeya".
 * Applied only to the audio, never to what is shown, saved or sent to the AI.
 */
export function parseSayAs(rules: string): [RegExp, string][] {
  return rules
    .split('\n')
    .map((line) => line.split('='))
    .filter((parts) => parts.length === 2 && parts[0].trim() && parts[1].trim())
    .slice(0, 100)
    .map(([from, to]) => {
      const word = from.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return [new RegExp(`(?<![\\p{L}\\p{N}])${word}(?![\\p{L}\\p{N}])`, 'giu'), to.trim()] as [RegExp, string];
    });
}

export function applySayAs(text: string, rules: string): string {
  if (!rules.trim()) return text;
  return parseSayAs(rules).reduce((t, [re, to]) => t.replace(re, to), text);
}
