import './style.css';
import { registerSW } from 'virtual:pwa-register';
import { mountAgroPassApp } from './ui/appShell';
import { mountAuthView } from './ui/authView';
import { getActiveSession } from './ui/state';
import { mountPublicEmpresaView } from './ui/views/publicEmpresaView';

registerSW({ immediate: true });

const app = document.querySelector<HTMLDivElement>('#app');

if (app) {
  const empresaMatch = window.location.pathname.match(/^\/empresa\/([^/?#]+)\/?$/i);

  if (empresaMatch?.[1]) {
    void mountPublicEmpresaView(app, decodeURIComponent(empresaMatch[1]));
  } else {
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
}
