import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { configureShop, ShopApp } from './ShopApp';
import '../styles.css';
import { registerOfflineShell } from '../components/Offline';
import './shop.css';
configureShop();
registerOfflineShell();
createRoot(document.getElementById('root')!).render(<StrictMode><ShopApp /></StrictMode>);
