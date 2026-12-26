import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { configureDriver, DriverApp } from './DriverApp';
import '../styles.css';
import '../shop/shop.css';
configureDriver();
createRoot(document.getElementById('root')!).render(<StrictMode><DriverApp /></StrictMode>);
