import { createRoot } from 'react-dom/client';
import App from './App';
import { initFlags } from './flags';
import './styles.css';

const root = createRoot(document.getElementById('root')!);
root.render(<div className="boot"><div className="spinner" /></div>);
initFlags().then((flags) => root.render(<App flags={flags} />));
