import { createRoot } from 'react-dom/client';
import { MOCK_PORT, MOCK_TOKEN } from '../mock/scenario.ts';
import { Preview } from './Preview.tsx';
import './preview.css';
import { createServices } from '../../ps5-store/src/services.ts';
import { MockInstaller } from '../../ps5-store/src/installer/mock.ts';

const SEEDED = 'vault5-preview:iniciada';

const installer = new MockInstaller();
const services = createServices(installer, 'Vista previa');

// La primera vez se conecta sola, para llegar al catálogo sin emparejar.
if (localStorage.getItem(SEEDED) === null) {
  localStorage.setItem(SEEDED, '1');
  services.profiles.save('Servidor simulado', `http://localhost:${MOCK_PORT}`, MOCK_TOKEN);
}

const root = document.getElementById('root');
if (!root) throw new Error('Falta #root en index.html');
createRoot(root).render(<Preview services={services} installer={installer} />);
