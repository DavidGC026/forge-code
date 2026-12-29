import api from 'vscode';
export const first = await Promise.resolve(api.extensions);
export let shared = 6;
export function plus() { shared++; }
export const read = () => shared;
