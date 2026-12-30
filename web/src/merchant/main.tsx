import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { configureMerchant, MerchantApp } from './MerchantApp';
import '../styles.css';
import { registerOfflineShell } from '../components/Offline';
import '../shop/shop.css';
configureMerchant();
registerOfflineShell();
createRoot(document.getElementById('root')!).render(<StrictMode><MerchantApp /></StrictMode>);
