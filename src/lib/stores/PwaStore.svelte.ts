import { isTWA } from '$core/utils/Utilities';
import { emit } from '$lib/telemetry';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => void;
  userChoice: Promise<{
    outcome: 'accepted' | 'dismissed';
  }>;
}

type PwaStoreState = {
  installEvent: BeforeInstallPromptEvent | null;
};

class PwaStore {
  state: PwaStoreState = $state({
    installEvent: null,
  });

  onInstallPrompt = (e: BeforeInstallPromptEvent) => {
    e.preventDefault();
    if (isTWA()) return;
    this.setState({ installEvent: e });
  };
  load = () => {
    if (typeof window === 'undefined') return;
    // @ts-expect-error beforeinstallprompt not in Window type definitions
    window.addEventListener('beforeinstallprompt', this.onInstallPrompt);
  };
  dispose = () => {
    if (typeof window === 'undefined') return;
    // @ts-expect-error beforeinstallprompt not in Window type definitions
    window.removeEventListener('beforeinstallprompt', this.onInstallPrompt);
  };
  install = async (): Promise<boolean> => {
    return new Promise((res, rej) => {
      const event = this.state.installEvent;
      if (!event) return rej('Install not promptable');
      event.prompt();
      emit('pwa.install.prompted');
      event.userChoice.then((choice) => {
        emit(choice.outcome === 'accepted' ? 'pwa.install.accepted' : 'pwa.install.dismissed');
        if (choice.outcome === 'accepted') {
          console.warn('User accepted the A2HS prompt');
          this.setState({ installEvent: null });
          res(true);
        } else {
          rej('User dismissed the A2HS prompt');
          console.warn('User dismissed the A2HS prompt');
        }
      });
    });
  };
  setState = (state: Partial<PwaStoreState>) => {
    Object.assign(this.state, state);
  };
  get = () => {
    return { ...this.state };
  };
}
export const pwaStore = new PwaStore();

/**
 * Whether to offer the add-to-home-screen guide in place of the native prompt: browsers with no
 * install prompt to offer (every iOS browser - they are all WebKit - plus desktop Safari and
 * Firefox). Feature-detected, not UA-sniffed: Chromium exposes `onbeforeinstallprompt` on window
 * even when the event never fires (already installed, criteria unmet), so this never offers the
 * guide where the native prompt might still arrive. False when already running installed -
 * a TWA, display-mode standalone, or iOS's own `navigator.standalone`. Browser only.
 */
export function wantsInstallGuide(): boolean {
  return (
    !isTWA() &&
    !('onbeforeinstallprompt' in window) &&
    !window.matchMedia('(display-mode: standalone)').matches &&
    !(navigator as Navigator & { standalone?: boolean }).standalone
  );
}
