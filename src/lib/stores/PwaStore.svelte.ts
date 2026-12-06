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
