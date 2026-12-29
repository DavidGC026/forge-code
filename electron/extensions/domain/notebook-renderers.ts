import type { WebBounds } from './webviews';

export type OutputProvider = { id: string; owner: string; label: string; mimeTypes: string[] };
export type OutputView = {
  slot: number; cell: string; index: number; owner: string; label: string; mime: string;
  loading: boolean; height: number; error?: string;
};
export type OutputRequest =
  | { action: 'render'; cell: string; index: number; owner: string; renderer: string }
  | { action: 'dismiss'; slot: number };
export type OutputLayout = { key: number; slot: number; bounds?: WebBounds };
export type OutputEvent = { action: 'renderer'; renderer: string; message: string };
export type OutputMessage = { action: 'post'; renderer: string; key?: number; message: string };
