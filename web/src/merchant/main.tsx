import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { configureMerchant, MerchantApp } from './MerchantApp';
import '../styles.css';
import '../shop/shop.css';
configureMerchant();
createRoot(document.getElementById('root')!).render(<StrictMode><MerchantApp /></StrictMode>);
