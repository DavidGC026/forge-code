export const EnvironmentVariableMutatorType = Object.freeze({ Replace: 1, Append: 2, Prepend: 3 } as const);
export type Mutator = {
  type: 1 | 2 | 3;
  value: string;
  options: { applyAtProcessCreation: boolean; applyAtShellIntegration: boolean };
};
export type VariableEntry = [string, Mutator];
export const variableLimits = { count: 128, size: 32768, total: 131072 };

export function variableEntry(input: unknown): input is VariableEntry {
  if (!Array.isArray(input) || input.length !== 2) return false;
  const [name, change] = input;
  return typeof name === 'string' && /^[A-Za-z_][A-Za-z_0-9]{0,127}$/.test(name) &&
    !/^(?:__proto__|constructor|prototype|NODE_OPTIONS|BASH_ENV|ENV|SHELLOPTS|ZDOTDIR|(?:DYLD_|LD_|ELECTRON_).*)$/i.test(name) &&
    !!change && [1, 2, 3].includes(change.type) && typeof change.value === 'string' &&
    change.value.length <= variableLimits.size && !change.value.includes('\0') &&
    typeof change.options?.applyAtProcessCreation === 'boolean' &&
    typeof change.options?.applyAtShellIntegration === 'boolean';
}

export function validVariables(input: unknown): input is VariableEntry[] {
  if (!Array.isArray(input) || input.length > variableLimits.count) return false;
  let size = 0;
  for (const entry of input) {
    if (!variableEntry(entry)) return false;
    size += entry[0].length + entry[1].value.length;
  }
  return size <= variableLimits.size;
}
