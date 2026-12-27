/**
 * Text files written by code the assistant ran, held for this visit so a file can be made from one without the model
 * typing the data out again. Only where code runs (the user's browser); elsewhere it is always empty.
 */
const MAX_OUTPUTS = 40;
const outputs = new Map<string, string>();
export function keepRunOutput(key: string, text: string): string {
  outputs.set(key, text);
  while (outputs.size > MAX_OUTPUTS) outputs.delete(outputs.keys().next().value!);
  return key;
}
export function runOutput(key: string): string {
  const text = outputs.get(String(key));
  if (text === undefined) throw new Error(`"${key}" is not a file from a run_code call in this visit. Run the code again, or write the content yourself.`);
  return text;
}
