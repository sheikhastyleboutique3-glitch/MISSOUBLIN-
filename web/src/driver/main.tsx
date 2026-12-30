import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { configureDriver, DriverApp } from './DriverApp';
import '../styles.css';
import { registerOfflineShell } from '../components/Offline';
import '../shop/shop.css';
configureDriver();
registerOfflineShell();
createRoot(document.getElementById('root')!).render(<StrictMode><DriverApp /></StrictMode>);
