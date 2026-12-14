import type {
  KeyboardCode,
  KeyboardLetter,
  KeyboardNumber,
  KeyboardNumberCode,
} from './KeyboardTypes';
import { DEFAULT_ENG_KEYBOARD_MAP } from '$i18n/i18n';

export type KeyboardListenerOptions = {
  shift?: boolean;
  id?: string;
  type?: 'keydown' | 'keyup';
};
export type KeyboardRawListenerOptions = {
  id?: string;
  type?: 'keydown' | 'keyup';
};
export type KeyboardEventData = {
  letter: string;
  shift: boolean;
  event: KeyboardEvent;
  code: KeyboardCode;
};
export type KeyboardListenerCallback = (data: KeyboardEventData) => void;
export type KeyboardHandler = {
  callback: KeyboardListenerCallback;
  options: KeyboardListenerOptions;
};

export class KeyboardProviderClass {
  private handlers: Map<string, KeyboardHandler[]>;
  private listeners: KeyboardHandler[] = [];
  private layoutMap: Map<string, string> | undefined;

  constructor() {
    this.handlers = new Map<string, KeyboardHandler[]>();
  }

  static get emptyHandler(): KeyboardHandler {
    return {
      callback: () => {},
      options: {
        shift: false,
        id: '',
        type: 'keydown',
      },
    };
  }

  create = () => {
    window.addEventListener('keydown', this.handleEvent);
    window.addEventListener('keyup', this.handleEvent);
    window.addEventListener('keypress', this.handleEvent);
    try {
      // The Keyboard API, not in the Navigator type definitions.
      const keyboard = (
        navigator as Navigator & {
          keyboard?: { getLayoutMap?: () => Promise<Map<string, string>> };
        }
      ).keyboard;
      if (keyboard?.getLayoutMap) {
        keyboard
          .getLayoutMap()
          .then((layoutMap) => {
            const entries = [...layoutMap.entries()] as [string, string][];
            if (entries.length === 0) return;
            this.layoutMap = new Map<string, string>(entries);
          })
          // Refused in a page embedded in another site's frame (SecurityError): the keys keep the
          // names their codes give, as in a browser without the Keyboard API.
          .catch(() => {});
      }
    } catch (e) {
      console.error(e);
    }
  };
  destroy = () => {
    this.clear();
    window.removeEventListener('keydown', this.handleEvent);
    window.removeEventListener('keyup', this.handleEvent);
    window.removeEventListener('keypress', this.handleEvent);
  };
  clear = () => {
    this.handlers.clear();
    this.listeners = [];
  };
  listen = (callback: KeyboardListenerCallback, options?: KeyboardRawListenerOptions) => {
    const handler = KeyboardProviderClass.emptyHandler;
    handler.callback = callback;
    if (options) Object.assign(handler.options, options);
    this.listeners.push(handler);
    return callback;
  };
  unlisten = (callback: KeyboardListenerCallback) => {
    this.listeners = this.listeners.filter((handler) => handler.callback !== callback);
  };
  unregister = (code: KeyboardCode, callback: KeyboardListenerCallback) => {
    const handlers = this.handlers.get(code);
    if (handlers) {
      this.handlers.set(
        code,
        handlers.filter((handler) => handler.callback !== callback)
      );
      if (this.handlers.get(code)?.length === 0) this.handlers.delete(code);
    }
  };
  unregisterById = (id: string) => {
    this.handlers.forEach((handler, key) => {
      this.handlers.set(
        key,
        handler.filter((handler) => handler.options.id !== id)
      );
      if (this.handlers.get(key)?.length === 0) this.handlers.delete(key);
    });
    this.listeners = this.listeners.filter((handler) => handler.options.id !== id);
  };

  register = (
    code: KeyboardCode,
    callback: KeyboardListenerCallback,
    options?: KeyboardListenerOptions
  ) => {
    const handler = KeyboardProviderClass.emptyHandler;
    handler.callback = callback;
    if (options) Object.assign(handler.options, options);
    if (this.handlers.has(code)) {
      this.handlers.get(code)?.push(handler);
    } else {
      this.handlers.set(code, [handler]);
    }
    return callback;
  };
  registerLetter = (
    letter: KeyboardLetter,
    callback: KeyboardListenerCallback,
    options?: KeyboardListenerOptions
  ) => {
    this.register(`Key${letter}`, callback, options);
    return callback;
  };
  registerNumber = (
    number: KeyboardNumber,
    callback: KeyboardListenerCallback,
    options?: KeyboardListenerOptions
  ) => {
    const letter = number.toString();
    this.register(`Digit${letter}` as KeyboardNumberCode, callback, options);
    return callback;
  };
  /** Text entry that must swallow note keys: `<input>`, `<textarea>`, any contenteditable host. */
  private static isTypingTarget = (element: Element | null) => {
    if (!element) return false;
    const tag = element.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || (element as HTMLElement).isContentEditable;
  };
  private handleEvent = (e: KeyboardEvent) => {
    const code = e.code as KeyboardCode;
    const isKeyUp = e.type === 'keyup';
    const isKeyDown = e.type === 'keydown';
    //'keypress' is registered too but matches neither edge below — bail before the work.
    if (!isKeyUp && !isKeyDown) return;
    //Typing must not play notes, so a keyDOWN into a text field is swallowed. A keyUP never
    //is: whoever is HOLDING that note needs its release, and clicking into a field mid-hold
    //(the bpm box, the song name) is exactly when the release would otherwise be lost — on a
    //looping sustaining instrument that means a tone that never stops. Releasing a note
    //nobody holds is a no-op everywhere, so the asymmetry costs nothing.
    if (isKeyDown && KeyboardProviderClass.isTypingTarget(document.activeElement)) return;
    const letter = code.replace('Key', '');
    const shiftPressed = e.shiftKey;
    const data = { letter, shift: shiftPressed, event: e, code };
    this.listeners.forEach((handler) => {
      if (handler.options.type === 'keydown' && isKeyDown) handler.callback(data);
      if (handler.options.type === 'keyup' && isKeyUp) handler.callback(data);
    });
    if (!this.handlers.has(code)) return;
    this.handlers.get(code)?.forEach((handler) => {
      if (shiftPressed && handler.options.shift) {
        if (handler.options.type === 'keydown' && isKeyDown) handler.callback(data);
        if (handler.options.type === 'keyup' && isKeyUp) handler.callback(data);
      } else if (!shiftPressed && !handler.options.shift) {
        if (handler.options.type === 'keydown' && isKeyDown) handler.callback(data);
        if (handler.options.type === 'keyup' && isKeyUp) handler.callback(data);
      }
    });
  };

  getTextOfCode = (code: KeyboardCode): string | undefined => {
    if (this.layoutMap) {
      return this.layoutMap.get(code);
    } else {
      return DEFAULT_ENG_KEYBOARD_MAP[code];
    }
    return undefined;
  };
}

export const KeyboardProvider = new KeyboardProviderClass();
