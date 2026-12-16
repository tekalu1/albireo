import '../foundation';
import './tokens.main.css';
import './orb.css';
import { createRoot } from 'react-dom/client';
import { MainApp } from './MainApp';

createRoot(document.getElementById('root')!).render(<MainApp />);
