import './style.css';
import { registerSW } from 'virtual:pwa-register';
import { mountAgroPassApp } from './ui/appShell';

registerSW({ immediate: true });

const app = document.querySelector<HTMLDivElement>('#app');
if (app) {
  void mountAgroPassApp(app);
}
