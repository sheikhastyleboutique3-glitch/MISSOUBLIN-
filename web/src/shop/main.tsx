import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { configureShop, ShopApp } from './ShopApp';
import '../styles.css';
import './shop.css';
configureShop();
createRoot(document.getElementById('root')!).render(<StrictMode><ShopApp /></StrictMode>);
