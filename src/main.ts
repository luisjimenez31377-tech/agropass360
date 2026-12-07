import './style.css';
import { registerSW } from 'virtual:pwa-register';
import { mountAgroPassApp } from './ui/appShell';
import { mountAuthView } from './ui/authView';
import { getActiveSession } from './ui/state';

registerSW({ immediate: true });

const app = document.querySelector<HTMLDivElement>('#app');

if (app) {
  const showLogin = (): void => {
    void mountAuthView(app, () => {
      void mountAgroPassApp(app, showLogin);
    });
  };

  if (getActiveSession()) {
    void mountAgroPassApp(app, showLogin);
  } else {
    showLogin();
  }
}
