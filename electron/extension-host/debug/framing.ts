import type { Message } from '../vscode-api/debug-types';
import { ContentLengthReader, frameMessage, messageObject } from '../../protocol/content-length';

export const MAX_FRAME = 8 * 1024 * 1024;
export const object = messageObject;

export function frame(message: Message) {
  return frameMessage(message, MAX_FRAME, 'depurador');
}

export class DapReader extends ContentLengthReader {
  constructor(accept: (message: Message) => void) {
    super(accept, MAX_FRAME, 'DAP');
  }
}
