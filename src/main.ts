import './style.css';
import { registerSW } from 'virtual:pwa-register';

registerSW({ immediate: true });

const app = document.querySelector<HTMLDivElement>('#app');
if (app) {
  app.innerHTML = `
    <main class="min-h-screen flex items-center justify-center p-6">
      <div class="max-w-md w-full rounded-2xl bg-white p-6 shadow-sm border border-slate-200 text-center">
        <h1 class="text-2xl font-bold text-green-900">AgroPass 360</h1>
        <p class="mt-2 text-sm text-slate-600">PWA Offline-First inicializada (Fase 1).</p>
      </div>
    </main>
  `;
}
